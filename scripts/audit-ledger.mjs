#!/usr/bin/env node
/**
 * 本地私密总账 `data/00_自动化总账.md` 审计与确定性输出生成工具（零外部依赖）：
 * 1. 审计第 2 节（极客版规则总账）与第 3 节（语音/手动控制总表）的规则 ID 与启停状态一致性
 * 2. 审计重复规则 ID、重复虚拟事件 ID、重复待确认编号及第 3 节双列结构
 * 3. 提取第 6 节「待确认事项」中的全部 OPEN 与 DEFERRED 条目，生成高可读性的开头友好提醒
 * 4. 确定性生成「启用后手机米家 App 交接清单」（按虚拟事件 / 云端天气桥接 / 纯本地规则自动分流），减少 LLM 自由发挥漏项
 *
 * 用法：
 *   node scripts/audit-ledger.mjs
 *   node scripts/audit-ledger.mjs --path data/00_自动化总账.md
 *   node scripts/audit-ledger.mjs --json
 *   node scripts/audit-ledger.mjs --strict
 *   node scripts/audit-ledger.mjs --reminder-only
 *   node scripts/audit-ledger.mjs --handoff
 *   node scripts/audit-ledger.mjs --handoff --area <区域>
 *   node scripts/audit-ledger.mjs --handoff --ids <id1,id2>
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
      gatewayStatusRaw: cells.length >= 8 ? cells[6] : "",
      gatewayStatus: cells.length >= 8 ? normalizeStatus(cells[6]) : "",
      appStatus: cells.length >= 8 ? cells[7] : cells[6] || "",
    });
  }
  return { mappings, formatWarnings, duplicateEventIds: [...new Set(duplicateEventIds)] };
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

export function auditLedgerMarkdown(markdown) {
  const s2Text = splitSection(markdown, /^##\s+二、/);
  const s3Text = splitSection(markdown, /^##\s+三、/);
  const sPendingText = splitSection(markdown, /^##\s+.*待确认事项/);

  const { rules, duplicateRuleIds } = parseSection2Rules(s2Text);
  const { mappings, formatWarnings, duplicateEventIds } = parseSection3Mappings(s3Text);
  const { open, deferred, duplicatePendingIds } = parsePendingItems(sPendingText);

  const statusMismatches = [];
  const appDriftWarnings = [];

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

  return {
    section2RuleCount: rules.size,
    section3MappingCount: mappings.length,
    rules: ruleList,
    mappings,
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

function isAtomicModuleRule(rule) {
  return rule.name.startsWith("模块-") && rule.weatherEvents.length === 0;
}

function isAppStatusClosed(appStatus) {
  const normalized = (appStatus || "").trim();
  if (!normalized) return false;
  if (/待确认|待办|待核|待配置|未完成|待启用/.test(normalized)) return false;
  return normalized === "已完成" || normalized === "已暂停" || normalized.startsWith("已完成");
}

/**
 * 确定性生成手机米家 App 交接清单（按虚拟事件 / 云端天气桥接 / 纯本地规则自动分流）。
 * - 传 ids 或 area：按范围输出对应语音项、天气桥接项与纯本地规则说明
 * - 不传过滤条件：仅输出第 3 节中所有尚未闭环（非纯「已完成」/「已暂停」）的语音项
 */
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
    `总账审计：第 2 节规则 ${result.section2RuleCount} 条 | 第 3 节映射 ${result.section3MappingCount} 条`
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

function parseArgs(argv) {
  const args = {
    path: DEFAULT_LEDGER_PATH,
    json: false,
    strict: false,
    reminderOnly: false,
    handoff: false,
    area: "",
    ids: [],
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--path" && argv[i + 1]) {
      args.path = path.resolve(argv[++i]);
    } else if (arg === "--json") {
      args.json = true;
    } else if (arg === "--strict") {
      args.strict = true;
    } else if (arg === "--reminder-only") {
      args.reminderOnly = true;
    } else if (arg === "--handoff") {
      args.handoff = true;
    } else if (arg === "--area" && argv[i + 1]) {
      args.area = argv[++i];
    } else if (arg === "--ids" && argv[i + 1]) {
      args.ids = argv[++i].split(",").map((item) => item.trim()).filter(Boolean);
    }
  }
  return args;
}

export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (!fs.existsSync(args.path)) {
    console.error(`[AUDIT_SKIP] 未找到总账文件：${args.path}`);
    return 0;
  }
  const markdown = fs.readFileSync(args.path, "utf8");
  const result = auditLedgerMarkdown(markdown);

  if (args.json) {
    const output = {
      section2RuleCount: result.section2RuleCount,
      section3MappingCount: result.section3MappingCount,
      duplicateRuleIds: result.duplicateRuleIds,
      duplicateEventIds: result.duplicateEventIds,
      duplicatePendingIds: result.duplicatePendingIds,
      formatWarnings: result.formatWarnings,
      statusMismatches: result.statusMismatches,
      appDriftWarnings: result.appDriftWarnings,
      pending: result.pending,
      ok: result.ok,
      reminderMarkdown: formatFriendlyReminder(result),
    };
    if (args.handoff) {
      output.handoffMarkdown = formatHandoffChecklist(result, { area: args.area, ids: args.ids });
    }
    console.log(JSON.stringify(output, null, 2));
  } else if (args.handoff) {
    console.log(formatHandoffChecklist(result, { area: args.area, ids: args.ids }));
  } else if (args.reminderOnly) {
    const reminder = formatFriendlyReminder(result);
    if (reminder) console.log(reminder);
  } else {
    console.log(formatTextReport(result));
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
