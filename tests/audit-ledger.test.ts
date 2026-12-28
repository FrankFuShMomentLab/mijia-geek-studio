import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import vm from "node:vm";

const auditScriptPath = path.resolve(process.cwd(), "scripts", "audit-ledger.mjs");
const renderScriptPath = path.resolve(process.cwd(), "scripts", "render-ledger-html.mjs");
const auditModuleUrl = pathToFileURL(auditScriptPath).href;
const renderModuleUrl = pathToFileURL(renderScriptPath).href;

async function loadAuditModule() {
  return import(auditModuleUrl) as Promise<{
    auditLedgerMarkdown: (markdown: string) => {
      ok: boolean;
      section2RuleCount: number;
      section3MappingCount: number;
      nodes: Array<{ area: string; name: string; did: string; model: string; role: string }>;
      variables: Array<{ name: string; scope: string; type: string; initial: string; desc: string }>;
      changelog: Array<{ date: string; target: string; summary: string; snapshot: string }>;
      troubleshooting: Array<{ title: string; items: string[] }>;
      areas: Array<{ name: string; ruleCount: number; voiceCount: number; nodeCount: number }>;
      statusMismatches: Array<{ ruleId: string }>;
      appDriftWarnings: Array<{ ruleId: string }>;
      duplicateRuleIds: string[];
      duplicateEventIds: string[];
      duplicatePendingIds: string[];
      pending: { open: Array<{ id: string }>; deferred: Array<{ id: string }> };
    };
    formatFriendlyReminder: (result: unknown) => string;
    formatQuickLinksFooter: (
      result: unknown,
      options?: {
        ledgerPath?: string;
        htmlOutPath?: string;
        devicesHtmlPath?: string;
        includeDevices?: boolean;
        gatewayUrl?: string;
      }
    ) => string;
    formatHandoffChecklist: (
      result: unknown,
      options?: { area?: string; ids?: string[] }
    ) => string;
  }>;
}

async function loadRenderModule() {
  return import(renderModuleUrl) as Promise<{
    renderLedgerHtml: (result: unknown, meta?: { title?: string; sourceFile?: string; reminderMarkdown?: string }) => string;
  }>;
}

const SAMPLE_OK_LEDGER = `
## 一、 核心控制节点（网关与中控屏）

| 区域 | 名称 | \`did\` | 型号 | 角色说明 |
| :--- | :--- | :--- | :--- | :--- |
| 客厅 | \`主中枢网关\` | \`900001\` | \`xiaomi.gateway.hub1\` | 主网关（192.168.50.10） |
| 客厅 | \`客厅中控\` | \`90001\` | \`xiaomi.controller.oh4w\` | 语音入口 |

## 二、 极客版自动化规则总账

| 规则 ID | 规则名称 | 所属区域 | 状态 | 触发入口 | 控制目标 | App 侧配套 | 最新快照 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| \`100001\` | \`客厅-我来了开灯\` | 客厅 | 启用 | 网关 \`4.e1\` \`LR_On\` | 开灯 | 绑定客厅屏 | \`backups/a.json\` |
| \`100002\` | \`客厅-结束观影\` | 客厅 | 禁用 | 网关 \`4.e1\` \`LR_Movie_Exit\` | 恢复 | 备用 | — |
| \`100003\` | \`客厅-天气同步\` | 客厅 | 启用 | 网关 \`4.e1\`: \`LR_Weather_Cold\` / \`LR_Weather_Warm\` | 写变量 | 室外温度 <10℃ 发 Cold | — |
| \`100004\` | \`客厅-墙面左键切换\` | 客厅 | 启用 | 无线左键单击 | 切灯 | 无（纯本地） | — |

## 三、 语音口令 ↔ App 手动控制 ↔ 可复用模块虚拟事件总表

| 区域 | 生效设备（仅单屏） | 小爱训练全部说法 | App 手动控制名 | 虚拟事件 ID | 关联极客版规则 ID & 名称 | 网关规则状态 | App 配套状态 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 客厅 | \`客厅中控\` (\`90001\`) | \`开灯\`、\`回来了\` | \`客厅全开\` | \`LR_On\` | \`100001\` (\`客厅-我来了开灯\`) | 启用 | 手动控制已完成（训练计划待确认） |
| 客厅 | \`客厅中控\` (\`90001\`) | \`结束观影\` | \`客厅结束观影\` | \`LR_Movie_Exit\` | \`100002\` (\`客厅-结束观影\`) | 禁用 | 已暂停 |

> **全局状态变量登记**：
> - \`lrDaytime\`（\`global\`、\`number\`、初值 \`1\`、「客厅白天节律」），供规则判断。

## 四、 变更流水

| 日期 | 规则 ID / 名称 | 变更说明 | 对应快照 |
| :--- | :--- | :--- | :--- |
| 2026-12-01 | 初始化 | 建账 | — |
| 2026-12-02 | 新增规则 | 添加天气同步 | \`backups/b.json\` |

## 五、 常见外部故障排障提示

- **虚拟事件报错提示**：
  - **步骤一**：先核对字符数。

## 六、 待确认事项（未确认每轮开头友好提醒）

### \`OPEN\`（待确认，每轮开头必弹）
| 编号 | 类别 | 待确认内容 | 关联规则 / 设备 |
| :--- | :--- | :--- | :--- |
| \`Q-01\` | 语音训练 | 确认客厅训练计划已配完 | \`100001\` |

### \`DEFERRED\`（以后再说，每轮开头同样必弹）
| 编号 | 事项 | 说明 |
| :--- | :--- | :--- |
| \`D-01\` | 窗帘定时 | 定时开合以后再说 |
`;

const SAMPLE_DRIFT_LEDGER = `
## 二、 极客版自动化规则总账

| 规则 ID | 规则名称 | 所属区域 | 状态 |
| :--- | :--- | :--- | :--- |
| \`200001\` | \`房间A-默认全亮\` | 房间A | 启用 |
| \`200001\` | \`房间A-重复ID\` | 房间A | 启用 |
| \`200002\` | \`房间A-离开全关\` | 房间A | 启用 |

## 三、 语音口令 ↔ App 手动控制 ↔ 可复用模块虚拟事件总表

| 区域 | 生效设备（仅单屏） | 小爱训练全部说法 | App 手动控制名 | 虚拟事件 ID | 关联极客版规则 ID & 名称 | 网关规则状态 | App 配套状态 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 房间A | \`屏A\` | \`开灯\` | \`房间A全亮\` | \`RA_On\` | \`200001\` (\`房间A-默认全亮\`) | 启用 | 已完成 |
| 房间A | \`屏A\` | \`再开\` | \`房间A再亮\` | \`RA_On\` | \`200001\` (\`房间A-默认全亮\`) | 启用 | 已完成 |
| 房间A | \`屏A\` | \`关灯\` | \`房间A全关\` | \`RA_Off\` | \`200002\` (\`房间A-离开全关\`) | 禁用 | 待启用 & App 绑定 |

## 六、 待确认事项

### \`OPEN\`
| 编号 | 类别 | 待确认内容 | 关联规则 / 设备 |
| :--- | :--- | :--- | :--- |
| \`Q-01\` | 核对 | 第一条 | \`200001\` |
| \`Q-01\` | 核对 | 重复编号 | \`200002\` |
`;

describe("audit-ledger", () => {
  it("parses all 6 ledger sections and renders readable reminder tables", async () => {
    const { auditLedgerMarkdown, formatFriendlyReminder } = await loadAuditModule();
    const result = auditLedgerMarkdown(SAMPLE_OK_LEDGER);
    assert.equal(result.ok, true);
    assert.equal(result.nodes.length, 2);
    assert.equal(result.variables.length, 1);
    assert.equal(result.variables[0].name, "lrDaytime");
    assert.equal(result.changelog.length, 2);
    assert.equal(result.changelog[0].date, "2026-12-02");
    assert.equal(result.troubleshooting.length, 1);
    assert.equal(result.areas.length, 1);
    assert.equal(result.areas[0].ruleCount, 4);
    assert.equal(result.areas[0].voiceCount, 2);
    assert.equal(result.areas[0].nodeCount, 2);

    const reminder = formatFriendlyReminder(result);
    assert.match(reminder, /友好提醒 · 2 项未闭环/);
    assert.match(reminder, /\*\*待确认（1）\*\*/);
    assert.match(reminder, /\*\*以后再说（1）\*\*/);
  });

  it("renders standalone XSS-safe HTML with both manual & rule names, area modes, and no diff column", async () => {
    const { auditLedgerMarkdown, formatFriendlyReminder } = await loadAuditModule();
    const { renderLedgerHtml } = await loadRenderModule();
    const xssLedger = SAMPLE_OK_LEDGER.replace("客厅全开", "客厅</script><img src=x onerror=alert(1)>");
    const result = auditLedgerMarkdown(xssLedger);
    const html = renderLedgerHtml(result, {
      title: "测试总账",
      sourceFile: "ok.md",
      reminderMarkdown: formatFriendlyReminder(result),
    });

    assert.match(html, /App 手动控制名/);
    assert.match(html, /极客版规则名/);
    assert.match(html, /全部区域/);
    assert.match(html, /分区显示/);
    assert.doesNotMatch(html, /<th>差异<\/th>/);
    assert.doesNotMatch(html, /<\/script><img/);
    assert.match(html, /\\u003c\/script\\u003e/);
    assert.match(html, /data-theme="light"/);
    assert.match(html, /#131313/);

    // Verify inline JS parses cleanly with zero syntax errors
    const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scriptMatches.length, 1);
    assert.doesNotThrow(() => new vm.Script(scriptMatches[0][1]));
  });

  it("generates deterministic handoff checklists for pending voice, weather bridge, and pure-local rules", async () => {
    const { auditLedgerMarkdown, formatHandoffChecklist } = await loadAuditModule();
    const result = auditLedgerMarkdown(SAMPLE_OK_LEDGER);

    const pendingHandoff = formatHandoffChecklist(result);
    assert.match(pendingHandoff, /LR_On/);
    assert.doesNotMatch(pendingHandoff, /LR_Movie_Exit/);
    assert.match(pendingHandoff, /不绑声纹/);
    assert.match(pendingHandoff, /客厅中控.*只勾对应 1 项/);

    const areaHandoff = formatHandoffChecklist(result, { area: "客厅" });
    assert.match(areaHandoff, /LR_Weather_Cold/);
    assert.match(areaHandoff, /LR_Weather_Warm/);
    assert.match(areaHandoff, /无需建手动控制\/训练计划/);
    assert.match(areaHandoff, /客厅-墙面左键切换/);
  });

  it("flags status mismatches, App drift warnings, and duplicate IDs", async () => {
    const { auditLedgerMarkdown } = await loadAuditModule();
    const result = auditLedgerMarkdown(SAMPLE_DRIFT_LEDGER);
    assert.equal(result.ok, false);
    assert.equal(result.statusMismatches.length, 1);
    assert.equal(result.statusMismatches[0].ruleId, "200002");
    assert.equal(result.appDriftWarnings.length, 1);
    assert.equal(result.appDriftWarnings[0].ruleId, "200002");
    assert.deepEqual(result.duplicateRuleIds, ["200001"]);
    assert.deepEqual(result.duplicateEventIds, ["RA_On"]);
    assert.deepEqual(result.duplicatePendingIds, ["Q-01"]);
  });

  it("formats deterministic single-line quick-links footer with dynamic file links and gateway IP", async () => {
    const { auditLedgerMarkdown, formatQuickLinksFooter } = await loadAuditModule();
    const result = auditLedgerMarkdown(SAMPLE_OK_LEDGER);
    const footer = formatQuickLinksFooter(result, {
      ledgerPath: "D:\\demo\\data\\00_自动化总账.md",
      includeDevices: true,
    });
    assert.match(footer, /^---\n<sub>📌 \*\*快捷入口\*\*：/);
    assert.match(footer, /\[可视化总账\]\(file:\/\/\/.*ledger-preview\.html\)/);
    assert.match(footer, /\[全屋设备表\]\(file:\/\/\/.*devices-preview\.html\)/);
    assert.match(footer, /\[总账源码 MD\]\(file:\/\/\/.*00_自动化总账\.md\)/);
    assert.match(footer, /\[极客版画布\]\(http:\/\/192\.168\.50\.10\)/);

    const minimalFooter = formatQuickLinksFooter(
      { nodes: [] },
      { ledgerPath: "D:\\demo\\data\\00_自动化总账.md", includeDevices: false, gatewayUrl: "" }
    );
    assert.doesNotMatch(minimalFooter, /全屋设备表/);
    assert.doesNotMatch(minimalFooter, /极客版画布/);
  });

  it("supports --strict, --reminder-only, --footer-only, --turn-chrome, --handoff, --export-html, --no-html, and --html-out CLI modes", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mijia-audit-"));
    try {
      const okFile = path.join(tmpDir, "ok.md");
      const driftFile = path.join(tmpDir, "drift.md");
      const defaultHtml = path.join(tmpDir, "ledger-preview.html");
      const customHtml = path.join(tmpDir, "custom.html");
      fs.writeFileSync(okFile, SAMPLE_OK_LEDGER, "utf8");
      fs.writeFileSync(driftFile, SAMPLE_DRIFT_LEDGER, "utf8");

      // --reminder-only, --footer-only, --turn-chrome, --handoff stay side-effect-free (no HTML written)
      const reminderRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", okFile, "--reminder-only"],
        { encoding: "utf8" }
      );
      assert.equal(reminderRun.status, 0);
      assert.equal(fs.existsSync(defaultHtml), false);

      const footerRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", okFile, "--footer-only"],
        { encoding: "utf8" }
      );
      assert.equal(footerRun.status, 0);
      assert.match(footerRun.stdout, /快捷入口/);
      assert.match(footerRun.stdout, /http:\/\/192\.168\.50\.10/);
      assert.equal(fs.existsSync(defaultHtml), false);

      const chromeRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", okFile, "--turn-chrome"],
        { encoding: "utf8" }
      );
      assert.equal(chromeRun.status, 0);
      assert.match(chromeRun.stdout, /友好提醒 · 2 项未闭环/);
      assert.match(chromeRun.stdout, /快捷入口/);
      assert.equal(fs.existsSync(defaultHtml), false);

      const handoffRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", okFile, "--handoff", "--area", "客厅"],
        { encoding: "utf8" }
      );
      assert.equal(handoffRun.status, 0);
      assert.equal(fs.existsSync(defaultHtml), false);

      // --no-html suppresses default HTML export
      const noHtmlRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", okFile, "--strict", "--no-html"],
        { encoding: "utf8" }
      );
      assert.equal(noHtmlRun.status, 0);
      assert.equal(fs.existsSync(defaultHtml), false);

      // default run exports ledger-preview.html automatically
      const okRun = spawnSync(process.execPath, [auditScriptPath, "--path", okFile, "--strict"], {
        encoding: "utf8",
      });
      assert.equal(okRun.status, 0);
      assert.equal(fs.existsSync(defaultHtml), true);

      // --export-html --html-out writes custom path even with --json and includes footerMarkdown
      const exportRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", okFile, "--json", "--export-html", "--html-out", customHtml],
        { encoding: "utf8" }
      );
      assert.equal(exportRun.status, 0);
      assert.equal(fs.existsSync(customHtml), true);
      const parsedJson = JSON.parse(exportRun.stdout);
      assert.match(parsedJson.footerMarkdown, /快捷入口/);

      // drift fails --strict
      const driftRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", driftFile, "--strict", "--no-html"],
        { encoding: "utf8" }
      );
      assert.equal(driftRun.status, 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
