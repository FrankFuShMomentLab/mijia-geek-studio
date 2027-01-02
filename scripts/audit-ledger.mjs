#!/usr/bin/env node
/**
 * 本地私密总账 `data/00_自动化总账.md` 审计与确定性输出生成工具（零外部依赖）：
 * 1. 全量解析第 1~6 节（节点、规则、语音/手动映射、变量、变更流水、排障提示、待确认事项）
 * 2. 审计第 2/3 节规则 ID 与启停状态一致性、重复 ID 及双列结构
 * 3. 生成高可读性的开头友好提醒表格（OPEN + DEFERRED）与确定性手机米家 App 交接清单
 * 4. 同步导出离线单文件 HTML 可视化总账 `data/ledger-preview.html`（支持 `--watch` 热重生成）
 *
 * 用法：
 *   node scripts/audit-ledger.mjs
 *   node scripts/audit-ledger.mjs --path data/00_自动化总账.md
 *   node scripts/audit-ledger.mjs --json
 *   node scripts/audit-ledger.mjs --strict
 *   node scripts/audit-ledger.mjs --reminder-only
 *   node scripts/audit-ledger.mjs --footer-only
 *   node scripts/audit-ledger.mjs --turn-chrome
 *   node scripts/audit-ledger.mjs --handoff --area <区域>
 *   node scripts/audit-ledger.mjs --handoff --ids <id1,id2>
 *   node scripts/audit-ledger.mjs --export-html [--html-out <path>]
 *   node scripts/audit-ledger.mjs --no-html
 *   node scripts/audit-ledger.mjs --watch
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderLedgerHtml } from "./render-ledger-html.mjs";

const DEFAULT_LEDGER_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "data",
  "00_自动化总账.md"
);

const WEATHER_EVENT_RE = /[A-Za-z0-9]+_Weather_[A-Za-z0-9_]+/g;

function splitSection(markdown, headingRegex) {
  const lines = markdown.split(/\r?\n/);
  const startIdx = lines.findIndex((line) => headingRegex.test(line));
  if (startIdx === -1) return "";
  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }
  return lines.slice(startIdx + 1, endIdx).join("\n");
}

function parseTableCells(line) {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) return null;
  const cells = trimmed
    .slice(1, -1)
    .split("|")
    .map((cell) => cell.trim());
  if (cells.every((cell) => /^:?-+:?$/.test(cell))) return null;
  return cells;
}

function stripBackticks(value) {
  const match = value.match(/^`([^`]+)`$/);
  return match ? match[1].trim() : value.replace(/`/g, "").trim();
}

function normalizeStatus(status) {
  if (!status) return "";
  if (status.includes("已移除") || status.includes("已删除")) return "已移除";
  if (status.includes("禁用")) return "禁用";
  if (status.includes("启用")) return "启用";
  return status.trim();
}

function extractMatches(text, regex) {
  if (!text) return [];
  return [...new Set(text.match(regex) || [])];
}

function parseSection1Nodes(section1Text) {
  const nodes = [];
  for (const line of section1Text.split(/\r?\n/)) {
    const cells = parseTableCells(line);
    if (!cells || cells.length < 5) continue;
    if (cells[0] === "区域") continue;
    nodes.push({
      area: cells[0],
      name: stripBackticks(cells[1]),
      did: stripBackticks(cells[2]),
      model: stripBackticks(cells[3]),
      role: cells[4],
    });
  }
  return nodes;
}

function parseSection2Rules(section2Text) {
  const rules = new Map();
  const duplicateRuleIds = [];
  for (const line of section2Text.split(/\r?\n/)) {
    const cells = parseTableCells(line);
    if (!cells || cells.length < 4) continue;
    const idMatch = cells[0].match(/^`?(\d{6,})`?$/);
    if (!idMatch) continue;
    const id = idMatch[1];
    if (rules.has(id)) {
      duplicateRuleIds.push(id);
    }
    const trigger = cells[4] || "";
    const appNote = cells[6] || "";
    const weatherEvents = extractMatches(`${trigger} ${appNote}`, WEATHER_EVENT_RE);
    rules.set(id, {
      id,
      name: stripBackticks(cells[1]),
      area: cells[2],
      statusRaw: cells[3],
      status: normalizeStatus(cells[3]),
      trigger,
      target: cells[5] || "",
      appNote,
      snapshot: cells[7] ? stripBackticks(cells[7]) : "",
      weatherEvents,
    });
  }
  return { rules, duplicateRuleIds: [...new Set(duplicateRuleIds)] };
}

function parseSection3Mappings(section3Text) {
  const mappings = [];
  const formatWarnings = [];
  const seenEventIds = new Set();
  const duplicateEventIds = [];

  for (const line of section3Text.split(/\r?\n/)) {
    const cells = parseTableCells(line);
    if (!cells || cells.length < 6) continue;
    if (cells[0] === "区域" || cells[0].includes("生效设备")) continue;

    const eventId = stripBackticks(cells[4]);
    const ruleCell = cells[5];
    const ruleMatch = ruleCell.match(/`?(\d{6,})`?\s*\(`?([^)`]+)`?\)/);
    if (!ruleMatch) continue;

    if (eventId) {
      if (seenEventIds.has(eventId)) duplicateEventIds.push(eventId);
      seenEventIds.add(eventId);
    }

    const ruleId = ruleMatch[1];
    const ruleNameInS3 = ruleMatch[2].trim();
    if (cells.length < 8) {
      formatWarnings.push({
        eventId,
        ruleId,
        message: "第 3 节缺少独立的「网关规则状态 / App 配套状态」双列",
      });
    }

    mappings.push({
      area: cells[0],
      screen: cells[1],
      phrases: cells[2],
      manualName: stripBackticks(cells[3]),
      eventId,
      ruleId,
      ruleNameInS3,
      gatewayStatusRaw: cells.length >= 8 ? cells[6] : "",
      gatewayStatus: cells.length >= 8 ? normalizeStatus(cells[6]) : "",
      appStatus: cells.length >= 8 ? cells[7] : cells[6] || "",
    });
  }
  return { mappings, formatWarnings, duplicateEventIds: [...new Set(duplicateEventIds)] };
}

function parseSection3Variables(section3Text) {
  const variables = [];
  let inVars = false;
  for (const line of section3Text.split(/\r?\n/)) {
    if (/全局状态变量/.test(line)) {
      inVars = true;
      continue;
    }
    if (!inVars) continue;
    const m = line.match(/^>\s*-\s*`([^`]+)`（([^）]*)）[，,、\s]*(.*)$/);
    if (!m) {
      if (line.trim() && !line.trim().startsWith(">")) break;
      continue;
    }
    const name = m[1].trim();
    const meta = m[2].trim();
    const rest = m[3].replace(/[；;。\s]+$/, "").trim();
    const parts = meta.split(/[、,，]/).map((p) => stripBackticks(p.trim())).filter(Boolean);
    const scope = parts[0] || "global";
    const type = parts[1] || "number";
    const initPart = parts.find((p) => p.includes("初值")) || "";
    const initial = initPart.replace(/初值\s*/, "").trim();
    const labelPart = parts.find((p) => p.includes("「")) || "";
    const desc = [labelPart, rest].filter(Boolean).join(" — ");
    variables.push({ name, scope, type, initial, desc });
  }
  return variables;
}

function parseSection4Changelog(section4Text) {
  const entries = [];
  for (const line of section4Text.split(/\r?\n/)) {
    const cells = parseTableCells(line);
    if (!cells || cells.length < 3) continue;
    if (cells[0] === "日期") continue;
    entries.push({
      date: cells[0],
      target: cells[1],
      summary: cells[2],
      snapshot: cells[3] || "—",
    });
  }
  return entries.reverse();
}

function parseSection5Troubleshooting(section5Text) {
  const tips = [];
  let current = null;
  for (const line of section5Text.split(/\r?\n/)) {
    const topMatch = line.match(/^-\s+(.+)$/);
    if (topMatch) {
      current = { title: topMatch[1].replace(/[：:]\s*$/, "").trim(), items: [] };
      tips.push(current);
      continue;
    }
    const subMatch = line.match(/^\s{2,}-\s+(.+)$/);
    if (subMatch && current) {
      current.items.push(subMatch[1].trim());
    }
  }
  return tips;
}

function parsePendingItems(sectionText) {
  const open = [];
  const deferred = [];
  const seenIds = new Set();
  const duplicatePendingIds = [];
  let bucket = null;

  for (const line of sectionText.split(/\r?\n/)) {
    if (/^###\s+.*OPEN/i.test(line)) {
      bucket = "OPEN";
      continue;
    }
    if (/^###\s+.*DEFERRED/i.test(line)) {
      bucket = "DEFERRED";
      continue;
    }
    if (/^###\s+/.test(line)) {
      bucket = null;
      continue;
    }
    if (!bucket) continue;

    const cells = parseTableCells(line);
    if (!cells || cells.length < 3) continue;
    const id = stripBackticks(cells[0]);
    if (id === "编号" || !/^[A-Z]+-\d+$/i.test(id)) continue;

    if (seenIds.has(id)) duplicatePendingIds.push(id);
    seenIds.add(id);

    if (bucket === "OPEN") {
      open.push({
        id,
        category: cells[1],
        content: cells[2],
        ref: cells[3] || "",
      });
    } else {
      deferred.push({
        id,
        title: cells[1],
        note: cells[2],
      });
    }
  }
  return { open, deferred, duplicatePendingIds: [...new Set(duplicatePendingIds)] };
}

function aggregateAreas(nodes, rules, mappings) {
  const map = new Map();
  const touch = (area) => {
    const key = area || "未分区";
    if (!map.has(key)) map.set(key, { name: key, ruleCount: 0, voiceCount: 0, nodeCount: 0 });
    return map.get(key);
  };
  for (const r of rules) touch(r.area).ruleCount++;
  for (const m of mappings) touch(m.area).voiceCount++;
  for (const n of nodes) touch(n.area).nodeCount++;
  return [...map.values()];
}

export function auditLedgerMarkdown(markdown) {
  const s1Text = splitSection(markdown, /^##\s+一、/);
  const s2Text = splitSection(markdown, /^##\s+二、/);
  const s3Text = splitSection(markdown, /^##\s+三、/);
  const s4Text = splitSection(markdown, /^##\s+四、/);
  const s5Text = splitSection(markdown, /^##\s+五、/);
  const sPendingText = splitSection(markdown, /^##\s+.*待确认事项/);

  const nodes = parseSection1Nodes(s1Text);
  const { rules, duplicateRuleIds } = parseSection2Rules(s2Text);
  const { mappings, formatWarnings, duplicateEventIds } = parseSection3Mappings(s3Text);
  const variables = parseSection3Variables(s3Text);
  const changelog = parseSection4Changelog(s4Text);
  const troubleshooting = parseSection5Troubleshooting(s5Text);
  const { open, deferred, duplicatePendingIds } = parsePendingItems(sPendingText);

  const statusMismatches = [];
  const appDriftWarnings = [];
  if (!s2Text.trim()) {
    formatWarnings.push({
      eventId: "-",
      ruleId: "-",
      message: "未找到「## 二、」极客版自动化规则总账章节（请参照 examples/automation-ledger.example.md 标准结构）",
    });
  } else if (rules.size === 0) {
    formatWarnings.push({
      eventId: "-",
      ruleId: "-",
      message: "「## 二、」极客版自动化规则总账章节未解析出任何有效规则行（请核对表头与 6 位以上规则 ID 列格式）",
    });
  }

  for (const row of mappings) {
    const rule = rules.get(row.ruleId);
    if (!rule) {
      statusMismatches.push({
        eventId: row.eventId,
        ruleId: row.ruleId,
        reason: "MISSING_IN_SECTION2",
        section2Status: null,
        section3Status: row.gatewayStatus || null,
      });
      continue;
    }

    if (!row.gatewayStatus || rule.status !== row.gatewayStatus) {
      statusMismatches.push({
        eventId: row.eventId,
        ruleId: row.ruleId,
        reason: "STATUS_MISMATCH",
        section2Status: rule.status,
        section3Status: row.gatewayStatus || null,
      });
    }

    if (rule.status === "启用" && row.appStatus.includes("待启用")) {
      appDriftWarnings.push({
        eventId: row.eventId,
        ruleId: row.ruleId,
        appStatus: row.appStatus,
        reason: "网关已启用，但 App 配套状态仍写「待启用」",
      });
    }
  }

  const ruleList = [...rules.values()];
  const weatherRules = ruleList.filter((rule) => rule.weatherEvents.length > 0);
  const areas = aggregateAreas(nodes, ruleList, mappings);

  return {
    section2RuleCount: rules.size,
    section3MappingCount: mappings.length,
    areas,
    nodes,
    rules: ruleList,
    mappings,
    variables,
    changelog,
    troubleshooting,
    weatherRules,
    duplicateRuleIds,
    duplicateEventIds,
    duplicatePendingIds,
    formatWarnings,
    statusMismatches,
    appDriftWarnings,
    pending: { open, deferred },
    ok:
      formatWarnings.length === 0 &&
      statusMismatches.length === 0 &&
      appDriftWarnings.length === 0 &&
      duplicateRuleIds.length === 0 &&
      duplicateEventIds.length === 0 &&
      duplicatePendingIds.length === 0,
  };
}

export function formatFriendlyReminder(result) {
  const { open, deferred } = result.pending;
  const total = open.length + deferred.length;
  if (total === 0) return "";

  const lines = [];
  lines.push(`#### 友好提醒 · ${total} 项未闭环`);
  lines.push("");

  if (open.length > 0) {
    lines.push(`**待确认（${open.length}）**`);
    lines.push("");
    lines.push("| 编号 | 类别 | 要确认什么 |");
    lines.push("| :--- | :--- | :--- |");
    for (const item of open) {
      lines.push(`| \`${item.id}\` | ${item.category} | ${item.content} |`);
    }
  }

  if (deferred.length > 0) {
    if (open.length > 0) lines.push("");
    lines.push(`**以后再说（${deferred.length}）**`);
    lines.push("");
    lines.push("| 编号 | 事项 | 说明 |");
    lines.push("| :--- | :--- | :--- |");
    for (const item of deferred) {
      lines.push(`| \`${item.id}\` | ${item.title} | ${item.note} |`);
    }
  }

  lines.push("");
  lines.push("<sub>每轮开头轻提醒；回复编号即可逐项销项。</sub>");
  lines.push("");
  lines.push("---");

  return lines.join("\n");
}

function toClickableFileHref(absPath) {
  const normalized = path.resolve(absPath).replace(/\\/g, "/").replace(/ /g, "%20");
  return normalized.startsWith("/") ? `file://${normalized}` : `file:///${normalized}`;
}

function detectGatewayUrl(result, explicitUrl) {
  const raw = (explicitUrl || process.env.GATEWAY_URL || "").trim();
  if (raw) return raw.replace(/\/+$/, "");
  const nodes = result?.nodes || [];
  const primary =
    nodes.find((n) => /主中枢网关|主网关/.test(n.role || "")) ||
    nodes.find((n) => /gateway/i.test(n.model || ""));
  const ipMatch = (primary?.role || "").match(/\b(\d{1,3}(?:\.\d{1,3}){3})\b/);
  return ipMatch ? `http://${ipMatch[1]}` : "";
}

export function formatQuickLinksFooter(result, options = {}) {
  const ledgerPath = path.resolve(options.ledgerPath || DEFAULT_LEDGER_PATH);
  const ledgerDir = path.dirname(ledgerPath);
  const ledgerHtmlPath = path.resolve(options.htmlOutPath || defaultHtmlOutFor(ledgerPath));
  const devicesHtmlPath = path.resolve(
    options.devicesHtmlPath || path.join(ledgerDir, "devices-preview.html")
  );
  const includeDevices =
    typeof options.includeDevices === "boolean"
      ? options.includeDevices
      : fs.existsSync(devicesHtmlPath);
  const gatewayUrl = detectGatewayUrl(result, options.gatewayUrl);

  const items = [];
  items.push(`[可视化总账](${toClickableFileHref(ledgerHtmlPath)})`);
  if (includeDevices) {
    items.push(`[全屋设备表](${toClickableFileHref(devicesHtmlPath)})`);
  }
  items.push(`[总账源码 MD](${toClickableFileHref(ledgerPath)})`);
  if (gatewayUrl) {
    items.push(`[极客版画布](${gatewayUrl})`);
  }

  return `---\n<sub>📌 **快捷入口**：${items.join(" · ")}</sub>`;
}

function isAtomicModuleRule(rule) {
  return rule.name.startsWith("模块-") && rule.weatherEvents.length === 0;
}

function isAppStatusClosed(appStatus) {
  const normalized = (appStatus || "").trim();
  if (!normalized) return false;
  if (/待确认|待办|待核|待配置|未完成|待启用/.test(normalized)) return false;
  return normalized === "已完成" || normalized === "已暂停" || normalized.startsWith("已完成");
}

export function formatHandoffChecklist(result, options = {}) {
  const areaFilter = options.area ? options.area.trim() : "";
  const idSet = new Set((options.ids || []).map((id) => id.trim()).filter(Boolean));
  const hasExplicitFilter = Boolean(areaFilter) || idSet.size > 0;

  const matchingMappings = result.mappings.filter((row) => {
    if (idSet.size > 0) return idSet.has(row.ruleId);
    if (areaFilter) return row.area.includes(areaFilter);
    return !isAppStatusClosed(row.appStatus);
  });

  const matchingRules = hasExplicitFilter
    ? result.rules.filter((rule) => {
        if (idSet.size > 0) return idSet.has(rule.id);
        return rule.area.includes(areaFilter);
      })
    : [];

  const mappedRuleIds = new Set(matchingMappings.map((row) => row.ruleId));
  const weatherRules = hasExplicitFilter
    ? matchingRules.filter((rule) => rule.weatherEvents.length > 0 && rule.status !== "已移除")
    : [];
  const localRules = hasExplicitFilter
    ? matchingRules.filter(
        (rule) =>
          !mappedRuleIds.has(rule.id) &&
          rule.weatherEvents.length === 0 &&
          !isAtomicModuleRule(rule) &&
          rule.status !== "已移除"
      )
    : [];

  if (matchingMappings.length === 0 && weatherRules.length === 0 && localRules.length === 0) {
    return "当前筛选范围内没有需要手机米家 App 交接的待办项。";
  }

  const lines = [];
  const scopeLabel =
    idSet.size > 0
      ? `规则 ${[...idSet].join(", ")}`
      : areaFilter
        ? `区域「${areaFilter}」`
        : "全部未闭环语音项";
  lines.push(`### 手机米家 App 交接清单（${scopeLabel}）`);

  if (matchingMappings.length > 0) {
    lines.push("");
    lines.push("#### 1. 手动控制（路径：米家 App → 智能/自动化 → `+` → 手动控制 → 主中枢网关发送虚拟事件 `4.e1`）");
    lines.push("");
    lines.push("| 区域 | 手动控制名称 | 虚拟事件 ID（精确照填） | 网关规则状态 | App 配套状态 |");
    lines.push("| :--- | :--- | :--- | :--- | :--- |");
    for (const row of matchingMappings) {
      lines.push(
        `| ${row.area} | \`${row.manualName}\` | \`${row.eventId}\` | ${row.gatewayStatusRaw || row.gatewayStatus} | ${row.appStatus} |`
      );
    }

    lines.push("");
    lines.push("#### 2. 中控屏训练计划（路径：米家 App → 目标中控屏 → `语音设置` → `训练计划` → 新建/编辑）");
    lines.push("");
    lines.push("| 目标中控屏（仅勾单屏） | 小爱训练全部说法（逐条 `+ 添加一种说法`） | 绑定的手动控制名 | 响应 / 静默 / 声纹 |");
    lines.push("| :--- | :--- | :--- | :--- |");
    for (const row of matchingMappings) {
      lines.push(
        `| ${row.screen} | ${row.phrases} | \`${row.manualName}\` | 全部执行 / 静默按需 / **不绑声纹** |`
      );
    }

    const screenGroups = new Map();
    for (const row of matchingMappings) {
      if (!screenGroups.has(row.screen)) screenGroups.set(row.screen, 0);
      screenGroups.set(row.screen, screenGroups.get(row.screen) + 1);
    }
    const isolationSummary = [...screenGroups.entries()]
      .map(([screen, count]) => `${screen} 只勾对应 ${count} 项`)
      .join("；");

    lines.push("");
    lines.push("#### 3. 单屏隔离与收尾核对项");
    lines.push(`- [ ] \`生效设备\` 选 **\`自定义设备 >\`**：${isolationSummary}（防全屋同口令串台）。`);
    lines.push("- [ ] **不开启 / 不绑定声纹**（避免家人触发时提示“没有绑定声纹”）。");
    lines.push("- [ ] 静默执行按需开启（开则不播报“好的”）。");
    lines.push("- [ ] 手动控制与训练计划分别确认并实测后，再逐项销项为 `已完成`。");
  }

  if (weatherRules.length > 0) {
    lines.push("");
    lines.push("#### 云端天气桥接（路径：米家 App → 自动化 → 天气变化 → 主中枢网关发送虚拟事件 `4.e1`）");
    lines.push("");
    lines.push("| 规则 ID & 名称 | 虚拟事件 ID | 总账 App 说明 |");
    lines.push("| :--- | :--- | :--- |");
    for (const rule of weatherRules) {
      const events = rule.weatherEvents.map((ev) => `\`${ev}\``).join(" / ");
      lines.push(`| \`${rule.id}\` \`${rule.name}\` | ${events} | ${rule.appNote || "请配置对应天气自动化"} |`);
    }
  }

  if (localRules.length > 0) {
    lines.push("");
    lines.push("#### 纯本地规则说明");
    lines.push("以下规则**无需建手动控制/训练计划，仅需确认 App 按键模式前提 + 实体实测**：");
    for (const rule of localRules) {
      lines.push(`- \`${rule.id}\` \`${rule.name}\`（${rule.statusRaw}）`);
    }
  }

  return lines.join("\n");
}

function formatTextReport(result) {
  const lines = [];
  lines.push(
    `总账审计：第 2 节规则 ${result.section2RuleCount} 条 | 第 3 节映射 ${result.section3MappingCount} 条 | 节点 ${result.nodes.length} | 变量 ${result.variables.length}`
  );
  lines.push(
    `双表状态不一致：${result.statusMismatches.length} 条 | App「待启用」漂移：${result.appDriftWarnings.length} 条 | 表结构告警：${result.formatWarnings.length} 条`
  );
  lines.push(
    `重复检测：规则 ID ${result.duplicateRuleIds.length} | 虚拟事件 ID ${result.duplicateEventIds.length} | 待确认编号 ${result.duplicatePendingIds.length}`
  );

  for (const w of result.formatWarnings) {
    lines.push(`  [格式告警] ${w.eventId} (${w.ruleId}): ${w.message}`);
  }
  for (const m of result.statusMismatches) {
    lines.push(
      `  [状态不一致] ${m.eventId} (${m.ruleId}): ${m.reason} (S2=${m.section2Status}, S3=${m.section3Status})`
    );
  }
  for (const d of result.appDriftWarnings) {
    lines.push(`  [App漂移] ${d.eventId} (${d.ruleId}): ${d.reason}`);
  }
  if (result.duplicateRuleIds.length > 0) {
    lines.push(`  [重复规则ID] ${result.duplicateRuleIds.join(", ")}`);
  }
  if (result.duplicateEventIds.length > 0) {
    lines.push(`  [重复虚拟事件ID] ${result.duplicateEventIds.join(", ")}`);
  }
  if (result.duplicatePendingIds.length > 0) {
    lines.push(`  [重复待确认编号] ${result.duplicatePendingIds.join(", ")}`);
  }

  const reminder = formatFriendlyReminder(result);
  if (reminder) {
    lines.push("");
    lines.push(reminder);
  }
  return lines.join("\n");
}

function defaultHtmlOutFor(ledgerPath) {
  return path.join(path.dirname(ledgerPath), "ledger-preview.html");
}

function writeHtmlPreview(result, ledgerPath, htmlOutPath) {
  const outPath = htmlOutPath || defaultHtmlOutFor(ledgerPath);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  const relativeSource = path.relative(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."), ledgerPath).replace(/\\/g, "/");
  const html = renderLedgerHtml(result, {
    title: "家庭自动化总账",
    sourceFile: relativeSource && !relativeSource.startsWith("..") ? relativeSource : path.basename(ledgerPath),
    reminderMarkdown: formatFriendlyReminder(result),
  });
  fs.writeFileSync(outPath, html, "utf8");
  return outPath;
}

function parseArgs(argv) {
  const args = {
    path: DEFAULT_LEDGER_PATH,
    json: false,
    strict: false,
    reminderOnly: false,
    footerOnly: false,
    turnChrome: false,
    handoff: false,
    exportHtml: false,
    noHtml: false,
    htmlOut: "",
    watch: false,
    area: "",
    ids: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--path" && argv[i + 1]) {
      args.path = path.resolve(argv[++i]);
    } else if (arg === "--html-out" && argv[i + 1]) {
      args.htmlOut = path.resolve(argv[++i]);
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "--strict") {
      args.strict = true;
    } else if (arg === "--reminder-only") {
      args.reminderOnly = true;
    } else if (arg === "--footer-only") {
      args.footerOnly = true;
    } else if (arg === "--turn-chrome") {
      args.turnChrome = true;
    } else if (arg === "--handoff") {
      args.handoff = true;
    } else if (arg === "--export-html") {
      args.exportHtml = true;
    } else if (arg === "--no-html") {
      args.noHtml = true;
    } else if (arg === "--watch") {
      args.watch = true;
    } else if (arg === "--area" && argv[i + 1]) {
      args.area = argv[++i];
    } else if (arg === "--ids" && argv[i + 1]) {
      args.ids = argv[++i].split(",").map((item) => item.trim()).filter(Boolean);
    }
  }
  return args;
}

function runWatch(args) {
  const ledgerDir = path.dirname(args.path);
  const ledgerName = path.basename(args.path);
  const syncOnce = (reason) => {
    try {
      const markdown = fs.readFileSync(args.path, "utf8");
      const result = auditLedgerMarkdown(markdown);
      const outPath = writeHtmlPreview(result, args.path, args.htmlOut);
      const ts = new Date().toLocaleTimeString("zh-CN", { hour12: false });
      console.log(
        `[${ts}] (${reason}) 已同步 → ${outPath}（规则 ${result.section2RuleCount} / 语音 ${result.section3MappingCount} / 告警 ${result.ok ? 0 : "有"}）`
      );
    } catch (err) {
      console.error(`[WATCH_ERR] ${err instanceof Error ? err.message : String(err)}`);
    }
  };

  syncOnce("启动");
  console.log(`正在监听 ${args.path}（按 Ctrl+C 退出）...`);
  let timer = null;
  fs.watch(ledgerDir, (eventType, filename) => {
    if (filename && filename.toString() !== ledgerName) return;
    clearTimeout(timer);
    timer = setTimeout(() => syncOnce(eventType || "变更"), 300);
  });
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!fs.existsSync(args.path)) {
    console.error(`[AUDIT_SKIP] 未找到总账文件：${args.path}`);
    return 0;
  }

  if (args.watch) {
    runWatch(args);
    return 0;
  }

  const markdown = fs.readFileSync(args.path, "utf8");
  const result = auditLedgerMarkdown(markdown);

  const isReadOnlyFlag =
    args.reminderOnly || args.footerOnly || args.turnChrome || args.handoff || args.json;
  const shouldWriteHtml = !args.noHtml && (args.exportHtml || !isReadOnlyFlag);
  let htmlPath = "";
  if (shouldWriteHtml) {
    htmlPath = writeHtmlPreview(result, args.path, args.htmlOut);
  }

  const footerMarkdown = formatQuickLinksFooter(result, {
    ledgerPath: args.path,
    htmlOutPath: args.htmlOut || undefined,
  });

  if (args.json) {
    const output = {
      section2RuleCount: result.section2RuleCount,
      section3MappingCount: result.section3MappingCount,
      nodesCount: result.nodes.length,
      variablesCount: result.variables.length,
      areas: result.areas,
      duplicateRuleIds: result.duplicateRuleIds,
      duplicateEventIds: result.duplicateEventIds,
      duplicatePendingIds: result.duplicatePendingIds,
      formatWarnings: result.formatWarnings,
      statusMismatches: result.statusMismatches,
      appDriftWarnings: result.appDriftWarnings,
      pending: result.pending,
      ok: result.ok,
      htmlPath: htmlPath || null,
      reminderMarkdown: formatFriendlyReminder(result),
      footerMarkdown,
    };
    if (args.handoff) {
      output.handoffMarkdown = formatHandoffChecklist(result, { area: args.area, ids: args.ids });
    }
    console.log(JSON.stringify(output, null, 2));
  } else if (args.handoff) {
    console.log(formatHandoffChecklist(result, { area: args.area, ids: args.ids }));
  } else if (args.footerOnly) {
    console.log(footerMarkdown);
  } else if (args.turnChrome) {
    const reminder = formatFriendlyReminder(result);
    if (reminder) {
      console.log(reminder);
      console.log("");
    }
    console.log(footerMarkdown);
  } else if (args.reminderOnly) {
    const reminder = formatFriendlyReminder(result);
    if (reminder) console.log(reminder);
  } else {
    console.log(formatTextReport(result));
    if (htmlPath) {
      console.log(`可视化总账已同步：${htmlPath}`);
    }
    console.log("");
    console.log(footerMarkdown);
  }

  if (args.strict && !result.ok) {
    return 1;
  }
  return 0;
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isEntrypoint) {
  process.exitCode = main();
}
