#!/usr/bin/env node
/**
 * Mijia Geek Studio - 跨平台纯 Node 一键开箱向导（零 Python 依赖）
 *
 * SPDX-License-Identifier: LicenseRef-MITNC-1.0
 *
 * 支持平台：Windows / macOS / Linux
 * 支持挂载的 AI 客户端（严格遵循 MITNC-1.0，彻底排除 Anthropic / Claude 系工具）：
 *   - Google Antigravity (Gemini)
 *   - OpenAI Codex
 *   - Cursor
 *   - Windsurf
 *   - Hermes
 *
 * 用法：
 *   node scripts/setup.mjs --gateway 192.168.1.100
 *   node scripts/setup.mjs --gateway 192.0.2.10 --dry-run
 *   node scripts/setup.mjs --export-ledger [--port 3790]
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, "..");

const SERVICE_NAME = "mijia-geek-studio-mcp";
const MAC_LABEL = "io.github.frankfushmomentlab.mijia-geek-studio-mcp";
const SKILL_NAME = "mijia-geek-studio";
const DEFAULT_PORT = 3790;
const SUPPORTED_CLIENTS = ["antigravity", "codex", "cursor", "windsurf", "hermes"];
const FORBIDDEN_PATTERN = /(claude|anthropic)/i;

// ==================== CLI 参数解析 ====================

function printHelp() {
  console.log(`Mijia Geek Studio 一键开箱向导 (纯 Node >= 20.6，零 Python 依赖)

用法：
  node scripts/setup.mjs [选项]

选项：
  --gateway <IP|URL>       米家中枢网关局域网 IP 或 URL（例如 192.168.1.100 或 http://192.168.1.100）
  --port <PORT>            本地常驻 HTTP MCP 端口（默认 ${DEFAULT_PORT}）
  --token <TOKEN>          可选 MCP_AUTH_TOKEN（仅监听 127.0.0.1 时可留空）
  --proxy <URL>            可选 MIOT_SPEC_PROXY（拉取 MIoT Spec 的代理地址）
  --clients <LIST>         指定挂载客户端（逗号分隔）：${SUPPORTED_CLIENTS.join(",")}
                           默认自动探测已安装客户端；依 MITNC-1.0 严禁包含 Claude 系工具
  --export-ledger          仅执行纯 Node 家庭设备台账与可视化 HTML 看板导出（连接本地 MCP）
  --skip-build             跳过 npm run build
  --skip-service           跳过系统后台常驻服务注册
  --skip-clients           跳过 AI 客户端 MCP 与 Skill 挂载
  --dry-run                零副作用隔离测试模式：仅在临时目录渲染模板并打印计划动作
  --out-dir <DIR>          配合 --dry-run 指定输出预览目录
  -h, --help               显示本帮助

注意：
  本仓库受 MIT + NO CLAUDE License (MITNC-1.0) 保护。
  本向导绝不会读取、修改或注册任何 Anthropic / Claude 系客户端配置。
`);
}

function parseArgs(argv) {
  const opts = {
    gateway: process.env.GATEWAY_URL || "",
    port: Number(process.env.MCP_HTTP_PORT || DEFAULT_PORT),
    token: process.env.MCP_AUTH_TOKEN || "",
    proxy: process.env.MIOT_SPEC_PROXY || "",
    clients: null,
    exportLedger: false,
    skipBuild: false,
    skipService: false,
    skipClients: false,
    dryRun: false,
    outDir: "",
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "-h" || arg === "--help") {
      opts.help = true;
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--export-ledger") {
      opts.exportLedger = true;
    } else if (arg === "--skip-build") {
      opts.skipBuild = true;
    } else if (arg === "--skip-service") {
      opts.skipService = true;
    } else if (arg === "--skip-clients") {
      opts.skipClients = true;
    } else if (arg === "--gateway" && argv[i + 1]) {
      opts.gateway = argv[++i];
    } else if (arg.startsWith("--gateway=")) {
      opts.gateway = arg.slice("--gateway=".length);
    } else if (arg === "--port" && argv[i + 1]) {
      opts.port = Number(argv[++i]);
    } else if (arg.startsWith("--port=")) {
      opts.port = Number(arg.slice("--port=".length));
    } else if (arg === "--token" && argv[i + 1]) {
      opts.token = argv[++i];
    } else if (arg.startsWith("--token=")) {
      opts.token = arg.slice("--token=".length);
    } else if (arg === "--proxy" && argv[i + 1]) {
      opts.proxy = argv[++i];
    } else if (arg.startsWith("--proxy=")) {
      opts.proxy = arg.slice("--proxy=".length);
    } else if (arg === "--clients" && argv[i + 1]) {
      opts.clients = argv[++i].split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    } else if (arg.startsWith("--clients=")) {
      opts.clients = arg.slice("--clients=".length).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
    } else if (arg === "--out-dir" && argv[i + 1]) {
      opts.outDir = argv[++i];
    } else if (arg.startsWith("--out-dir=")) {
      opts.outDir = arg.slice("--out-dir=".length);
    } else {
      throw new Error(`未知参数：${arg}（使用 --help 查看用法）`);
    }
  }

  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) {
    throw new Error(`无效端口：${opts.port}（范围 1..65535）`);
  }
  return opts;
}

// ==================== 环境与地址校验 ====================

function checkNodeVersion() {
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < 20 || (major === 20 && minor < 6)) {
    throw new Error(`需要 Node.js >= 20.6.0（当前 ${process.versions.node}）`);
  }
}

function normalizeGateway(raw) {
  const trimmed = String(raw || "").trim();
  if (!trimmed) {
    throw new Error("请通过 --gateway <IP> 提供米家中枢网关局域网地址（例如 192.168.1.100）");
  }
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`;
  let parsed;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error(`无法解析网关地址：${raw}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`网关协议仅支持 http:// 或 https://（收到 ${parsed.protocol}）`);
  }
  if (!parsed.hostname) {
    throw new Error(`网关地址缺少主机名：${raw}`);
  }
  const cleanUrl = `${parsed.protocol}//${parsed.host}`;
  return {
    url: cleanUrl,
    host: parsed.hostname,
    origin: `${parsed.protocol}//${parsed.host}`,
  };
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function writeUtf8(filePath, content) {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, content, "utf8");
}

function sanitizeJsonConfig(filePath, patchFn) {
  let obj = {};
  if (fs.existsSync(filePath)) {
    const raw = fs.readFileSync(filePath, "utf8").trim();
    if (raw) {
      obj = JSON.parse(raw);
    }
  }
  const updated = patchFn(obj);
  return JSON.stringify(updated, null, 2) + "\n";
}

function xmlEscape(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

// ==================== 1. 渲染 Chrome MV3 manifest ====================

function renderManifest(gatewayInfo, port, targetDir, dryRun) {
  const tplPath = path.join(REPO_ROOT, "extension", "manifest.template.json");
  if (!fs.existsSync(tplPath)) {
    throw new Error(`未找到模板文件：${tplPath}`);
  }
  const template = fs.readFileSync(tplPath, "utf8");
  const rendered = template.replaceAll("<GATEWAY_IP>", gatewayInfo.host);
  const parsed = JSON.parse(rendered);

  // 确保本地动态端口在 host_permissions 中可用
  const localOrigins = [`http://127.0.0.1/*`, `http://localhost/*`];
  parsed.host_permissions = Array.from(new Set([...(parsed.host_permissions || []), ...localOrigins]));
  if (port !== DEFAULT_PORT) {
    console.log(`  [提示] 自定义端口 ${port}：请同步检查 extension/background.js 中的 BRIDGE_BASE_URL`);
  }

  const outPath = path.join(targetDir, "manifest.json");
  writeUtf8(outPath, JSON.stringify(parsed, null, 2) + "\n");
  console.log(`  [OK] ${dryRun ? "(dry-run) " : ""}已渲染 MV3 扩展清单 -> ${outPath}`);
  return outPath;
}

// ==================== 2. 跨平台后台常驻服务模板 & 注册 ====================

function buildEnvLines(gatewayInfo, opts) {
  const lines = [
    `GATEWAY_URL=${gatewayInfo.url}`,
    `MCP_HTTP_HOST=127.0.0.1`,
    `MCP_HTTP_PORT=${opts.port}`,
  ];
  if (opts.token) lines.push(`MCP_AUTH_TOKEN=${opts.token}`);
  if (opts.proxy) lines.push(`MIOT_SPEC_PROXY=${opts.proxy}`);
  return lines;
}

function buildMacLaunchAgentPlist(nodeBin, cliEntry, envMap, logDir) {
  const envXml = Object.entries(envMap)
    .map(([k, v]) => `    <key>${xmlEscape(k)}</key>\n    <string>${xmlEscape(v)}</string>`)
    .join("\n");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${xmlEscape(MAC_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xmlEscape(nodeBin)}</string>
    <string>${xmlEscape(cliEntry)}</string>
    <string>--http</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${xmlEscape(REPO_ROOT)}</string>
  <key>EnvironmentVariables</key>
  <dict>
${envXml}
  </dict>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${xmlEscape(path.join(logDir, "mcp.out.log"))}</string>
  <key>StandardErrorPath</key>
  <string>${xmlEscape(path.join(logDir, "mcp.err.log"))}</string>
</dict>
</plist>
`;
}

function buildSystemdUnit(nodeBin, cliEntry, envFile) {
  return `[Unit]
Description=Mijia Geek Studio MCP HTTP Daemon
After=network-online.target

[Service]
Type=simple
WorkingDirectory=${REPO_ROOT}
EnvironmentFile=${envFile}
ExecStart="${nodeBin}" "${cliEntry}" --http
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`;
}

function buildWindowsEnvScriptHint(gatewayInfo, opts) {
  const psArgs = [
    "-ExecutionPolicy", "Bypass",
    "-File", path.join(REPO_ROOT, "scripts", "install-service.ps1"),
    "-GatewayUrl", gatewayInfo.url,
    "-Port", String(opts.port),
  ];
  if (opts.token) psArgs.push("-Token", opts.token);
  if (opts.proxy) psArgs.push("-MiotSpecProxy", opts.proxy);
  return psArgs;
}

function setupBackgroundService(gatewayInfo, opts, dryRunOutDir) {
  const platform = process.platform;
  const nodeBin = process.execPath;
  const cliEntry = path.join(REPO_ROOT, "dist", "mcp", "mcp", "cli.js");
  const envLines = buildEnvLines(gatewayInfo, opts);
  const envMap = Object.fromEntries(envLines.map((line) => {
    const idx = line.indexOf("=");
    return [line.slice(0, idx), line.slice(idx + 1)];
  }));

  if (opts.dryRun) {
    const svcDir = path.join(dryRunOutDir, "service");
    writeUtf8(path.join(svcDir, `${SERVICE_NAME}.env`), envLines.join("\n") + "\n");
    writeUtf8(
      path.join(svcDir, `${MAC_LABEL}.plist`),
      buildMacLaunchAgentPlist(nodeBin, cliEntry, envMap, svcDir)
    );
    writeUtf8(
      path.join(svcDir, `${SERVICE_NAME}.service`),
      buildSystemdUnit(nodeBin, cliEntry, path.join(svcDir, `${SERVICE_NAME}.env`))
    );
    const winArgs = buildWindowsEnvScriptHint(gatewayInfo, opts);
    writeUtf8(
      path.join(svcDir, "windows-command.txt"),
      `powershell ${winArgs.map((a) => (a.includes(" ") ? `"${a}"` : a)).join(" ")}\n`
    );
    console.log(`  [OK] (dry-run) 已生成 Win/macOS/Linux 服务模板 -> ${svcDir}`);
    return;
  }

  if (platform === "win32") {
    const psArgs = buildWindowsEnvScriptHint(gatewayInfo, opts);
    console.log(`  [INFO] 正在通过 scripts/install-service.ps1 注册 Windows 计划任务 ${SERVICE_NAME} ...`);
    execFileSync("powershell.exe", psArgs, { stdio: "inherit", cwd: REPO_ROOT });
    return;
  }

  if (platform === "darwin") {
    const home = os.homedir();
    const logDir = path.join(home, "Library", "Logs", "mijia-geek-studio");
    const plistPath = path.join(home, "Library", "LaunchAgents", `${MAC_LABEL}.plist`);
    ensureDir(logDir);
    writeUtf8(plistPath, buildMacLaunchAgentPlist(nodeBin, cliEntry, envMap, logDir));
    const uid = process.getuid ? process.getuid() : 501;
    spawnSync("launchctl", ["bootout", `gui/${uid}`, plistPath], { stdio: "ignore" });
    execFileSync("launchctl", ["bootstrap", `gui/${uid}`, plistPath], { stdio: "inherit" });
    console.log(`  [OK] 已注册 macOS LaunchAgent -> ${plistPath}`);
    return;
  }

  if (platform === "linux") {
    const home = os.homedir();
    const configHome = process.env.XDG_CONFIG_HOME || path.join(home, ".config");
    const stateHome = process.env.XDG_STATE_HOME || path.join(home, ".local", "state");
    const envFile = path.join(stateHome, "mijia-geek-studio", `${SERVICE_NAME}.env`);
    const unitPath = path.join(configHome, "systemd", "user", `${SERVICE_NAME}.service`);
    writeUtf8(envFile, envLines.join("\n") + "\n");
    writeUtf8(unitPath, buildSystemdUnit(nodeBin, cliEntry, envFile));
    execFileSync("systemctl", ["--user", "daemon-reload"], { stdio: "inherit" });
    execFileSync("systemctl", ["--user", "enable", "--now", `${SERVICE_NAME}.service`], { stdio: "inherit" });
    console.log(`  [OK] 已注册 Linux systemd 用户服务 -> ${unitPath}`);
    return;
  }

  console.log(`  [WARN] 当前平台 ${platform} 暂不支持自动注册系统服务，请手动运行：node ${cliEntry} --http`);
}

// ==================== 3. AI 客户端 MCP + Skill 自动挂载（严格排除 Claude） ====================

function getClientRegistry(home) {
  return {
    antigravity: {
      name: "Google Antigravity (Gemini)",
      detectDirs: [path.join(home, ".gemini", "antigravity"), path.join(home, ".gemini", "config")],
      detectDir: path.join(home, ".gemini", "config"),
      mcpConfigPath: path.join(REPO_ROOT, ".agents", "plugins", "mijia-mcp", "mcp_config.json"),
      pluginMetaPath: path.join(REPO_ROOT, ".agents", "plugins", "mijia-mcp", "plugin.json"),
      skillTargetDir: path.join(home, ".gemini", "config", "skills", SKILL_NAME),
      format: "mcpServers-httpUrl",
      workspacePlugin: true,
    },
    codex: {
      name: "OpenAI Codex",
      detectDir: path.join(home, ".codex"),
      mcpConfigPath: path.join(home, ".codex", "config.toml"),
      skillTargetDir: path.join(home, ".agents", "skills", SKILL_NAME),
      format: "codex-toml",
    },
    cursor: {
      name: "Cursor",
      detectDir: path.join(home, ".cursor"),
      mcpConfigPath: path.join(home, ".cursor", "mcp.json"),
      skillTargetDir: path.join(home, ".cursor", "skills", SKILL_NAME),
      format: "mcpServers-url",
    },
    windsurf: {
      name: "Windsurf",
      detectDir: path.join(home, ".codeium", "windsurf"),
      mcpConfigPath: path.join(home, ".codeium", "windsurf", "mcp_config.json"),
      skillTargetDir: path.join(home, ".codeium", "windsurf", "skills", SKILL_NAME),
      format: "mcpServers-serverUrl",
    },
    hermes: {
      name: "Hermes",
      detectDir: path.join(home, ".hermes"),
      mcpConfigPath: path.join(home, ".hermes", "mcp.json"),
      skillTargetDir: path.join(home, ".hermes", "skills", SKILL_NAME),
      format: "mcpServers-url",
    },
  };
}

function buildMcpEntry(format, mcpUrl, token) {
  const headers = token ? { Authorization: `Bearer ${token}` } : undefined;
  if (format === "mcpServers-serverUrl") {
    return headers ? { serverUrl: mcpUrl, headers } : { serverUrl: mcpUrl };
  }
  if (format === "mcpServers-httpUrl") {
    return headers ? { url: mcpUrl, httpUrl: mcpUrl, headers } : { url: mcpUrl };
  }
  return headers ? { url: mcpUrl, headers } : { url: mcpUrl };
}

function mergeCodexToml(existing, mcpUrl, token) {
  const blockHeader = `[mcp_servers."${SKILL_NAME}"]`;
  const lines = [
    blockHeader,
    `url = "${mcpUrl}"`,
  ];
  if (token) {
    lines.push(`http_headers = { Authorization = "Bearer ${token}" }`);
  }
  const block = lines.join("\n") + "\n";

  const escaped = blockHeader.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sectionRe = new RegExp(`${escaped}[\\s\\S]*?(?=\\n\\[|$)`, "m");
  if (sectionRe.test(existing)) {
    return existing.replace(sectionRe, block.trimEnd());
  }
  return `${existing.trimEnd()}${existing.trim() ? "\n\n" : ""}${block}`;
}

function copyDirRecursive(src, dest) {
  ensureDir(dest);
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function resolveTargetClients(requestedClients, registry) {
  if (requestedClients && requestedClients.length > 0) {
    const chosen = [];
    for (const c of requestedClients) {
      if (FORBIDDEN_PATTERN.test(c)) {
        console.warn(`  [MITNC-1.0 拦截] 已拒绝挂载 excluded 客户端 "${c}"（本仓库许可证禁止 Anthropic / Claude 系使用）`);
        continue;
      }
      if (!registry[c]) {
        console.warn(`  [SKIP] 未识别的客户端：${c}（支持：${SUPPORTED_CLIENTS.join(", ")}）`);
        continue;
      }
      chosen.push(c);
    }
    return chosen;
  }

  return SUPPORTED_CLIENTS.filter((id) => {
    const dirs = registry[id].detectDirs || [registry[id].detectDir];
    return dirs.some((d) => fs.existsSync(d));
  });
}

function mountClients(opts, dryRunOutDir) {
  const home = os.homedir();
  const registry = getClientRegistry(home);
  const mcpUrl = `http://127.0.0.1:${opts.port}/mcp`;
  const skillSrc = path.join(REPO_ROOT, ".agents", "skills", SKILL_NAME);

  let targets = resolveTargetClients(opts.clients, registry);
  if (opts.dryRun && targets.length === 0) {
    // 干跑模式即使宿主机未安装任何客户端，也生成全部 5 份模板以供验证
    targets = [...SUPPORTED_CLIENTS];
  }

  if (targets.length === 0) {
    console.log("  [INFO] 未自动探测到已安装的兼容 AI 客户端，可稍后用 --clients antigravity,codex,cursor,windsurf,hermes 指定");
    return;
  }

  for (const id of targets) {
    const client = registry[id];
    const targetConfigPath = opts.dryRun
      ? path.join(dryRunOutDir, "clients", id, path.basename(client.mcpConfigPath))
      : client.mcpConfigPath;

    // 纵深防御：绝对禁止触碰任何包含 claude / anthropic 的路径
    if (FORBIDDEN_PATTERN.test(targetConfigPath) || FORBIDDEN_PATTERN.test(client.skillTargetDir)) {
      throw new Error(`MITNC-1.0 安全红线：拒绝写入路径 ${targetConfigPath}`);
    }

    if (client.format === "codex-toml") {
      const existing = fs.existsSync(targetConfigPath) ? fs.readFileSync(targetConfigPath, "utf8") : "";
      const next = mergeCodexToml(existing, mcpUrl, opts.token);
      writeUtf8(targetConfigPath, next);
    } else {
      const next = sanitizeJsonConfig(targetConfigPath, (obj) => {
        const mcpServers = obj.mcpServers && typeof obj.mcpServers === "object" ? { ...obj.mcpServers } : {};
        mcpServers[SKILL_NAME] = buildMcpEntry(client.format, mcpUrl, opts.token);
        return { ...obj, mcpServers };
      });
      writeUtf8(targetConfigPath, next);
      if (client.workspacePlugin && client.pluginMetaPath) {
        const targetMetaPath = opts.dryRun
          ? path.join(dryRunOutDir, "clients", id, path.basename(client.pluginMetaPath))
          : client.pluginMetaPath;
        if (!fs.existsSync(targetMetaPath)) {
          writeUtf8(
            targetMetaPath,
            JSON.stringify(
              {
                name: "mijia-mcp",
                displayName: "Mijia Geek Studio MCP",
                version: "1.0.0",
                description: `Workspace-scoped MCP server for Mijia Geek Studio (${mcpUrl}).`,
              },
              null,
              2
            ) + "\n"
          );
        }
      }
    }

    const workspaceScopedSkill = id === "antigravity" || id === "codex";
    if (fs.existsSync(skillSrc) && !workspaceScopedSkill) {
      if (opts.dryRun) {
        console.log(`  [OK] (dry-run) 已生成 ${client.name} 配置 -> ${targetConfigPath}（Skill 源：${skillSrc}）`);
      } else {
        copyDirRecursive(skillSrc, client.skillTargetDir);
        console.log(`  [OK] 已挂载 ${client.name}：MCP -> ${targetConfigPath}；Skill -> ${client.skillTargetDir}`);
      }
    } else {
      const note = fs.existsSync(skillSrc) && workspaceScopedSkill
        ? "（复用工作区 .agents/skills/mijia-geek-studio，保持全局上下文零污染）"
        : "";
      console.log(`  [OK] ${opts.dryRun ? "(dry-run) " : ""}已写入 ${client.name} MCP 配置 -> ${targetConfigPath}${note}`);
    }
  }
}

// ==================== 4. 纯 Node 家庭台账与 HTML 看板导出（--export-ledger） ====================

function classifyDevice(dev) {
  const did = String(dev?.did || "");
  const name = String(dev?.name || "");
  const model = String(dev?.model || dev?.modelName || "");
  const urn = String(dev?.urn || "");
  const joined = `${did} ${name} ${model} ${urn}`.toLowerCase();

  if (did.startsWith("group.") ||
      ((name.includes("灯组") || model.includes("灯组") || joined.includes("lightgroup") || joined.includes("light-group") || model.toLowerCase().includes("group")) &&
       (urn.includes(":light:") || name.includes("灯") || model.includes("灯") || joined.includes("light")))) {
    return "light_group";
  }
  if (urn.includes(":device:light:") || urn.includes(":light:") ||
      ["灯", "灯带", "射灯", "筒灯", "吸顶灯", "台灯", "吊灯", "壁灯", "落地灯", "氛围灯", "格栅灯"].some((k) => name.includes(k) || model.includes(k))) {
    return "light";
  }
  if (urn.includes(":sensor") || joined.includes("sensor") ||
      ["传感器", "人体", "人在", "门窗", "温湿度", "光照", "水浸", "烟雾", "燃气", "存在"].some((k) => name.includes(k) || model.includes(k))) {
    return "sensor";
  }
  if (urn.includes(":switch:") || urn.includes(":remote-control:") || joined.includes("switch") ||
      ["开关", "旋钮", "面板", "按键", "无线开关", "魔方"].some((k) => name.includes(k) || model.includes(k))) {
    return "switch";
  }
  return "other";
}

function isCloudBridgeSpeaker(dev) {
  const joined = `${dev?.name || ""} ${dev?.model || ""} ${dev?.modelName || ""} ${dev?.urn || ""}`.toLowerCase();
  return joined.includes(":speaker:") || joined.includes(":control-panel:") ||
    ["音箱", "小爱", "中控", "智能屏"].some((k) => joined.includes(k));
}

function yamlStr(val) {
  return JSON.stringify(String(val ?? ""));
}

function escapeHtml(val) {
  return String(val ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

async function callMcpTool(mcpUrl, token, toolName, args) {
  const headers = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };
  if (token) headers.Authorization = `Bearer ${token}`;

  const initRes = await fetch(mcpUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "mijia-geek-studio-setup", version: "1.0.0" },
      },
    }),
  });
  if (!initRes.ok) {
    throw new Error(`无法连接本地 MCP 服务 ${mcpUrl}（HTTP ${initRes.status}）`);
  }
  const sessionId = initRes.headers.get("mcp-session-id");
  const callHeaders = { ...headers };
  if (sessionId) callHeaders["mcp-session-id"] = sessionId;

  const res = await fetch(mcpUrl, {
    method: "POST",
    headers: callHeaders,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: toolName, arguments: args || {} },
    }),
  });
  const text = await res.text();
  // 兼容 JSON 与 SSE text/event-stream 响应
  const dataLine = text.split(/\r?\n/).find((l) => l.startsWith("data:"));
  const payload = JSON.parse(dataLine ? dataLine.slice(5).trim() : text);
  if (payload.error) {
    throw new Error(`MCP ${toolName} 报错：${payload.error.message || JSON.stringify(payload.error)}`);
  }
  const contentText = payload.result?.content?.[0]?.text || "";
  if (payload.result?.isError) {
    throw new Error(`MCP ${toolName} 返回错误：${contentText}`);
  }
  if (payload.result?.structuredContent) {
    return payload.result.structuredContent;
  }
  return contentText ? JSON.parse(contentText) : payload.result;
}

function renderLedgerYaml(devices, gatewayUrl, mcpUrl) {
  const byRoom = new Map();
  const lightGroups = [];
  const cloudBridgeSpeakers = [];
  const counts = { light_group: 0, light: 0, sensor: 0, switch: 0, other: 0 };

  for (const dev of devices) {
    const room = dev.roomName || dev.room || "未分区";
    const category = classifyDevice(dev);
    const model = dev.model || dev.modelName || "";
    const online = typeof dev.online === "boolean" ? dev.online : true;
    counts[category] = (counts[category] || 0) + 1;
    const enriched = { ...dev, room, category, model, online };
    if (!byRoom.has(room)) byRoom.set(room, []);
    byRoom.get(room).push(enriched);
    if (category === "light_group") lightGroups.push(enriched);
    if (isCloudBridgeSpeaker(dev)) cloudBridgeSpeakers.push(enriched);
  }

  const lines = [
    "# Mijia Geek Studio - 家庭设备台账（纯 Node 自动导出，已加入 .gitignore）",
    `generated_at: ${yamlStr(new Date().toISOString())}`,
    "gateway:",
    `  url: ${yamlStr(gatewayUrl || "http://<GATEWAY_IP>")}`,
    `  mcp_endpoint: ${yamlStr(mcpUrl)}`,
    "summary:",
    `  total_devices: ${devices.length}`,
    `  light_groups: ${counts.light_group}`,
    `  lights: ${counts.light}`,
    `  sensors: ${counts.sensor}`,
    `  switches: ${counts.switch}`,
    `  cloud_bridge_speakers: ${cloudBridgeSpeakers.length}`,
    `  others: ${counts.other}`,
    "",
    "light_groups:",
  ];

  if (lightGroups.length === 0) {
    lines.push("  []");
  } else {
    for (const lg of lightGroups) {
      lines.push(`  - did: ${yamlStr(lg.did)}`);
      lines.push(`    name: ${yamlStr(lg.name || lg.did)}`);
      lines.push(`    room: ${yamlStr(lg.room)}`);
      lines.push(`    model: ${yamlStr(lg.model)}`);
      lines.push(`    online: ${lg.online}`);
    }
  }

  lines.push("", "cloud_bridge_speakers:");
  if (cloudBridgeSpeakers.length === 0) {
    lines.push("  []");
  } else {
    for (const sp of cloudBridgeSpeakers) {
      lines.push(`  - did: ${yamlStr(sp.did)}`);
      lines.push(`    name: ${yamlStr(sp.name || sp.did)}`);
      lines.push(`    room: ${yamlStr(sp.room)}`);
      lines.push(`    model: ${yamlStr(sp.model)}`);
      lines.push(`    online: ${sp.online}`);
    }
  }

  lines.push("", "rooms:");
  for (const [room, list] of byRoom.entries()) {
    lines.push(`  ${yamlStr(room)}:`);
    for (const item of list) {
      lines.push(`    - did: ${yamlStr(item.did)}`);
      lines.push(`      name: ${yamlStr(item.name || item.did)}`);
      lines.push(`      category: ${item.category}`);
      lines.push(`      model: ${yamlStr(item.model)}`);
      lines.push(`      online: ${item.online}`);
      if (item.urn) lines.push(`      urn: ${yamlStr(item.urn)}`);
    }
  }
  return lines.join("\n") + "\n";
}

function renderLedgerHtml(devices, generatedAt) {
  const byRoom = new Map();
  for (const dev of devices) {
    const room = dev.roomName || dev.room || "未分区";
    if (!byRoom.has(room)) byRoom.set(room, []);
    byRoom.get(room).push({ ...dev, kind: classifyDevice(dev) });
  }

  const badgeColors = {
    light_group: "#00b49d",
    light: "#d9822b",
    sensor: "#3b82f6",
    switch: "#8b5cf6",
    other: "#64748b",
  };
  const badgeLabels = {
    light_group: "灯组",
    light: "单灯",
    sensor: "传感器",
    switch: "开关",
    other: "其他",
  };

  const roomSections = Array.from(byRoom.entries())
    .map(([room, list]) => {
      const cards = list
        .map(
          (d) => `<article class="card">
  <div class="card-top">
    <span class="badge" style="background:${badgeColors[d.kind] || "#64748b"}">${escapeHtml(badgeLabels[d.kind] || d.kind)}</span>
    <span class="did">${escapeHtml(d.did)}</span>
  </div>
  <h3>${escapeHtml(d.name || d.did)}</h3>
  <p class="meta">${escapeHtml(d.model || d.modelName || d.urn || "未知型号")}</p>
</article>`
        )
        .join("\n");
      return `<section class="room">
  <h2>${escapeHtml(room)} <small>(${list.length})</small></h2>
  <div class="grid">${cards}</div>
</section>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Mijia Geek Studio - 家庭设备台账预览</title>
<style>
  :root { --bg:#f4f7f8; --surface:#fff; --ink:#152028; --muted:#5c6b77; --line:#dce3e8; --accent:#00b49d; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#0f1419; --surface:#171f27; --ink:#eef3f7; --muted:#8fa0ae; --line:#27333f; --accent:#18d4bc; }
  }
  * { box-sizing:border-box; }
  body { margin:0; padding:28px; font-family:system-ui,-apple-system,"Segoe UI",sans-serif; background:var(--bg); color:var(--ink); }
  header { max-width:1180px; margin:0 auto 24px; display:flex; flex-wrap:wrap; justify-content:space-between; gap:12px; align-items:flex-end; border-bottom:1px solid var(--line); padding-bottom:16px; }
  h1 { margin:0; font-size:22px; }
  .sub { color:var(--muted); font-size:13px; }
  main { max-width:1180px; margin:0 auto; display:grid; gap:24px; }
  .room h2 { margin:0 0 12px; font-size:16px; display:flex; align-items:center; gap:8px; }
  .room small { color:var(--muted); font-weight:400; }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(230px,1fr)); gap:12px; }
  .card { background:var(--surface); border:1px solid var(--line); border-radius:14px; padding:14px; }
  .card-top { display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:8px; }
  .badge { color:#fff; font-size:11px; padding:2px 8px; border-radius:999px; font-weight:600; }
  .did { font-family:ui-monospace,Consolas,monospace; font-size:11px; color:var(--muted); overflow:hidden; text-overflow:ellipsis; white-space:nowrap; max-width:130px; }
  .card h3 { margin:0 0 6px; font-size:15px; line-height:1.3; }
  .meta { margin:0; color:var(--muted); font-size:12px; word-break:break-all; }
</style>
</head>
<body>
<header>
  <div>
    <h1>Mijia Geek Studio · 家庭设备台账</h1>
    <div class="sub">纯 Node 离线导出 · 共 ${devices.length} 台设备 · 生成于 ${escapeHtml(generatedAt)}</div>
  </div>
</header>
<main>${roomSections || "<p class=\"sub\">暂未读取到设备数据。</p>"}</main>
</body>
</html>
`;
}

async function exportLedger(opts, dryRunOutDir) {
  const mcpUrl = `http://127.0.0.1:${opts.port}/mcp`;
  const baseOut = opts.dryRun ? dryRunOutDir : (opts.outDir ? path.resolve(opts.outDir) : REPO_ROOT);
  const dataDir = path.join(baseOut, "data");
  ensureDir(dataDir);

  let devices = [];
  if (opts.dryRun) {
    devices = [
      { did: "group.1000000000000000001", name: "客厅主灯组", roomName: "客厅", model: "xiaomi.light.group", online: true, urn: "urn:miot-spec-v2:device:light:0000A001:xiaomi-group:1" },
      { did: "1000000001", name: "客厅人在传感器", roomName: "客厅", model: "example.sensor.occupy", online: true, urn: "urn:miot-spec-v2:device:occupancy-sensor:0000A0BF:example:1" },
      { did: "1000000002", name: "餐厨三键开关", roomName: "餐厨区", model: "example.switch.b3", online: true, urn: "urn:miot-spec-v2:device:switch:0000A003:example:1" },
    ];
  } else {
    const res = await callMcpTool(mcpUrl, opts.token, "mijia_get_devices", { response_format: "json" });
    devices = Array.isArray(res) ? res : Array.isArray(res?.devices) ? res.devices : [];
  }

  const now = new Date().toISOString();
  const yamlPath = path.join(dataDir, "home-profile.yaml");
  const htmlPath = path.join(dataDir, "devices-preview.html");
  writeUtf8(yamlPath, renderLedgerYaml(devices, opts.gateway, mcpUrl));
  writeUtf8(htmlPath, renderLedgerHtml(devices, now));

  console.log(`  [OK] ${opts.dryRun ? "(dry-run) " : ""}已导出设备台账 -> ${yamlPath}`);
  console.log(`  [OK] ${opts.dryRun ? "(dry-run) " : ""}已导出可视化看板 -> ${htmlPath}`);
}

// ==================== 主入口 ====================

async function promptGatewayIfNeeded(opts) {
  if (opts.gateway || opts.exportLedger) return opts.gateway;
  if (!process.stdin.isTTY) {
    throw new Error("非交互终端下请传入 --gateway <网关IP>（例如 node scripts/setup.mjs --gateway 192.168.1.100）");
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question("请输入小米中枢网关局域网 IP（例如 192.168.1.100）：");
    return answer.trim();
  } finally {
    rl.close();
  }
}

async function main() {
  checkNodeVersion();
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    return;
  }

  let dryRunOutDir = "";
  if (opts.dryRun) {
    dryRunOutDir = opts.outDir
      ? path.resolve(opts.outDir)
      : fs.mkdtempSync(path.join(os.tmpdir(), "mijia-setup-dryrun-"));
    ensureDir(dryRunOutDir);
    console.log(`[DRY-RUN] 零副作用隔离测试模式，所有产物仅写入：${dryRunOutDir}`);
  }

  if (opts.exportLedger) {
    console.log("[1/1] 纯 Node 导出家庭设备台账与 HTML 看板...");
    await exportLedger(opts, dryRunOutDir);
    return;
  }

  const rawGateway = await promptGatewayIfNeeded(opts);
  const gatewayInfo = normalizeGateway(rawGateway);
  console.log(`Mijia Geek Studio 开箱配置：网关=${gatewayInfo.url}，端口=${opts.port}，平台=${process.platform}`);

  // Step 1: 构建项目
  if (!opts.skipBuild && !opts.dryRun) {
    console.log("[1/4] 执行 npm run build ...");
    const npmCmd = process.platform === "win32" ? "npm.cmd" : "npm";
    execFileSync(npmCmd, ["run", "build"], { stdio: "inherit", cwd: REPO_ROOT });
  } else {
    console.log("[1/4] 跳过构建（--skip-build 或 --dry-run）");
  }

  // Step 2: 渲染 Chrome MV3 manifest
  console.log("[2/4] 渲染 Chrome MV3 画布直连扩展清单 ...");
  const extDir = opts.dryRun ? path.join(dryRunOutDir, "extension") : path.join(REPO_ROOT, "extension");
  renderManifest(gatewayInfo, opts.port, extDir, opts.dryRun);

  // Step 3: 注册跨平台后台常驻服务
  if (!opts.skipService) {
    console.log("[3/4] 配置系统后台常驻 MCP HTTP 服务 ...");
    setupBackgroundService(gatewayInfo, opts, dryRunOutDir);
  } else {
    console.log("[3/4] 跳过后台服务注册（--skip-service）");
  }

  // Step 4: 挂载非 Claude 系 AI 客户端 MCP 与 Skill
  if (!opts.skipClients) {
    console.log("[4/4] 挂载兼容 AI 客户端 MCP 与 Skill（严格排除 Claude 系工具）...");
    mountClients(opts, dryRunOutDir);
  } else {
    console.log("[4/4] 跳过 AI 客户端挂载（--skip-clients）");
  }

  if (opts.dryRun) {
    await exportLedger(opts, dryRunOutDir);
    console.log(`\n[DRY-RUN 完成] 请检查隔离目录：${dryRunOutDir}`);
    return;
  }

  console.log(`
✅ 开箱初始化完成！下一步：
1. Chrome 打开 chrome://extensions -> 开启「开发者模式」->「加载未打包的扩展程序」选择：${path.join(REPO_ROOT, "extension")}
2. 在 AI Agent 中调用 mijia_status(verify=true)；若提示 [AUTH_REQUIRED]，从米家 App「中枢网关 -> 右上角 ··· -> 自动化极客版」获取 6 位一次性登录码完成鉴权。
3. 鉴权完成后运行：npm run export-ledger  生成家庭设备台账（data/home-profile.yaml 与 data/devices-preview.html）。
`);
}

main().catch((err) => {
  console.error(`\n[ERROR] ${err instanceof Error ? err.message : String(err)}`);
  process.exitCode = 1;
});
