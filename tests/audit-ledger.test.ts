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
      nameSummary: { exact: number; hyphenOnly: number; diff: number };
      pending: { open: Array<{ id: string }>; deferred: Array<{ id: string }> };
    };
    formatFriendlyReminder: (result: unknown) => string;
  }>;
}

const SAMPLE_OK_LEDGER = `
## 二、 极客版自动化规则总账

| 规则 ID | 规则名称 | 所属区域 | 状态 |
| :--- | :--- | :--- | :--- |
| \`100001\` | \`客厅-观影模式\` | 客厅 | 启用 |
| \`100002\` | \`客厅-结束观影\` | 客厅 | 禁用 |

## 三、 语音口令 ↔ App 手动控制 ↔ 可复用模块虚拟事件总表

| 区域 | 生效设备（仅单屏） | 小爱训练全部说法 | App 手动控制名 | 虚拟事件 ID | 关联极客版规则 ID & 名称 | 网关规则状态 | App 配套状态 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 客厅 | \`客厅中控\` | \`观影模式\` | \`客厅-观影模式\` | \`LR_Movie_Mode\` | \`100001\` (\`客厅-观影模式\`) | 启用 | 已完成 |
| 客厅 | \`客厅中控\` | \`结束观影\` | \`客厅-结束观影\` | \`LR_Movie_Exit\` | \`100002\` (\`客厅-结束观影\`) | 禁用 | 已暂停 |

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
| \`200002\` | \`房间A-离开全关\` | 房间A | 启用 |
| \`200003\` | \`房间A-日间微亮15%\` | 房间A | 启用 |

## 三、 语音口令 ↔ App 手动控制 ↔ 可复用模块虚拟事件总表

| 区域 | 生效设备（仅单屏） | 小爱训练全部说法 | App 手动控制名 | 虚拟事件 ID | 关联极客版规则 ID & 名称 | 网关规则状态 | App 配套状态 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| 房间A | \`屏A\` | \`开灯\` | \`房间A-默认全亮\` | \`RA_On\` | \`200001\` (\`房间A-默认全亮\`) | 启用 | 已完成 |
| 房间A | \`屏A\` | \`关灯\` | \`房间A离开全关\` | \`RA_Off\` | \`200002\` (\`房间A-离开全关\`) | 禁用 | 待启用 & App 绑定 |
| 房间A | \`屏A\` | \`微亮\` | \`房间A微亮\` | \`RA_Dim\` | \`200003\` (\`房间A-日间微亮15%\`) | 启用 | 手动控制已完成（训练计划待确认） |
`;

describe("audit-ledger", () => {
  it("passes cleanly when statuses and names match exactly, and renders both OPEN and DEFERRED", async () => {
    const { auditLedgerMarkdown, formatFriendlyReminder } = await loadAuditModule();
    const result = auditLedgerMarkdown(SAMPLE_OK_LEDGER);
    assert.equal(result.ok, true);
    assert.equal(result.statusMismatches.length, 0);
    assert.equal(result.appDriftWarnings.length, 0);
    assert.deepEqual(result.nameSummary, { exact: 2, hyphenOnly: 0, diff: 0 });
    assert.equal(result.pending.open.length, 1);
    assert.equal(result.pending.deferred.length, 1);

    const reminder = formatFriendlyReminder(result);
    assert.match(reminder, /还有 2 项未闭环事项/);
    assert.match(reminder, /Q-01/);
    assert.match(reminder, /D-01/);
    assert.match(reminder, /以后再说/);
  });

  it("flags status mismatches, App drift, hyphen-only name diffs, and semantic name diffs", async () => {
    const { auditLedgerMarkdown } = await loadAuditModule();
    const result = auditLedgerMarkdown(SAMPLE_DRIFT_LEDGER);
    assert.equal(result.ok, false);
    assert.equal(result.statusMismatches.length, 1);
    assert.equal(result.statusMismatches[0].ruleId, "200002");
    assert.equal(result.appDriftWarnings.length, 1);
    assert.equal(result.appDriftWarnings[0].ruleId, "200002");
    assert.deepEqual(result.nameSummary, { exact: 1, hyphenOnly: 1, diff: 1 });
  });

  it("supports --strict and --reminder-only CLI modes", () => {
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
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
