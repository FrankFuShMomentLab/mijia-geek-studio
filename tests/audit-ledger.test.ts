import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";

const auditScriptPath = path.resolve(process.cwd(), "scripts", "audit-ledger.mjs");
const auditModuleUrl = pathToFileURL(auditScriptPath).href;

async function loadAuditModule() {
  return import(auditModuleUrl) as Promise<{
    auditLedgerMarkdown: (markdown: string) => {
      ok: boolean;
      statusMismatches: Array<{ ruleId: string }>;
      appDriftWarnings: Array<{ ruleId: string }>;
      duplicateRuleIds: string[];
      duplicateEventIds: string[];
      duplicatePendingIds: string[];
      pending: { open: Array<{ id: string }>; deferred: Array<{ id: string }> };
    };
    formatFriendlyReminder: (result: unknown) => string;
    formatHandoffChecklist: (
      result: unknown,
      options?: { area?: string; ids?: string[] }
    ) => string;
  }>;
}

const SAMPLE_OK_LEDGER = `
## 二、 极客版自动化规则总账

| 规则 ID | 规则名称 | 所属区域 | 状态 | 触发入口 | 控制目标 | App 侧配套 | 最新快照 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| \`100001\` | \`客厅-我来了开灯\` | 客厅 | 启用 | 网关 \`4.e1\` \`LR_On\` | 开灯 | 绑定客厅屏 | — |
| \`100002\` | \`客厅-结束观影\` | 客厅 | 禁用 | 网关 \`4.e1\` \`LR_Movie_Exit\` | 恢复 | 备用 | — |
| \`100003\` | \`客厅-天气同步\` | 客厅 | 启用 | 网关 \`4.e1\`: \`LR_Weather_Cold\` / \`LR_Weather_Warm\` | 写变量 | 室外温度 <10℃ 发 Cold | — |
| \`100004\` | \`客厅-墙面左键切换\` | 客厅 | 启用 | 无线左键单击 | 切灯 | 无（纯本地） | — |

## 三、 语音口令 ↔ App 手动控制 ↔ 可复用模块虚拟事件总表

| 区域 | 生效设备（仅单屏） | 小爱训练全部说法 | App 手动控制名 | 虚拟事件 ID | 关联极客版规则 ID & 名称 | 网关规则状态 | App 配套状态 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 客厅 | \`客厅中控\` (\`90001\`) | \`开灯\` | \`客厅全开\` | \`LR_On\` | \`100001\` (\`客厅-我来了开灯\`) | 启用 | 手动控制已完成（训练计划待确认） |
| 客厅 | \`客厅中控\` (\`90001\`) | \`结束观影\` | \`客厅结束观影\` | \`LR_Movie_Exit\` | \`100002\` (\`客厅-结束观影\`) | 禁用 | 已暂停 |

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
  it("passes cleanly when statuses match (ignoring naming differences) and renders readable reminder tables", async () => {
    const { auditLedgerMarkdown, formatFriendlyReminder } = await loadAuditModule();
    const result = auditLedgerMarkdown(SAMPLE_OK_LEDGER);
    assert.equal(result.ok, true);
    assert.equal(result.statusMismatches.length, 0);
    assert.equal(result.appDriftWarnings.length, 0);
    assert.equal(result.duplicateRuleIds.length, 0);
    assert.equal(result.duplicateEventIds.length, 0);
    assert.equal(result.duplicatePendingIds.length, 0);
    assert.equal(result.pending.open.length, 1);
    assert.equal(result.pending.deferred.length, 1);

    const reminder = formatFriendlyReminder(result);
    assert.match(reminder, /友好提醒 · 2 项未闭环/);
    assert.match(reminder, /\*\*待确认（1）\*\*/);
    assert.match(reminder, /\*\*以后再说（1）\*\*/);
    assert.match(reminder, /\| `Q-01` \| 语音训练 \|/);
    assert.match(reminder, /\| `D-01` \| 窗帘定时 \|/);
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

  it("supports --strict, --reminder-only, and --handoff CLI modes", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mijia-audit-"));
    try {
      const okFile = path.join(tmpDir, "ok.md");
      const driftFile = path.join(tmpDir, "drift.md");
      fs.writeFileSync(okFile, SAMPLE_OK_LEDGER, "utf8");
      fs.writeFileSync(driftFile, SAMPLE_DRIFT_LEDGER, "utf8");

      const okRun = spawnSync(process.execPath, [auditScriptPath, "--path", okFile, "--strict"], {
        encoding: "utf8",
      });
      assert.equal(okRun.status, 0);

      const driftRun = spawnSync(process.execPath, [auditScriptPath, "--path", driftFile, "--strict"], {
        encoding: "utf8",
      });
      assert.equal(driftRun.status, 1);

      const reminderRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", okFile, "--reminder-only"],
        { encoding: "utf8" }
      );
      assert.equal(reminderRun.status, 0);
      assert.match(reminderRun.stdout, /Q-01/);
      assert.match(reminderRun.stdout, /D-01/);

      const handoffRun = spawnSync(
        process.execPath,
        [auditScriptPath, "--path", okFile, "--handoff", "--area", "客厅"],
        { encoding: "utf8" }
      );
      assert.equal(handoffRun.status, 0);
      assert.match(handoffRun.stdout, /LR_Weather_Cold/);
      assert.match(handoffRun.stdout, /无需建手动控制\/训练计划/);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
