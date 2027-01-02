import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const scriptUrl = pathToFileURL(path.resolve(process.cwd(), "scripts", "audit-skills.mjs")).href;

async function loadMod() {
  return import(scriptUrl) as Promise<{
    auditSkills: (opts?: Record<string, unknown>) => Promise<{
      ok: boolean;
      workspaceIssues: string[];
      looseGlobalSkills: Array<{ dirName: string }>;
      globalHookNames: string[];
      globalMcpServers: string[];
    }>;
    cleanNestedDuplicates: (opts?: Record<string, unknown>) => string[];
    packGlobalSkills: (opts?: Record<string, unknown>) => {
      packed: Array<{ name: string }>;
      migratedHooks: string[];
      vaultDir: string;
    };
    restoreGlobalSkills: (opts?: Record<string, unknown>) => {
      restored: Array<{ name: string }>;
      restoredHooks: string[];
    };
  }>;
}

function writeSkill(baseDir: string, name: string, body = "# Skill\n") {
  const dir = path.join(baseDir, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: Test skill ${name}\n---\n${body}`,
    "utf8"
  );
  return dir;
}

describe("scripts/audit-skills.mjs", () => {
  it("detects and cleans nested duplicate skills and broken links in workspace", async () => {
    const mod = await loadMod();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "audit-skills-ws-"));
    try {
      const wsSkills = path.join(tmp, "repo", ".agents", "skills");
      const mainSkill = writeSkill(wsSkills, "mijia-geek-studio", "[ref](references/missing.md)\n");
      writeSkill(mainSkill, "mijia-geek-studio");

      const before = await mod.auditSkills({
        repoRoot: path.join(tmp, "repo"),
        geminiConfigDir: path.join(tmp, "gemini"),
        agentsGlobalDir: path.join(tmp, "agents"),
        useLiveRpc: false,
      });
      assert.equal(before.ok, false);
      assert.ok(before.workspaceIssues.some((i) => i.includes("nested duplicate")));
      assert.ok(before.workspaceIssues.some((i) => i.includes("broken link")));

      const removed = mod.cleanNestedDuplicates({ repoRoot: path.join(tmp, "repo") });
      assert.equal(removed.length, 1);
      assert.equal(fs.existsSync(path.join(mainSkill, "mijia-geek-studio")), false);
      assert.equal(fs.existsSync(path.join(mainSkill, "SKILL.md")), true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("packs loose global skills and hooks into disabled vault and restores losslessly", async () => {
    const mod = await loadMod();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "audit-skills-global-"));
    try {
      const repoRoot = path.join(tmp, "repo");
      const geminiDir = path.join(tmp, "gemini");
      const agentsDir = path.join(tmp, "agents");
      writeSkill(path.join(repoRoot, ".agents", "skills"), "mijia-geek-studio");
      const impDir = writeSkill(path.join(geminiDir, "skills"), "impeccable");
      writeSkill(path.join(geminiDir, "skills"), "keep-me");
      writeSkill(path.join(agentsDir, "skills"), "ui-ux-pro-max");

      fs.writeFileSync(
        path.join(geminiDir, "hooks.json"),
        JSON.stringify({
          impeccable: { Stop: [{ hooks: [{ command: path.join(impDir, "scripts", "impeccable.cmd") }] }] },
        }),
        "utf8"
      );

      const packed = mod.packGlobalSkills({
        geminiConfigDir: geminiDir,
        agentsGlobalDir: agentsDir,
        keepSkills: ["keep-me"],
      });
      assert.deepEqual(
        packed.packed.map((p) => p.name).sort(),
        ["impeccable", "ui-ux-pro-max"]
      );
      assert.deepEqual(packed.migratedHooks, ["impeccable"]);

      const pluginJson = JSON.parse(fs.readFileSync(path.join(packed.vaultDir, "plugin.json"), "utf8"));
      assert.equal(pluginJson.disabled, true);
      assert.equal(fs.existsSync(path.join(geminiDir, "skills", "keep-me", "SKILL.md")), true);
      assert.deepEqual(JSON.parse(fs.readFileSync(path.join(geminiDir, "hooks.json"), "utf8")), {});

      const vaultHooks = JSON.parse(fs.readFileSync(path.join(packed.vaultDir, "hooks.json"), "utf8"));
      assert.ok(vaultHooks.impeccable.Stop[0].hooks[0].command.includes("global-skills-vault"));

      const restored = mod.restoreGlobalSkills({
        geminiConfigDir: geminiDir,
        names: ["impeccable"],
      });
      assert.deepEqual(restored.restored.map((r) => r.name), ["impeccable"]);
      assert.deepEqual(restored.restoredHooks, ["impeccable"]);
      assert.equal(fs.existsSync(path.join(geminiDir, "skills", "impeccable", "SKILL.md")), true);
      const restoredHooks = JSON.parse(fs.readFileSync(path.join(geminiDir, "hooks.json"), "utf8"));
      assert.ok(restoredHooks.impeccable.Stop[0].hooks[0].command.includes(impDir));

      fs.writeFileSync(
        path.join(geminiDir, "mcp_config.json"),
        JSON.stringify({ mcpServers: { leaked: { url: "http://127.0.0.1:9999/mcp" } } }),
        "utf8"
      );
      const mcpCheck = await mod.auditSkills({
        repoRoot,
        geminiConfigDir: geminiDir,
        agentsGlobalDir: agentsDir,
        useLiveRpc: false,
      });
      assert.equal(mcpCheck.ok, false);
      assert.deepEqual(mcpCheck.globalMcpServers, ["leaked"]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("detects broken links inside references/, unindexed reference files, and dead repo paths", async () => {
    const mod = await loadMod();
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "audit-skills-refs-"));
    try {
      const repoRoot = path.join(tmp, "repo");
      const skillDir = writeSkill(
        path.join(repoRoot, ".agents", "skills"),
        "mijia-geek-studio",
        "See [index](references/index.md) and `docs/nonexistent-guide.md`.\n"
      );
      const refsDir = path.join(skillDir, "references");
      fs.mkdirSync(refsDir, { recursive: true });
      fs.writeFileSync(path.join(refsDir, "index.md"), "- [known](known.md)\n", "utf8");
      fs.writeFileSync(path.join(refsDir, "known.md"), "Broken [sub](missing-sub.md)\n", "utf8");
      fs.writeFileSync(path.join(refsDir, "orphan.md"), "# Orphan\n", "utf8");

      const report = await mod.auditSkills({
        repoRoot,
        geminiConfigDir: path.join(tmp, "gemini"),
        agentsGlobalDir: path.join(tmp, "agents"),
        useLiveRpc: false,
      });
      assert.equal(report.ok, false);
      assert.ok(report.workspaceIssues.some((i) => i.includes("missing-sub.md")));
      assert.ok(report.workspaceIssues.some((i) => i.includes("unindexed reference in mijia-geek-studio/references/index.md: orphan.md")));
      assert.ok(report.workspaceIssues.some((i) => i.includes("docs/nonexistent-guide.md")));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
