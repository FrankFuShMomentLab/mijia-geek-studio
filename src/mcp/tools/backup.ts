import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GatewayManager } from "../../core/gateway/manager.js";
import { getGatewayBackups, listRuleSnapshots, rollbackRuleSnapshot } from "../../core/index.js";
import { errorResult, jsonResult, writeResult, WriteReceiptSchema } from "../utils.js";

export function registerBackupTools(
  server: McpServer,
  gatewayManager: GatewayManager
): void {
  server.registerTool(
    "mijia_list_snapshots",
    {
      title: "列出本地规则快照",
      outputSchema: z.object({
        count: z.number(),
        snapshots: z.array(z.object({
          file: z.string(),
          graphId: z.string(),
          name: z.string(),
          enable: z.boolean(),
          reason: z.string(),
          timestamp: z.string(),
          nodeCount: z.number(),
          variableCount: z.number(),
        })),
      }),
      description: `列出 backups/ 中保存的本地规则快照（按时间倒序）。每次创建、修改、删停规则前都会自动落盘快照，可用于一键回滚。`,
      inputSchema: z.object({
        graphId: z.string().optional().describe("仅筛选指定规则 ID 的快照"),
      }),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    },
    async ({ graphId }) => {
      try {
        const snapshots = listRuleSnapshots(undefined, graphId);
        return jsonResult({ count: snapshots.length, snapshots });
      } catch (error) {
        return errorResult(error, "list_snapshots");
      }
    }
  );

  server.registerTool(
    "mijia_rollback_snapshot",
    {
      title: "回滚规则到本地快照",
      outputSchema: WriteReceiptSchema.extend({
        graphId: z.string(),
        name: z.string(),
        enable: z.boolean(),
        restoredVariables: z.array(z.string()),
        preRollbackSnapshot: z.string().optional(),
        message: z.string(),
      }),
      description: `把网关上的指定规则恢复到 backups/ 中保存的某个本地快照版本（回滚前会自动再留一份 pre_rollback 快照，确保二次可逆）。`,
      inputSchema: z.object({
        snapshotFile: z.string().min(1).describe("快照文件名（如 261221_客厅灯控_1700000000000_v1.json）"),
      }),
      annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
    },
    async ({ snapshotFile }) => {
      try {
        gatewayManager.ensureConnected();
        const result = await rollbackRuleSnapshot(gatewayManager.gateway!, snapshotFile);
        if (!result.success) return errorResult(new Error(result.error), "rollback_snapshot");
        return writeResult({ ...result.data!, message: result.message || "回滚成功" });
      } catch (error) {
        return errorResult(error, "rollback_snapshot");
      }
    }
  );

  server.registerTool(
    "mijia_gateway_backup_list",
    {
      title: "获取网关云端备份列表",
      outputSchema: z.object({ backups: z.unknown() }),
      description: `调用网关官方 getBackupList 接口查看小米中枢网关已保存的云端全量备份列表。`,
      inputSchema: z.object({}),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async () => {
      try {
        gatewayManager.ensureConnected();
        const result = await getGatewayBackups(gatewayManager.gateway!);
        if (!result.success) return errorResult(new Error(result.error), "gateway_backup_list");
        return jsonResult({ backups: result.data });
      } catch (error) {
        return errorResult(error, "gateway_backup_list");
      }
    }
  );
}
