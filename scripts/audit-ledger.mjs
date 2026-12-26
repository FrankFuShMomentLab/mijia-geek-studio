#!/usr/bin/env node
/**
 * 审计本地私密总账 `data/00_自动化总账.md`：
 * 1. 第 2 节（极客版规则总账）与第 3 节（语音/手动控制总表）的规则 ID 与启停状态一致性
 * 2. 第 3 节 App 手动控制名与第 2 节极客版规则名一致性（EXACT / HYPHEN_ONLY / DIFF）
 * 3. 提取第 6 节「待确认事项」中的全部 OPEN 与 DEFERRED 条目，生成放在回复开头的友好提醒块
 *
 * 用法：
 *   node scripts/audit-ledger.mjs
 *   node scripts/audit-ledger.mjs --path data/00_自动化总账.md
 *   node scripts/audit-ledger.mjs --json
 *   node scripts/audit-ledger.mjs --strict
 *   node scripts/audit-ledger.mjs --reminder-only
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
  if (status.includes("禁用")) return "禁用";
  if (status.includes("启用")) return "启用";
  return status.trim();
}

function parseSection2Rules(section2Text) {
  const rules = new Map();
  for (const line of section2Text.split(/\r?\n/)) {
    const cells = parseTableCells(line);
    if (!cells || cells.length < 4) continue;
    const idMatch = cells[0].match(/^`?(\d{6,})`?$/);
    if (!idMatch) continue;
    rules.set(idMatch[1], {
      id: idMatch[1],
      name: stripBackticks(cells[1]),
      area: cells[2],
      statusRaw: cells[3],
      status: normalizeStatus(cells[3]),
    });
  }
  return rules;
}

function parseSection3Mappings(section3Text) {
  const mappings = [];
  const formatWarnings = [];
  for (const line of section3Text.split(/\r?\n/)) {
    const cells = parseTableCells(line);
    if (!cells || cells.length < 6) continue;
    if (cells[0] === "区域" || cells[0].includes("生效设备")) continue;

    const eventId = stripBackticks(cells[4]);
    const ruleCell = cells[5];
    const ruleMatch = ruleCell.match(/`?(\d{6,})`?\s*\(`?([^)`]+)`?\)/);
    if (!ruleMatch) continue;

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
      manualName: stripBackticks(cells[3]),
      eventId,
      ruleId,
      ruleNameInS3,
      gatewayStatusRaw: cells.length >= 8 ? cells[6] : "",
      gatewayStatus: cells.length >= 8 ? normalizeStatus(cells[6]) : "",
      appStatus: cells.length >= 8 ? cells[7] : cells[6] || "",
    });
  }
  return { mappings, formatWarnings };
}

function parsePendingItems(sectionText) {
  const open = [];
  const deferred = [];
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
  return { open, deferred };
}

export function auditLedgerMarkdown(markdown) {
  const s2Text = splitSection(markdown, /^##\s+二、/);
  const s3Text = splitSection(markdown, /^##\s+三、/);
  const sPendingText = splitSection(markdown, /^##\s+.*待确认事项/);

  const rules = parseSection2Rules(s2Text);
  const { mappings, formatWarnings } = parseSection3Mappings(s3Text);
  const pending = parsePendingItems(sPendingText);

  const statusMismatches = [];
  const appDriftWarnings = [];
  const nameComparisons = [];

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

    const canonicalRuleName = rule.name;
    const normalizedRuleName = canonicalRuleName.replaceAll("-", "");
    let matchType = "DIFF";
    if (row.manualName === canonicalRuleName) {
      matchType = "EXACT";
    } else if (row.manualName === normalizedRuleName) {
      matchType = "HYPHEN_ONLY";
    }
    nameComparisons.push({
      eventId: row.eventId,
      ruleId: row.ruleId,
      manualName: row.manualName,
      ruleName: canonicalRuleName,
      matchType,
    });
  }

  const nameSummary = {
    exact: nameComparisons.filter((item) => item.matchType === "EXACT").length,
    hyphenOnly: nameComparisons.filter((item) => item.matchType === "HYPHEN_ONLY").length,
    diff: nameComparisons.filter((item) => item.matchType === "DIFF").length,
  };

  return {
    section2RuleCount: rules.size,
    section3MappingCount: mappings.length,
    formatWarnings,
    statusMismatches,
    appDriftWarnings,
    nameSummary,
    nameComparisons,
    pending,
    ok:
      formatWarnings.length === 0 &&
      statusMismatches.length === 0 &&
      appDriftWarnings.length === 0 &&
      nameSummary.hyphenOnly === 0 &&
      nameSummary.diff === 0,
  };
}

export function formatFriendlyReminder(result) {
  const { open, deferred } = result.pending;
  const total = open.length + deferred.length;
  if (total === 0) return "";

  const lines = [
    `> **友好提醒 · 当前还有 ${total} 项未闭环事项（待确认 ${open.length} 项 + 暂缓 ${deferred.length} 项，每轮开头提醒，确认后才销项）**`,
  ];

  for (const item of open) {
    lines.push(`> - \`${item.id}\` [待确认 · ${item.category}] ${item.content}`);
  }
  for (const item of deferred) {
    lines.push(`> - \`${item.id}\` [以后再说] ${item.title}：${item.note}`);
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
    `命名一致性（手动控制名 vs 规则名）：完全一致 ${result.nameSummary.exact} | 仅差「-」${result.nameSummary.hyphenOnly} | 用词不同 ${result.nameSummary.diff}`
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
  const nonExact = result.nameComparisons.filter((item) => item.matchType !== "EXACT");
  if (nonExact.length > 0) {
    lines.push("命名不一致明细：");
    for (const item of nonExact) {
      lines.push(
        `  [${item.matchType}] ${item.eventId}: 手动="${item.manualName}" vs 规则="${item.ruleName}"`
      );
    }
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
    console.log(JSON.stringify({ ...result, reminderMarkdown: formatFriendlyReminder(result) }, null, 2));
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
