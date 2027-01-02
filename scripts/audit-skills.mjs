#!/usr/bin/env node
/**
 * Code-driven Skills & Context Hygiene auditor / packer for Antigravity workspaces.
 * - Audits workspace .agents/skills/ (nested duplicates, frontmatter, broken relative links)
 * - Audits global loose skills (~/.gemini/config/skills & ~/.agents/skills), hooks, and plugins
 * - Safely packs unneeded loose global skills (+ matching hooks) into a disabled plugin vault
 *   with a lossless manifest for --restore, without ever reading/editing config.json.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const VAULT_PLUGIN_NAME = "global-skills-vault";
const VAULT_MANIFEST_FILE = ".vault-manifest.json";
const DEFAULT_KEEP_PLUGINS = ["ponytail"];

function parseFrontmatter(text) {
  const match = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return { raw: "", name: "", description: "" };
  const raw = match[1];
  const name = raw.match(/^name:\s*(.+)$/m)?.[1]?.trim().replace(/^['"]|['"]$/g, "") ?? "";
  const descMatch = raw.match(/^description:\s*([>|]-?\s*\r?\n(?:[ \t]+.+\r?\n?)+|.+)$/m);
  const description = descMatch ? descMatch[1].trim() : "";
  return { raw, name, description };
}

function findNestedSkillDirs(skillDir) {
  const nested = [];
  const walk = (dir, depth) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const full = path.join(dir, entry.name);
      if (depth >= 1 && fs.existsSync(path.join(full, "SKILL.md"))) {
        nested.push(full);
        continue;
      }
      walk(full, depth + 1);
    }
  };
  walk(skillDir, 1);
  return nested;
}

function findBrokenRelativeLinks(baseDir, markdown) {
  const broken = [];
  const re = /\[[^\]]+\]\(([^)#:\s]+)(?:#[^)]+)?\)/g;
  for (const m of markdown.matchAll(re)) {
    const target = m[1];
    if (/^(https?:|mailto:|file:|customization:)/i.test(target)) continue;
    if (!fs.existsSync(path.resolve(baseDir, target))) broken.push(target);
  }
  return [...new Set(broken)];
}

function collectSkillMarkdownFiles(skillDir) {
  const files = [];
  const walk = (dir, depth) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (depth >= 1 && fs.existsSync(path.join(full, "SKILL.md"))) continue;
        walk(full, depth + 1);
      } else if (entry.isFile() && entry.name.endsWith(".md")) {
        files.push(full);
      }
    }
  };
  walk(skillDir, 0);
  return files.sort();
}

function auditSkillReferencesAndPaths(skillDir, repoRoot) {
  const brokenLinksByFile = [];
  const deadRepoPaths = [];
  const pathRe = /(?:docs|scripts|extension|src|examples)\/[A-Za-z0-9_.\-/]+\.[A-Za-z0-9]+/g;

  for (const mdFile of collectSkillMarkdownFiles(skillDir)) {
    const relFile = path.relative(skillDir, mdFile).replace(/\\/g, "/");
    const content = fs.readFileSync(mdFile, "utf8");
    for (const target of findBrokenRelativeLinks(path.dirname(mdFile), content)) {
      brokenLinksByFile.push({ file: relFile, target });
    }
    if (repoRoot) {
      for (const m of content.matchAll(pathRe)) {
        const relRepoPath = m[0];
        if (relRepoPath.includes("*") || relRepoPath.includes("<") || relRepoPath === "extension/manifest.json") continue;
        if (!fs.existsSync(path.join(repoRoot, relRepoPath))) {
          deadRepoPaths.push({ file: relFile, target: relRepoPath });
        }
      }
    }
  }

  const unindexedRefs = [];
  const refsDir = path.join(skillDir, "references");
  const indexMd = path.join(refsDir, "index.md");
  if (fs.existsSync(indexMd)) {
    const indexText = fs.readFileSync(indexMd, "utf8");
    for (const mdFile of collectSkillMarkdownFiles(refsDir)) {
      const relRef = path.relative(refsDir, mdFile).replace(/\\/g, "/");
      if (relRef === "index.md") continue;
      if (!indexText.includes(relRef)) unindexedRefs.push(relRef);
    }
  }

  return { brokenLinksByFile, deadRepoPaths, unindexedRefs };
}

export function scanSkillsDir(rootDir, sourceLabel, repoRoot = null) {
  if (!rootDir || !fs.existsSync(rootDir)) return [];
  const skills = [];
  for (const entry of fs.readdirSync(rootDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dir = path.join(rootDir, entry.name);
    const skillMd = path.join(dir, "SKILL.md");
    if (!fs.existsSync(skillMd)) continue;
    const text = fs.readFileSync(skillMd, "utf8");
    const fm = parseFrontmatter(text);
    const deep = auditSkillReferencesAndPaths(dir, repoRoot);
    skills.push({
      dirName: entry.name,
      name: fm.name || entry.name,
      source: sourceLabel,
      path: dir,
      frontmatterChars: fm.raw.length,
      fileBytes: Buffer.byteLength(text, "utf8"),
      missingFrontmatter: !fm.name || !fm.description,
      nestedDuplicates: findNestedSkillDirs(dir),
      brokenLinks: deep.brokenLinksByFile.map((b) => b.target),
      brokenLinksByFile: deep.brokenLinksByFile,
      deadRepoPaths: deep.deadRepoPaths,
      unindexedRefs: deep.unindexedRefs,
    });
  }
  return skills.sort((a, b) => a.dirName.localeCompare(b.dirName));
}

function readJsonSafe(filePath, fallback = null) {
  if (!filePath || !fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

async function fetchLivePlugins(workspaceRoot) {
  const addr = process.env.ANTIGRAVITY_LS_ADDRESS;
  if (!addr) return null;
  const headers = { "Content-Type": "application/json" };
  if (process.env.ANTIGRAVITY_CSRF_TOKEN) {
    headers["x-codeium-csrf-token"] = process.env.ANTIGRAVITY_CSRF_TOKEN;
  }
  try {
    const res = await fetch(`http://${addr}/exa.language_server_pb.LanguageServerService/GetAllPlugins`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workspaceUris: [pathToFileURL(workspaceRoot).href] }),
      signal: AbortSignal.timeout(2000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.plugins ?? [])
      .filter(Boolean)
      .map((p) => {
        const dir = p.path ? p.path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() : p.name;
        const skillNames = (p.skills ?? []).filter(Boolean).map((s) => s.name);
        const frontmatterChars = (p.skills ?? []).reduce((sum, s) => sum + (s?.description?.length ?? 0), 0);
        return {
          name: p.name || dir,
          dir,
          disabled: Boolean(p.disabled),
          isBuiltin: Boolean(p.isBuiltin),
          isWorkspace: !p.isGlobal,
          skillsCount: skillNames.length,
          skills: skillNames,
          frontmatterChars,
          rulesCount: (p.rules ?? []).length,
          hasHooks: Boolean(p.hooksJson && p.hooksJson.length > 0),
          mcpCount: (p.mcpServers ?? []).length,
          source: "live",
        };
      });
  } catch {
    return null;
  }
}

function scanPluginsOnDisk(pluginsDir) {
  if (!pluginsDir || !fs.existsSync(pluginsDir)) return [];
  const list = [];
  for (const entry of fs.readdirSync(pluginsDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dirPath = path.join(pluginsDir, entry.name);
    const manifest = readJsonSafe(path.join(dirPath, "plugin.json"), {});
    const skills = scanSkillsDir(path.join(dirPath, "skills"), `plugin:${entry.name}`);
    list.push({
      name: manifest?.name || entry.name,
      dir: entry.name,
      disabled: Boolean(manifest?.disabled),
      isBuiltin: false,
      skillsCount: skills.length,
      skills: skills.map((s) => s.name),
      frontmatterChars: skills.reduce((sum, s) => sum + s.frontmatterChars, 0),
      rulesCount: fs.existsSync(path.join(dirPath, "rules")) ? fs.readdirSync(path.join(dirPath, "rules")).length : 0,
      hasHooks: fs.existsSync(path.join(dirPath, "hooks.json")),
      mcpCount: Object.keys(readJsonSafe(path.join(dirPath, "mcp_config.json"), {})?.mcpServers ?? {}).length,
      source: "disk",
    });
  }
  return list.sort((a, b) => a.dir.localeCompare(b.dir));
}

export async function auditSkills(options = {}) {
  const repoRoot = path.resolve(options.repoRoot ?? process.cwd());
  const home = options.homeDir ?? os.homedir();
  const geminiConfigDir = options.geminiConfigDir ?? path.join(home, ".gemini", "config");
  const agentsGlobalDir = options.agentsGlobalDir ?? path.join(home, ".agents");
  const keepGlobalPlugins = new Set(options.keepGlobalPlugins ?? DEFAULT_KEEP_PLUGINS);

  const workspaceSkills = scanSkillsDir(path.join(repoRoot, ".agents", "skills"), "workspace", repoRoot);
  const looseGeminiSkills = scanSkillsDir(path.join(geminiConfigDir, "skills"), "global:gemini");
  const looseAgentsSkills = scanSkillsDir(path.join(agentsGlobalDir, "skills"), "global:agents");
  const looseGlobalSkills = [...looseGeminiSkills, ...looseAgentsSkills];

  const globalHooks = readJsonSafe(path.join(geminiConfigDir, "hooks.json"), {}) ?? {};
  const globalHookNames = Object.keys(globalHooks);
  const globalMcp = readJsonSafe(path.join(geminiConfigDir, "mcp_config.json"), {}) ?? {};
  const globalMcpServers = Object.keys(globalMcp.mcpServers ?? {});

  const plugins =
    (options.useLiveRpc !== false ? await fetchLivePlugins(repoRoot) : null) ??
    scanPluginsOnDisk(path.join(geminiConfigDir, "plugins"));

  const activePlugins = plugins.filter((p) => !p.disabled && !p.isBuiltin);
  const extraActivePlugins = activePlugins.filter((p) => !keepGlobalPlugins.has(p.dir) && !p.isWorkspace);

  const workspaceIssues = [];
  for (const s of workspaceSkills) {
    if (s.missingFrontmatter) workspaceIssues.push(`missing frontmatter: ${s.dirName}`);
    for (const dup of s.nestedDuplicates) workspaceIssues.push(`nested duplicate skill: ${path.relative(repoRoot, dup)}`);
    for (const item of s.brokenLinksByFile) workspaceIssues.push(`broken link in ${s.dirName}/${item.file}: ${item.target}`);
    for (const ref of s.unindexedRefs) workspaceIssues.push(`unindexed reference in ${s.dirName}/references/index.md: ${ref}`);
    for (const dead of s.deadRepoPaths) workspaceIssues.push(`dead repo path in ${s.dirName}/${dead.file}: ${dead.target}`);
  }

  const activeFrontmatterChars =
    workspaceSkills.reduce((a, s) => a + s.frontmatterChars, 0) +
    looseGlobalSkills.reduce((a, s) => a + s.frontmatterChars, 0) +
    activePlugins.reduce((a, p) => a + p.frontmatterChars, 0);

  return {
    ok: workspaceIssues.length === 0 && looseGlobalSkills.length === 0 && globalMcpServers.length === 0,
    repoRoot,
    geminiConfigDir,
    agentsGlobalDir,
    workspaceSkills,
    workspaceIssues,
    looseGlobalSkills,
    globalHookNames,
    globalMcpServers,
    plugins,
    activePlugins,
    extraActivePlugins,
    activeSkillCount:
      workspaceSkills.length +
      looseGlobalSkills.length +
      activePlugins.reduce((a, p) => a + p.skillsCount, 0),
    activeFrontmatterChars,
    estTokens: Math.ceil(activeFrontmatterChars / 3.5),
  };
}

function moveDirSafe(src, dest) {
  if (fs.existsSync(dest)) {
    throw new Error(`Refusing to overwrite existing destination: ${dest}`);
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err?.code !== "EXDEV") throw err;
    fs.cpSync(src, dest, { recursive: true });
    if (!fs.existsSync(path.join(dest, "SKILL.md"))) {
      throw new Error(`Copy verification failed for ${dest}; source kept intact.`);
    }
    fs.rmSync(src, { recursive: true, force: true });
  }
}

function rewriteHookPaths(obj, fromDir, toDir) {
  const fromSlash = fromDir.replace(/\\/g, "/");
  const toSlash = toDir.replace(/\\/g, "/");
  const fromBack = fromDir.replace(/\//g, "\\");
  const toBack = toDir.replace(/\//g, "\\");
  return JSON.parse(
    JSON.stringify(obj)
      .split(JSON.stringify(fromBack).slice(1, -1))
      .join(JSON.stringify(toBack).slice(1, -1))
      .split(fromSlash)
      .join(toSlash)
  );
}

export function cleanNestedDuplicates({ repoRoot = process.cwd(), dryRun = false } = {}) {
  const skills = scanSkillsDir(path.join(repoRoot, ".agents", "skills"), "workspace");
  const removed = [];
  for (const s of skills) {
    for (const dup of s.nestedDuplicates) {
      removed.push(dup);
      if (!dryRun) fs.rmSync(dup, { recursive: true, force: true });
    }
  }
  return removed;
}

export function packGlobalSkills(options = {}) {
  const home = options.homeDir ?? os.homedir();
  const geminiConfigDir = options.geminiConfigDir ?? path.join(home, ".gemini", "config");
  const agentsGlobalDir = options.agentsGlobalDir ?? path.join(home, ".agents");
  const vaultDir = options.vaultDir ?? path.join(geminiConfigDir, "plugins", VAULT_PLUGIN_NAME);
  const keepSkills = new Set(options.keepSkills ?? []);
  const dryRun = Boolean(options.dryRun);

  const loose = [
    ...scanSkillsDir(path.join(geminiConfigDir, "skills"), "global:gemini"),
    ...scanSkillsDir(path.join(agentsGlobalDir, "skills"), "global:agents"),
  ].filter((s) => !keepSkills.has(s.dirName) && !keepSkills.has(s.name));

  if (loose.length === 0) return { packed: [], migratedHooks: [], vaultDir };

  const manifestPath = path.join(vaultDir, VAULT_MANIFEST_FILE);
  const manifest = readJsonSafe(manifestPath, { skills: {}, hooks: {} }) ?? { skills: {}, hooks: {} };
  const globalHooksPath = path.join(geminiConfigDir, "hooks.json");
  const globalHooks = readJsonSafe(globalHooksPath, null);
  const vaultHooksPath = path.join(vaultDir, "hooks.json");
  const vaultHooks = readJsonSafe(vaultHooksPath, {}) ?? {};

  const packed = [];
  const migratedHooks = [];

  if (!dryRun) {
    fs.mkdirSync(path.join(vaultDir, "skills"), { recursive: true });
    const pluginJsonPath = path.join(vaultDir, "plugin.json");
    if (!fs.existsSync(pluginJsonPath)) {
      fs.writeFileSync(
        pluginJsonPath,
        JSON.stringify(
          {
            name: VAULT_PLUGIN_NAME,
            displayName: "Global Skills Vault",
            version: "1.0.0",
            description: "Archived loose global skills packed to keep per-turn context lean. Enable only when needed.",
            disabled: true,
          },
          null,
          2
        ) + "\n",
        "utf8"
      );
    }
  }

  for (const skill of loose) {
    const dest = path.join(vaultDir, "skills", skill.dirName);
    packed.push({ name: skill.dirName, from: skill.path, to: dest });
    if (!dryRun) {
      moveDirSafe(skill.path, dest);
      manifest.skills[skill.dirName] = { originalPath: skill.path, source: skill.source };
    }
    if (globalHooks && Object.prototype.hasOwnProperty.call(globalHooks, skill.dirName)) {
      migratedHooks.push(skill.dirName);
      if (!dryRun) {
        manifest.hooks[skill.dirName] = globalHooks[skill.dirName];
        vaultHooks[skill.dirName] = rewriteHookPaths(globalHooks[skill.dirName], skill.path, dest);
        delete globalHooks[skill.dirName];
      }
    }
  }

  if (!dryRun) {
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    if (migratedHooks.length > 0) {
      fs.writeFileSync(vaultHooksPath, JSON.stringify(vaultHooks, null, 2) + "\n", "utf8");
      fs.writeFileSync(globalHooksPath, JSON.stringify(globalHooks, null, 2) + "\n", "utf8");
    }
  }

  return { packed, migratedHooks, vaultDir };
}

export function restoreGlobalSkills(options = {}) {
  const home = options.homeDir ?? os.homedir();
  const geminiConfigDir = options.geminiConfigDir ?? path.join(home, ".gemini", "config");
  const vaultDir = options.vaultDir ?? path.join(geminiConfigDir, "plugins", VAULT_PLUGIN_NAME);
  const dryRun = Boolean(options.dryRun);
  const manifestPath = path.join(vaultDir, VAULT_MANIFEST_FILE);
  const manifest = readJsonSafe(manifestPath, null);
  if (!manifest) return { restored: [], restoredHooks: [] };

  const names =
    !options.names || options.names.includes("all")
      ? Object.keys(manifest.skills ?? {})
      : options.names.filter((n) => manifest.skills?.[n]);

  const globalHooksPath = path.join(geminiConfigDir, "hooks.json");
  const globalHooks = readJsonSafe(globalHooksPath, {}) ?? {};
  const vaultHooksPath = path.join(vaultDir, "hooks.json");
  const vaultHooks = readJsonSafe(vaultHooksPath, {}) ?? {};

  const restored = [];
  const restoredHooks = [];

  for (const name of names) {
    const entry = manifest.skills[name];
    const src = path.join(vaultDir, "skills", name);
    if (!fs.existsSync(src)) continue;
    restored.push({ name, from: src, to: entry.originalPath });
    if (!dryRun) {
      moveDirSafe(src, entry.originalPath);
      delete manifest.skills[name];
    }
    if (manifest.hooks?.[name]) {
      restoredHooks.push(name);
      if (!dryRun) {
        globalHooks[name] = manifest.hooks[name];
        delete manifest.hooks[name];
        delete vaultHooks[name];
      }
    }
  }

  if (!dryRun) {
    fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n", "utf8");
    if (restoredHooks.length > 0) {
      fs.writeFileSync(globalHooksPath, JSON.stringify(globalHooks, null, 2) + "\n", "utf8");
      if (Object.keys(vaultHooks).length === 0 && fs.existsSync(vaultHooksPath)) {
        fs.rmSync(vaultHooksPath, { force: true });
      } else {
        fs.writeFileSync(vaultHooksPath, JSON.stringify(vaultHooks, null, 2) + "\n", "utf8");
      }
    }
  }

  return { restored, restoredHooks };
}

export function formatAuditReport(result) {
  const lines = [];
  lines.push(`# Skills Context Audit (${path.basename(result.repoRoot)})`);
  lines.push(
    `- Active non-builtin skills: **${result.activeSkillCount}** (~${result.activeFrontmatterChars} frontmatter chars / ~${result.estTokens} est. tokens per turn)`
  );
  lines.push(`- Workspace skills (.agents/skills): ${result.workspaceSkills.map((s) => s.dirName).join(", ") || "(none)"}`);
  lines.push(
    `- Loose global skills: ${result.looseGlobalSkills.length}${
      result.looseGlobalSkills.length ? ` (${result.looseGlobalSkills.map((s) => s.dirName).join(", ")})` : " (clean)"
    }`
  );
  lines.push(`- Global hooks: ${result.globalHookNames.length ? result.globalHookNames.join(", ") : "(none)"}`);
  lines.push(
    `- Global MCP servers: ${
      result.globalMcpServers.length ? `${result.globalMcpServers.join(", ")} (isolate into workspace/plugin!)` : "(none — clean)"
    }`
  );

  if (result.workspaceIssues.length) {
    lines.push("", "## Workspace Issues");
    for (const issue of result.workspaceIssues) lines.push(`- [FAIL] ${issue}`);
  }

  if (result.extraActivePlugins.length) {
    lines.push("", "## Extra Active Global Plugins (toggle off in Antigravity UI)");
    for (const p of result.extraActivePlugins) {
      lines.push(
        `- [${p.name}](customization://${p.dir}) — ${p.skillsCount} skills, ${p.rulesCount} rules, ${p.mcpCount} MCP`
      );
    }
  }
  return lines.join("\n");
}

function parseArgs(argv) {
  const opts = { apply: false, strict: false, json: false, dryRun: false, keep: [], restore: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--apply") opts.apply = true;
    else if (a === "--strict") opts.strict = true;
    else if (a === "--json") opts.json = true;
    else if (a === "--dry-run") opts.dryRun = true;
    else if (a === "--keep" && argv[i + 1]) opts.keep = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (a === "--restore" && argv[i + 1]) opts.restore = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.restore) {
    const res = restoreGlobalSkills({ names: opts.restore, dryRun: opts.dryRun });
    console.log(opts.json ? JSON.stringify(res, null, 2) : `Restored ${res.restored.length} skills, ${res.restoredHooks.length} hooks.`);
    return;
  }
  if (opts.apply) {
    const removed = cleanNestedDuplicates({ dryRun: opts.dryRun });
    const packed = packGlobalSkills({ keepSkills: opts.keep, dryRun: opts.dryRun });
    if (opts.json) {
      console.log(JSON.stringify({ removedDuplicates: removed, ...packed }, null, 2));
    } else {
      console.log(`Cleaned ${removed.length} nested duplicate(s).`);
      console.log(`Packed ${packed.packed.length} loose global skill(s) into ${packed.vaultDir} (disabled: true).`);
      if (packed.migratedHooks.length) console.log(`Migrated global hook(s): ${packed.migratedHooks.join(", ")}.`);
    }
  }
  const report = await auditSkills();
  console.log(opts.json ? JSON.stringify(report, null, 2) : formatAuditReport(report));
  if (opts.strict && !report.ok) process.exitCode = 1;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  main();
}
