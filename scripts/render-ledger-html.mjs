/**
 * 家庭自动化总账离线单文件 HTML 渲染器（零外部依赖）
 *
 * 视觉语言对齐 Stitch 项目 7843834577505286568：
 *   - 默认亮色：Studio Minimalist (#f9f9f9 / #ffffff / #000000 / #5e5e5e / #e2e2e2)
 *   - 内置暗色：Monolith Aesthetic (#131313 / #1b1b1b / #e2e2e2 / #353535 / #444748)
 *   - 零阴影、4px 圆角、高对比黑白排版 + 6px 低饱和语义状态圆点
 */

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function serializePayload(data) {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * 渲染离线单文件 HTML 总账页面
 * @param {object} result auditLedgerMarkdown() 的返回结果
 * @param {object} [meta] 元信息 { title, sourceFile, generatedAt, reminderMarkdown }
 */
export function renderLedgerHtml(result, meta = {}) {
  const title = meta.title || "家庭自动化总账";
  const sourceFile = meta.sourceFile || "data/00_自动化总账.md";
  const generatedAt =
    meta.generatedAt ||
    new Date().toLocaleString("zh-CN", { hour12: false }).replace(/\//g, "-");

  const payload = {
    meta: { title, sourceFile, generatedAt },
    ok: Boolean(result.ok),
    summary: {
      totalRules: result.section2RuleCount ?? (result.rules || []).length,
      enabledRules: (result.rules || []).filter((r) => r.status === "启用").length,
      disabledRules: (result.rules || []).filter((r) => r.status === "禁用").length,
      removedRules: (result.rules || []).filter((r) => r.status === "已移除").length,
      voiceMappings: result.section3MappingCount ?? (result.mappings || []).length,
      openPending: (result.pending?.open || []).length,
      deferredPending: (result.pending?.deferred || []).length,
      nodes: (result.nodes || []).length,
      variables: (result.variables || []).length,
      statusMismatches: (result.statusMismatches || []).length,
      appDriftWarnings: (result.appDriftWarnings || []).length,
      formatWarnings: (result.formatWarnings || []).length,
      duplicates:
        (result.duplicateRuleIds || []).length +
        (result.duplicateEventIds || []).length +
        (result.duplicatePendingIds || []).length,
    },
    areas: result.areas || [],
    nodes: result.nodes || [],
    rules: result.rules || [],
    mappings: result.mappings || [],
    variables: result.variables || [],
    changelog: result.changelog || [],
    troubleshooting: result.troubleshooting || [],
    pending: {
      open: result.pending?.open || [],
      deferred: result.pending?.deferred || [],
    },
    reminderMarkdown: meta.reminderMarkdown || "",
  };

  const safeTitle = escapeHtml(title);
  const safeJson = serializePayload(payload);

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${safeTitle} · Mijia Geek Studio</title>
<style>
  :root,
  html[data-theme="light"] {
    --bg: #f9f9f9;
    --surface: #ffffff;
    --surface-low: #f3f3f4;
    --surface-hover: #eeeeee;
    --ink: #000000;
    --ink-2: #1a1c1c;
    --ink-muted: #5e5e5e;
    --ink-subtle: #7e7576;
    --border: #e2e2e2;
    --border-strong: #cfc4c5;
    --btn-active-bg: #000000;
    --btn-active-ink: #ffffff;
    --dot-ok: #16a34a;
    --dot-warn: #d97706;
    --dot-muted: #8e9192;
    --dot-err: #ba1a1a;
    --chip-bg: #f3f3f4;
    --chip-border: #e2e2e2;
    --code-bg: #f3f3f4;
    --radius: 4px;
    --font-sans: "Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    --font-mono: "JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace;
  }

  html[data-theme="dark"] {
    --bg: #131313;
    --surface: #1b1b1b;
    --surface-low: #1f1f1f;
    --surface-hover: #2a2a2a;
    --ink: #ffffff;
    --ink-2: #e2e2e2;
    --ink-muted: #c4c7c8;
    --ink-subtle: #8e9192;
    --border: #2a2a2a;
    --border-strong: #444748;
    --btn-active-bg: #ffffff;
    --btn-active-ink: #131313;
    --dot-ok: #4ade80;
    --dot-warn: #fbbf24;
    --dot-muted: #8e9192;
    --dot-err: #ffb4ab;
    --chip-bg: #262626;
    --chip-border: #353535;
    --code-bg: #262626;
  }

  *, *::before, *::after { box-sizing: border-box; }

  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--ink-2);
    font-family: var(--font-sans);
    font-size: 14px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
    overflow-x: hidden;
  }

  .shell {
    max-width: 1680px;
    margin: 0 auto;
    padding: 0 32px 64px;
  }

  /* Top Header */
  .topbar {
    position: sticky;
    top: 0;
    z-index: 20;
    background: var(--bg);
    border-bottom: 1px solid var(--border);
    padding: 18px 0 16px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
  }

  .brand {
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }

  .brand-row {
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
  }

  .brand h1 {
    margin: 0;
    font-size: 20px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--ink);
  }

  .audit-pill {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 9px;
    border: 1px solid var(--border-strong);
    border-radius: 999px;
    background: var(--surface);
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.02em;
    color: var(--ink-2);
  }

  .meta-line {
    font-size: 11px;
    color: var(--ink-muted);
    letter-spacing: 0.02em;
    font-variant-numeric: tabular-nums;
  }

  .controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .search-wrap {
    position: relative;
    display: flex;
    align-items: center;
  }

  .search-input {
    width: 260px;
    height: 32px;
    padding: 0 28px 0 10px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    font-family: var(--font-sans);
    font-size: 13px;
    outline: none;
    transition: border-color 0.15s ease;
  }

  .search-input::placeholder { color: var(--ink-subtle); }
  .search-input:focus { border-color: var(--ink); }

  .search-kbd {
    position: absolute;
    right: 8px;
    font-family: var(--font-mono);
    font-size: 10px;
    color: var(--ink-subtle);
    pointer-events: none;
  }

  .seg-group {
    display: inline-flex;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    overflow: hidden;
    background: var(--surface);
  }

  .seg-btn, .icon-btn {
    height: 32px;
    padding: 0 11px;
    border: 0;
    background: transparent;
    color: var(--ink-muted);
    font-family: var(--font-sans);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    white-space: nowrap;
    transition: opacity 0.15s ease, color 0.15s ease, background 0.15s ease;
  }

  .seg-btn + .seg-btn { border-left: 1px solid var(--border); }
  .seg-btn:hover, .icon-btn:hover { color: var(--ink); background: var(--surface-low); }
  .seg-btn.active { background: var(--btn-active-bg); color: var(--btn-active-ink); }

  .icon-btn {
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink-2);
  }

  /* KPI Strip */
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(5, minmax(0, 1fr));
    gap: 1px;
    background: var(--border);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    margin: 24px 0 20px;
    overflow: hidden;
  }

  .kpi-card {
    background: var(--surface);
    padding: 16px 20px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .kpi-label {
    font-size: 10px;
    font-weight: 500;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    color: var(--ink-muted);
  }

  .kpi-value {
    font-size: 28px;
    font-weight: 600;
    letter-spacing: -0.03em;
    line-height: 1.1;
    color: var(--ink);
    font-variant-numeric: tabular-nums;
  }

  .kpi-sub {
    font-size: 11px;
    color: var(--ink-muted);
    font-variant-numeric: tabular-nums;
  }

  /* Tab Bar */
  .tabs-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid var(--border);
    gap: 16px;
    flex-wrap: wrap;
  }

  .tabs {
    display: flex;
    gap: 4px;
    flex-wrap: wrap;
  }

  .tab-btn {
    padding: 10px 14px;
    border: 0;
    border-bottom: 2px solid transparent;
    background: transparent;
    color: var(--ink-muted);
    font-family: var(--font-sans);
    font-size: 13px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-bottom: -1px;
    transition: color 0.15s ease, border-color 0.15s ease;
  }

  .tab-btn:hover { color: var(--ink); }
  .tab-btn.active { color: var(--ink); border-bottom-color: var(--ink); font-weight: 600; }

  .tab-count {
    font-size: 11px;
    color: var(--ink-muted);
    font-variant-numeric: tabular-nums;
  }

  .tab-btn.active .tab-count { color: var(--ink); }

  /* Area Switcher Bar */
  .area-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 14px 0;
    flex-wrap: wrap;
  }

  .area-bar[hidden] {
    display: none;
  }

  .area-pills {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }

  .pill {
    height: 28px;
    padding: 0 10px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    color: var(--ink-muted);
    font-family: var(--font-sans);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    transition: color 0.15s ease, background 0.15s ease, border-color 0.15s ease;
  }

  .pill:hover { color: var(--ink); border-color: var(--border-strong); background: var(--surface-low); }
  .pill.active { background: var(--btn-active-bg); color: var(--btn-active-ink); border-color: var(--btn-active-bg); }
  .pill-num { font-size: 10px; opacity: 0.72; font-variant-numeric: tabular-nums; }

  .sub-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  /* Group Section */
  .group-block {
    margin-bottom: 24px;
  }

  .group-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 8px 0 10px;
    border-bottom: 1px solid var(--ink);
    margin-bottom: 0;
  }

  .group-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--ink);
    letter-spacing: -0.01em;
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .group-meta {
    font-size: 11px;
    color: var(--ink-muted);
    letter-spacing: 0.04em;
    text-transform: uppercase;
    font-variant-numeric: tabular-nums;
  }

  /* Table View */
  .table-sheet {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow-x: auto;
  }

  .group-block .table-sheet {
    border-top: 0;
    border-top-left-radius: 0;
    border-top-right-radius: 0;
  }

  table {
    width: 100%;
    border-collapse: collapse;
    text-align: left;
  }

  thead th {
    padding: 10px 14px;
    font-size: 11px;
    font-weight: 500;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: var(--ink-muted);
    background: var(--surface-low);
    border-bottom: 1px solid var(--border);
    white-space: nowrap;
  }

  tbody td {
    padding: 11px 14px;
    border-bottom: 1px solid var(--border);
    vertical-align: top;
    font-size: 13px;
    color: var(--ink-2);
  }

  tbody tr:last-child td { border-bottom: 0; }
  tbody tr:hover td { background: var(--surface-low); }

  .cell-name {
    font-weight: 600;
    color: var(--ink);
  }

  .cell-sub {
    display: block;
    margin-top: 3px;
    font-size: 11px;
    color: var(--ink-muted);
    font-family: var(--font-mono);
  }

  .mono, code.inline-code {
    font-family: var(--font-mono);
    font-size: 12px;
    background: var(--code-bg);
    padding: 1px 5px;
    border-radius: 3px;
    color: var(--ink);
    word-break: keep-all;
    overflow-wrap: break-word;
  }

  .copy-btn {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    border: 1px solid var(--chip-border);
    background: var(--chip-bg);
    color: var(--ink);
    font-family: var(--font-mono);
    font-size: 11.5px;
    padding: 2px 7px;
    border-radius: 3px;
    cursor: pointer;
    white-space: nowrap;
    max-width: 100%;
    text-align: left;
    transition: opacity 0.15s ease, border-color 0.15s ease;
  }

  .copy-btn:hover { border-color: var(--ink); opacity: 0.85; }

  .phrase-list {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }

  .phrase-chip {
    display: inline-block;
    padding: 2px 7px;
    border: 1px solid var(--chip-border);
    background: var(--chip-bg);
    border-radius: 3px;
    font-size: 12px;
    color: var(--ink-2);
    white-space: nowrap;
  }

  /* Status Badge + Semantic Micro Dot */
  .badge {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 2px 8px;
    border: 1px solid var(--border);
    border-radius: 999px;
    background: var(--surface);
    font-size: 11.5px;
    font-weight: 500;
    color: var(--ink-2);
    white-space: nowrap;
  }

  .dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    flex: 0 0 6px;
    background: var(--dot-muted);
  }
  .dot.ok { background: var(--dot-ok); }
  .dot.warn { background: var(--dot-warn); }
  .dot.muted { background: var(--dot-muted); }
  .dot.err { background: var(--dot-err); }

  /* Card Grid View */
  .card-grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(340px, 1fr));
    gap: 12px;
    padding-top: 12px;
  }

  .item-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
    transition: border-color 0.15s ease;
  }

  .item-card:hover { border-color: var(--border-strong); }

  .card-head {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
  }

  .card-title {
    font-size: 15px;
    font-weight: 600;
    color: var(--ink);
    letter-spacing: -0.01em;
    line-height: 1.3;
  }

  .card-area {
    font-size: 10px;
    font-weight: 500;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: var(--ink-muted);
    margin-bottom: 3px;
  }

  .card-kv {
    display: grid;
    grid-template-columns: 88px minmax(0, 1fr);
    gap: 6px 10px;
    font-size: 12.5px;
    border-top: 1px solid var(--border);
    padding-top: 10px;
  }

  .card-k {
    color: var(--ink-muted);
    font-size: 11px;
    padding-top: 1px;
  }

  .card-v {
    color: var(--ink-2);
    min-width: 0;
    word-break: break-word;
  }

  .card-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    flex-wrap: wrap;
    border-top: 1px solid var(--border);
    padding-top: 10px;
  }

  /* Pending Banner / Section */
  .section-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    margin: 20px 0 10px;
    flex-wrap: wrap;
  }

  .section-bar:first-child { margin-top: 4px; }

  .section-title {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--ink);
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }

  .section-sub {
    font-size: 12px;
    color: var(--ink-muted);
    font-weight: 400;
  }

  .action-btn {
    height: 30px;
    padding: 0 12px;
    border: 1px solid var(--border-strong);
    border-radius: var(--radius);
    background: var(--surface);
    color: var(--ink);
    font-family: var(--font-sans);
    font-size: 12px;
    font-weight: 500;
    cursor: pointer;
    transition: background 0.15s ease, color 0.15s ease;
  }

  .action-btn:hover { background: var(--btn-active-bg); color: var(--btn-active-ink); border-color: var(--btn-active-bg); }

  /* Troubleshooting cards */
  .tip-card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 16px 18px;
    margin-bottom: 10px;
  }

  .tip-title {
    font-size: 14px;
    font-weight: 600;
    color: var(--ink);
    margin-bottom: 8px;
  }

  .tip-list {
    margin: 0;
    padding-left: 18px;
    font-size: 13px;
    color: var(--ink-2);
  }

  .tip-list li { margin-bottom: 5px; }

  .empty {
    background: var(--surface);
    border: 1px dashed var(--border-strong);
    border-radius: var(--radius);
    padding: 40px 20px;
    text-align: center;
    color: var(--ink-muted);
    font-size: 13px;
  }

  .toast {
    position: fixed;
    bottom: 24px;
    right: 24px;
    background: var(--btn-active-bg);
    color: var(--btn-active-ink);
    padding: 8px 14px;
    border-radius: var(--radius);
    font-size: 12px;
    font-weight: 500;
    opacity: 0;
    transform: translateY(6px);
    pointer-events: none;
    transition: opacity 0.18s ease, transform 0.18s ease;
    z-index: 50;
  }

  .toast.show { opacity: 1; transform: translateY(0); }

  @media (max-width: 1100px) {
    .kpi-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }

  @media (max-width: 720px) {
    .shell { padding: 0 16px 48px; }
    .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .search-input { width: 180px; }
    .card-grid { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
<div class="shell">
  <header class="topbar">
    <div class="brand">
      <div class="brand-row">
        <h1>${safeTitle}</h1>
        <span class="audit-pill" id="auditPill"></span>
      </div>
      <div class="meta-line" id="metaLine"></div>
    </div>
    <div class="controls">
      <div class="search-wrap">
        <input id="searchInput" class="search-input" type="search" placeholder="搜索规则 / 手动控制 / 口令 / ID" autocomplete="off">
        <span class="search-kbd">/</span>
      </div>
      <div class="seg-group" role="group" aria-label="视图切换">
        <button class="seg-btn active" data-view="table" type="button">表格</button>
        <button class="seg-btn" data-view="grid" type="button">卡片</button>
      </div>
      <button id="themeBtn" class="icon-btn" type="button" aria-label="切换主题">暗色</button>
    </div>
  </header>

  <section class="kpi-grid" id="kpiGrid"></section>

  <nav class="tabs-bar">
    <div class="tabs" id="tabBar"></div>
  </nav>

  <section class="area-bar" id="areaBar" hidden>
    <div class="area-pills" id="areaPills"></div>
    <div class="sub-controls" id="subControls"></div>
  </section>

  <main id="content"></main>
</div>

<div class="toast" id="toast" role="status" aria-live="polite"></div>

<script id="ledger-data" type="application/json">${safeJson}</script>
<script>
(function () {
  "use strict";
  const DATA = JSON.parse(document.getElementById("ledger-data").textContent);

  const state = {
    tab: "voice",        // voice | rules | pending | changelog | nodes
    area: "ALL",         // ALL | <area name>
    areaLayout: "flat",  // flat | grouped (applies when area === ALL)
    view: "table",       // table | grid
    ruleStatus: "ALL",   // ALL | 启用 | 禁用 | 已移除
    query: "",
  };

  const LS_THEME = "mijia-ledger-theme";
  const LS_VIEW = "mijia-ledger-view";
  try {
    const savedTheme = localStorage.getItem(LS_THEME);
    if (savedTheme === "dark" || savedTheme === "light") {
      document.documentElement.setAttribute("data-theme", savedTheme);
    }
    const savedView = localStorage.getItem(LS_VIEW);
    if (savedView === "grid" || savedView === "table") {
      state.view = savedView;
    }
  } catch (_) {}

  function esc(v) {
    return String(v ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function formatInline(raw) {
    let s = esc(raw);
    s = s.replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
    s = s.replace(/\\x60([^\\x60]+)\\x60/g, '<code class="inline-code">$1</code>');
    return s;
  }

  function dotKindForStatus(status) {
    const s = String(status || "");
    if (!s) return "muted";
    if (/已移除|已删除|禁用|已暂停/.test(s)) return "muted";
    if (/待确认|待办|待核|待配置|未完成|待启用/.test(s)) return "warn";
    if (/启用|已完成|在线/.test(s)) return "ok";
    return "muted";
  }

  function badge(label, kind) {
    const k = kind || dotKindForStatus(label);
    return '<span class="badge"><span class="dot ' + k + '"></span>' + esc(label) + '</span>';
  }

  function copyBtn(value, display) {
    const text = String(value ?? "");
    if (!text) return "—";
    return '<button type="button" class="copy-btn" data-copy="' + esc(text) + '" title="点击复制">' + esc(display || text) + '</button>';
  }

  function splitPhrases(raw) {
    const s = String(raw || "").trim();
    if (!s) return [];
    const parts = s.split(/[、,，/]+/).map((p) => p.replace(/^\\x60|\\x60$/g, "").trim()).filter(Boolean);
    return parts;
  }

  function phraseChips(raw) {
    const items = splitPhrases(raw);
    if (!items.length) return "—";
    return '<div class="phrase-list">' + items.map((p) => '<span class="phrase-chip">' + esc(p) + '</span>').join("") + '</div>';
  }

  function showToast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.remove("show"), 1600);
  }

  function copyText(text, label) {
    const done = () => showToast((label || "已复制") + "：" + text.slice(0, 28));
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (_) {}
    document.body.removeChild(ta);
    done();
  }

  function ruleNameById(id) {
    const found = DATA.rules.find((r) => r.id === id);
    return found ? found.name : "";
  }

  function matchesQuery(fields, q) {
    if (!q) return true;
    const hay = fields.map((f) => String(f ?? "")).join(" ").toLowerCase();
    return hay.includes(q);
  }

  function renderHeader() {
    const pill = document.getElementById("auditPill");
    if (DATA.ok) {
      pill.innerHTML = '<span class="dot ok"></span>双表一致 · 0 漂移 · 0 重复';
    } else {
      const issues =
        DATA.summary.statusMismatches +
        DATA.summary.appDriftWarnings +
        DATA.summary.formatWarnings +
        DATA.summary.duplicates;
      pill.innerHTML = '<span class="dot err"></span>发现 ' + issues + ' 项审计告警';
    }
    document.getElementById("metaLine").textContent =
      "同步源：" + DATA.meta.sourceFile + "  ·  导出于 " + DATA.meta.generatedAt;

    const theme = document.documentElement.getAttribute("data-theme") || "light";
    document.getElementById("themeBtn").textContent = theme === "dark" ? "亮色" : "暗色";

    document.querySelectorAll(".seg-btn[data-view]").forEach((btn) => {
      btn.classList.toggle("active", btn.getAttribute("data-view") === state.view);
    });
  }

  function renderKpis() {
    const s = DATA.summary;
    const items = [
      { label: "RULES · 全部规则", value: s.totalRules, sub: "启用 " + s.enabledRules + " / 禁用 " + s.disabledRules + (s.removedRules ? " / 已移除 " + s.removedRules : "") },
      { label: "VOICE · 语音联动", value: s.voiceMappings, sub: "覆盖 " + uniqueAreas(DATA.mappings).length + " 个区域" },
      { label: "OPEN · 待确认", value: s.openPending, sub: "每轮开头友好提醒" },
      { label: "DEFERRED · 以后再说", value: s.deferredPending, sub: "暂缓留档，确认后销项" },
      { label: "NODES · 节点 / 变量", value: s.nodes + " / " + s.variables, sub: "核心网关与中控屏 / 全局状态" },
    ];
    document.getElementById("kpiGrid").innerHTML = items.map((it) =>
      '<div class="kpi-card">' +
        '<div class="kpi-label">' + esc(it.label) + '</div>' +
        '<div class="kpi-value">' + esc(it.value) + '</div>' +
        '<div class="kpi-sub">' + esc(it.sub) + '</div>' +
      '</div>'
    ).join("");
  }

  function uniqueAreas(rows) {
    const seen = [];
    for (const r of rows) {
      if (r.area && !seen.includes(r.area)) seen.push(r.area);
    }
    return seen;
  }

  function renderTabs() {
    const s = DATA.summary;
    const tabs = [
      { id: "voice", label: "语音联动", count: s.voiceMappings },
      { id: "rules", label: "全部规则", count: s.totalRules },
      { id: "pending", label: "待确认", count: s.openPending + s.deferredPending },
      { id: "changelog", label: "变更流水", count: DATA.changelog.length },
      { id: "nodes", label: "节点与变量", count: s.nodes + s.variables },
    ];
    document.getElementById("tabBar").innerHTML = tabs.map((t) =>
      '<button type="button" class="tab-btn' + (state.tab === t.id ? " active" : "") + '" data-tab="' + t.id + '">' +
        esc(t.label) + '<span class="tab-count">' + t.count + '</span>' +
      '</button>'
    ).join("");
  }

  function getAreaDataset() {
    if (state.tab === "voice") return DATA.mappings;
    if (state.tab === "rules") return DATA.rules;
    if (state.tab === "nodes") return DATA.nodes;
    return [];
  }

  function renderAreaBar() {
    const bar = document.getElementById("areaBar");
    const showAreas = state.tab === "voice" || state.tab === "rules" || state.tab === "nodes";
    bar.hidden = !showAreas;
    if (!showAreas) return;

    const ds = getAreaDataset();
    const counts = new Map();
    for (const row of ds) {
      const a = row.area || "未分区";
      counts.set(a, (counts.get(a) || 0) + 1);
    }
    const areas = [...counts.keys()];
    if (state.area !== "ALL" && !counts.has(state.area)) {
      state.area = "ALL";
    }

    const pillsHtml =
      '<button type="button" class="pill' + (state.area === "ALL" ? " active" : "") + '" data-area="ALL">' +
        '全部区域<span class="pill-num">' + ds.length + '</span>' +
      '</button>' +
      areas.map((a) =>
        '<button type="button" class="pill' + (state.area === a ? " active" : "") + '" data-area="' + esc(a) + '">' +
          esc(a) + '<span class="pill-num">' + counts.get(a) + '</span>' +
        '</button>'
      ).join("");
    document.getElementById("areaPills").innerHTML = pillsHtml;

    const sub = [];
    if (state.tab === "rules") {
      const statuses = ["ALL", "启用", "禁用", "已移除"];
      sub.push(
        '<div class="seg-group" role="group" aria-label="规则状态筛选">' +
          statuses.map((st) => {
            const lbl = st === "ALL" ? "全部状态" : st;
            return '<button type="button" class="seg-btn' + (state.ruleStatus === st ? " active" : "") + '" data-rstatus="' + esc(st) + '">' + esc(lbl) + '</button>';
          }).join("") +
        '</div>'
      );
    }
    if ((state.tab === "voice" || state.tab === "rules") && state.area === "ALL") {
      sub.push(
        '<div class="seg-group" role="group" aria-label="区域排列模式">' +
          '<button type="button" class="seg-btn' + (state.areaLayout === "flat" ? " active" : "") + '" data-layout="flat">混排总表</button>' +
          '<button type="button" class="seg-btn' + (state.areaLayout === "grouped" ? " active" : "") + '" data-layout="grouped">分区显示</button>' +
        '</div>'
      );
    }
    document.getElementById("subControls").innerHTML = sub.join("");
  }

  function groupByArea(rows) {
    const map = new Map();
    for (const r of rows) {
      const k = r.area || "未分区";
      if (!map.has(k)) map.set(k, []);
      map.get(k).push(r);
    }
    return [...map.entries()];
  }

  function renderVoiceRows(rows, showAreaCol) {
    if (state.view === "grid") {
      return '<div class="card-grid">' + rows.map((r) => {
        const gName = ruleNameById(r.ruleId) || r.ruleNameInS3 || "";
        return (
          '<article class="item-card">' +
            '<div class="card-head">' +
              '<div>' +
                '<div class="card-area">' + esc(r.area) + '</div>' +
                '<div class="card-title">' + esc(r.manualName) + '</div>' +
              '</div>' +
              badge(r.gatewayStatusRaw || r.gatewayStatus) +
            '</div>' +
            '<div class="card-kv">' +
              '<div class="card-k">极客版规则名</div>' +
              '<div class="card-v"><strong>' + esc(gName) + '</strong><span class="cell-sub">' + copyBtn(r.ruleId) + '</span></div>' +
              '<div class="card-k">虚拟事件 ID</div>' +
              '<div class="card-v">' + copyBtn(r.eventId) + '</div>' +
              '<div class="card-k">小爱口令</div>' +
              '<div class="card-v">' + phraseChips(r.phrases) + '</div>' +
              '<div class="card-k">生效单屏</div>' +
              '<div class="card-v">' + formatInline(r.screen) + '</div>' +
            '</div>' +
            '<div class="card-foot">' +
              '<span style="font-size:11px;color:var(--ink-muted)">App 配套</span>' +
              badge(r.appStatus) +
            '</div>' +
          '</article>'
        );
      }).join("") + '</div>';
    }

    const headCols =
      (showAreaCol ? "<th>区域</th>" : "") +
      "<th>App 手动控制名</th>" +
      "<th>极客版规则名</th>" +
      "<th>虚拟事件 ID</th>" +
      "<th>小爱训练说法</th>" +
      "<th>生效设备（单屏）</th>" +
      "<th>网关状态</th>" +
      "<th>App 状态</th>";

    const bodyRows = rows.map((r) => {
      const gName = ruleNameById(r.ruleId) || r.ruleNameInS3 || "";
      return (
        "<tr>" +
          (showAreaCol ? "<td>" + esc(r.area) + "</td>" : "") +
          '<td class="cell-name">' + esc(r.manualName) + "</td>" +
          "<td><strong>" + esc(gName) + '</strong><span class="cell-sub">' + copyBtn(r.ruleId) + "</span></td>" +
          "<td>" + copyBtn(r.eventId) + "</td>" +
          "<td>" + phraseChips(r.phrases) + "</td>" +
          "<td>" + formatInline(r.screen) + "</td>" +
          "<td>" + badge(r.gatewayStatusRaw || r.gatewayStatus) + "</td>" +
          "<td>" + badge(r.appStatus) + "</td>" +
        "</tr>"
      );
    }).join("");

    return '<div class="table-sheet"><table><thead><tr>' + headCols + "</tr></thead><tbody>" + bodyRows + "</tbody></table></div>";
  }

  function renderVoiceTab(q) {
    const filtered = DATA.mappings.filter((r) => {
      if (state.area !== "ALL" && r.area !== state.area) return false;
      const gName = ruleNameById(r.ruleId) || r.ruleNameInS3 || "";
      return matchesQuery([r.area, r.manualName, gName, r.ruleId, r.eventId, r.phrases, r.screen, r.gatewayStatusRaw, r.appStatus], q);
    });
    if (!filtered.length) return '<div class="empty">没有匹配的语音联动记录。</div>';

    if (state.area === "ALL" && state.areaLayout === "grouped") {
      return groupByArea(filtered).map(([area, rows]) =>
        '<section class="group-block">' +
          '<div class="group-head">' +
            '<div class="group-title">' + esc(area) + '</div>' +
            '<div class="group-meta">' + rows.length + ' 项语音联动</div>' +
          '</div>' +
          renderVoiceRows(rows, false) +
        '</section>'
      ).join("");
    }
    return renderVoiceRows(filtered, state.area === "ALL");
  }

  function renderRulesRows(rows, showAreaCol) {
    if (state.view === "grid") {
      return '<div class="card-grid">' + rows.map((r) =>
        '<article class="item-card">' +
          '<div class="card-head">' +
            '<div>' +
              '<div class="card-area">' + esc(r.area) + '</div>' +
              '<div class="card-title">' + esc(r.name) + '</div>' +
            '</div>' +
            badge(r.statusRaw || r.status) +
          '</div>' +
          '<div class="card-kv">' +
            '<div class="card-k">规则 ID</div><div class="card-v">' + copyBtn(r.id) + '</div>' +
            '<div class="card-k">触发入口</div><div class="card-v">' + formatInline(r.trigger || "—") + '</div>' +
            '<div class="card-k">控制目标</div><div class="card-v">' + formatInline(r.target || "—") + '</div>' +
            '<div class="card-k">App 配套</div><div class="card-v">' + formatInline(r.appNote || "—") + '</div>' +
          '</div>' +
          (r.snapshot ? '<div class="card-foot"><span class="mono" style="font-size:11px;color:var(--ink-muted)">' + esc(r.snapshot) + '</span></div>' : "") +
        '</article>'
      ).join("") + '</div>';
    }

    const headCols =
      "<th>规则 ID</th>" +
      "<th>规则名称</th>" +
      (showAreaCol ? "<th>区域</th>" : "") +
      "<th>状态</th>" +
      "<th>触发入口</th>" +
      "<th>控制目标</th>" +
      "<th>App 侧配套</th>";

    const bodyRows = rows.map((r) =>
      "<tr>" +
        "<td>" + copyBtn(r.id) + "</td>" +
        '<td class="cell-name">' + esc(r.name) + (r.snapshot ? '<span class="cell-sub">' + esc(r.snapshot) + "</span>" : "") + "</td>" +
        (showAreaCol ? "<td>" + esc(r.area) + "</td>" : "") +
        "<td>" + badge(r.statusRaw || r.status) + "</td>" +
        "<td>" + formatInline(r.trigger || "—") + "</td>" +
        "<td>" + formatInline(r.target || "—") + "</td>" +
        "<td>" + formatInline(r.appNote || "—") + "</td>" +
      "</tr>"
    ).join("");

    return '<div class="table-sheet"><table><thead><tr>' + headCols + "</tr></thead><tbody>" + bodyRows + "</tbody></table></div>";
  }

  function renderRulesTab(q) {
    const filtered = DATA.rules.filter((r) => {
      if (state.area !== "ALL" && r.area !== state.area) return false;
      if (state.ruleStatus !== "ALL" && r.status !== state.ruleStatus) return false;
      return matchesQuery([r.id, r.name, r.area, r.statusRaw, r.trigger, r.target, r.appNote, r.snapshot], q);
    });
    if (!filtered.length) return '<div class="empty">没有匹配的自动化规则。</div>';

    if (state.area === "ALL" && state.areaLayout === "grouped") {
      return groupByArea(filtered).map(([area, rows]) =>
        '<section class="group-block">' +
          '<div class="group-head">' +
            '<div class="group-title">' + esc(area) + '</div>' +
            '<div class="group-meta">' + rows.length + ' 条规则</div>' +
          '</div>' +
          renderRulesRows(rows, false) +
        '</section>'
      ).join("");
    }
    return renderRulesRows(filtered, state.area === "ALL");
  }

  function renderPendingTab(q) {
    const open = DATA.pending.open.filter((i) => matchesQuery([i.id, i.category, i.content, i.ref], q));
    const deferred = DATA.pending.deferred.filter((i) => matchesQuery([i.id, i.title, i.note], q));

    let html = "";
    html += '<div class="section-bar">' +
      '<div class="section-title"><span class="dot warn"></span>待确认（OPEN · ' + open.length + '）<span class="section-sub">每轮对话开头友好提醒</span></div>' +
      (DATA.reminderMarkdown ? '<button type="button" class="action-btn" id="copyReminderBtn">复制 Markdown 提醒清单</button>' : "") +
    '</div>';

    if (open.length) {
      html += '<div class="table-sheet"><table><thead><tr><th style="width:90px">编号</th><th style="width:120px">类别</th><th>要确认什么</th><th style="width:240px">关联规则 / 设备</th></tr></thead><tbody>' +
        open.map((i) =>
          '<tr><td>' + copyBtn(i.id) + '</td><td>' + badge(i.category, "warn") + '</td><td>' + formatInline(i.content) + '</td><td>' + formatInline(i.ref || "—") + '</td></tr>'
        ).join("") + '</tbody></table></div>';
    } else {
      html += '<div class="empty">当前没有待确认项。</div>';
    }

    html += '<div class="section-bar"><div class="section-title"><span class="dot muted"></span>以后再说（DEFERRED · ' + deferred.length + '）<span class="section-sub">用户暂缓，仍每轮开头轻提醒</span></div></div>';
    if (deferred.length) {
      html += '<div class="table-sheet"><table><thead><tr><th style="width:90px">编号</th><th style="width:200px">事项</th><th>说明</th></tr></thead><tbody>' +
        deferred.map((i) =>
          '<tr><td>' + copyBtn(i.id) + '</td><td class="cell-name">' + esc(i.title) + '</td><td>' + formatInline(i.note) + '</td></tr>'
        ).join("") + '</tbody></table></div>';
    } else {
      html += '<div class="empty">当前没有暂缓项。</div>';
    }
    return html;
  }

  function renderChangelogTab(q) {
    const rows = DATA.changelog.filter((c) => matchesQuery([c.date, c.target, c.summary, c.snapshot], q));
    if (!rows.length) return '<div class="empty">没有匹配的变更记录。</div>';
    return '<div class="table-sheet"><table><thead><tr><th style="width:110px">日期</th><th style="width:260px">规则 ID / 事项</th><th>变更说明</th><th style="width:220px">对应快照</th></tr></thead><tbody>' +
      rows.map((c) =>
        '<tr>' +
          '<td class="mono" style="white-space:nowrap">' + esc(c.date) + '</td>' +
          '<td class="cell-name">' + formatInline(c.target) + '</td>' +
          '<td>' + formatInline(c.summary) + '</td>' +
          '<td>' + (c.snapshot && c.snapshot !== "—" ? formatInline(c.snapshot) : "—") + '</td>' +
        '</tr>'
      ).join("") + '</tbody></table></div>';
  }

  function renderNodesTab(q) {
    const nodes = DATA.nodes.filter((n) => {
      if (state.area !== "ALL" && n.area !== state.area) return false;
      return matchesQuery([n.area, n.name, n.did, n.model, n.role], q);
    });
    const vars = DATA.variables.filter((v) => matchesQuery([v.name, v.scope, v.type, v.initial, v.desc], q));
    const tips = DATA.troubleshooting.filter((t) => matchesQuery([t.title, (t.items || []).join(" ")], q));

    let html = '<div class="section-bar"><div class="section-title">核心控制节点（' + nodes.length + '）<span class="section-sub">中枢网关与智能中控屏</span></div></div>';
    if (nodes.length) {
      html += '<div class="card-grid">' + nodes.map((n) =>
        '<article class="item-card">' +
          '<div class="card-head">' +
            '<div><div class="card-area">' + esc(n.area) + '</div><div class="card-title">' + esc(n.name) + '</div></div>' +
            copyBtn(n.did) +
          '</div>' +
          '<div class="card-kv">' +
            '<div class="card-k">型号</div><div class="card-v"><code class="inline-code">' + esc(n.model) + '</code></div>' +
            '<div class="card-k">角色说明</div><div class="card-v">' + formatInline(n.role) + '</div>' +
          '</div>' +
        '</article>'
      ).join("") + '</div>';
    } else {
      html += '<div class="empty">当前筛选下没有匹配的核心节点。</div>';
    }

    html += '<div class="section-bar"><div class="section-title">全局状态变量（' + vars.length + '）</div></div>';
    if (vars.length) {
      html += '<div class="table-sheet"><table><thead><tr><th>变量名</th><th>作用域</th><th>类型</th><th>初值</th><th>说明与关联规则</th></tr></thead><tbody>' +
        vars.map((v) =>
          '<tr><td>' + copyBtn(v.name) + '</td><td><code class="inline-code">' + esc(v.scope || "global") + '</code></td><td><code class="inline-code">' + esc(v.type || "number") + '</code></td><td class="mono">' + esc(v.initial || "—") + '</td><td>' + formatInline(v.desc) + '</td></tr>'
        ).join("") + '</tbody></table></div>';
    } else {
      html += '<div class="empty">暂无全局状态变量记录。</div>';
    }

    if (tips.length) {
      html += '<div class="section-bar"><div class="section-title">常见外部故障排障提示（' + tips.length + '）</div></div>';
      html += tips.map((t) =>
        '<div class="tip-card">' +
          '<div class="tip-title">' + formatInline(t.title) + '</div>' +
          (t.items && t.items.length
            ? '<ul class="tip-list">' + t.items.map((it) => '<li>' + formatInline(it) + '</li>').join("") + '</ul>'
            : "") +
        '</div>'
      ).join("");
    }

    return html;
  }

  function render() {
    renderHeader();
    renderKpis();
    renderTabs();
    renderAreaBar();

    const q = state.query.trim().toLowerCase();
    const content = document.getElementById("content");
    if (state.tab === "voice") content.innerHTML = renderVoiceTab(q);
    else if (state.tab === "rules") content.innerHTML = renderRulesTab(q);
    else if (state.tab === "pending") content.innerHTML = renderPendingTab(q);
    else if (state.tab === "changelog") content.innerHTML = renderChangelogTab(q);
    else if (state.tab === "nodes") content.innerHTML = renderNodesTab(q);
  }

  document.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) {
      state.tab = tabBtn.getAttribute("data-tab");
      render();
      return;
    }
    const areaBtn = e.target.closest("[data-area]");
    if (areaBtn) {
      state.area = areaBtn.getAttribute("data-area");
      render();
      return;
    }
    const layoutBtn = e.target.closest("[data-layout]");
    if (layoutBtn) {
      state.areaLayout = layoutBtn.getAttribute("data-layout");
      render();
      return;
    }
    const viewBtn = e.target.closest("[data-view]");
    if (viewBtn) {
      state.view = viewBtn.getAttribute("data-view");
      try { localStorage.setItem(LS_VIEW, state.view); } catch (_) {}
      render();
      return;
    }
    const rsBtn = e.target.closest("[data-rstatus]");
    if (rsBtn) {
      state.ruleStatus = rsBtn.getAttribute("data-rstatus");
      render();
      return;
    }
    const copyEl = e.target.closest("[data-copy]");
    if (copyEl) {
      copyText(copyEl.getAttribute("data-copy"), "已复制");
      return;
    }
    if (e.target.id === "copyReminderBtn") {
      copyText(DATA.reminderMarkdown, "已复制 Markdown 清单");
      return;
    }
    if (e.target.id === "themeBtn") {
      const next = document.documentElement.getAttribute("data-theme") === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try { localStorage.setItem(LS_THEME, next); } catch (_) {}
      renderHeader();
    }
  });

  const searchInput = document.getElementById("searchInput");
  searchInput.addEventListener("input", (e) => {
    state.query = e.target.value;
    render();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && document.activeElement !== searchInput) {
      e.preventDefault();
      searchInput.focus();
    } else if (e.key === "Escape" && document.activeElement === searchInput) {
      searchInput.value = "";
      state.query = "";
      searchInput.blur();
      render();
    }
  });

  render();
})();
</script>
</body>
</html>
`;
}
