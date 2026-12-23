/**
 * MCP Server - maintenance/debug tools.
 */

import path from "node:path";
import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { GatewayManager } from "../../core/gateway/manager.js";
import { callGatewayApi } from "../../core/index.js";
import { resolveStudioRoot } from "../../core/paths.js";
import type { CanvasBridgeHub } from "../canvasBridge.js";
import { getConfig } from "../config.js";
import { MAX_RESULT_BYTES, jsonResult, errorResult } from "../utils.js";

const DEFAULT_CANVAS_BRIDGE_URL = "http://127.0.0.1:3790";

function getConfiguredGatewayHost(): string | undefined {
  try {
    const gatewayUrl = getConfig().gatewayUrl;
    if (!gatewayUrl) return undefined;
    return new URL(gatewayUrl).hostname || undefined;
  } catch {
    return undefined;
  }
}

async function callRemoteCanvasCommand(payload: {
  action: "status" | "focus_rule" | "read_draft";
  id?: string;
  name?: string;
  gatewayHost?: string;
}): Promise<Record<string, unknown>> {
  const baseUrl = (process.env.MIJIA_CANVAS_BRIDGE_URL || DEFAULT_CANVAS_BRIDGE_URL).replace(/\/+$/, "");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (process.env.MCP_AUTH_TOKEN) {
    headers.Authorization = `Bearer ${process.env.MCP_AUTH_TOKEN}`;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  timer.unref();
  try {
    const res = await fetch(`${baseUrl}/canvas/command`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    return (await res.json()) as Record<string, unknown>;
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    const extDir = path.join(resolveStudioRoot(), "extension");
    const hostHint = payload.gatewayHost || getConfiguredGatewayHost() || "<你的网关IP>";
    return {
      ok: payload.action === "status",
      open: false,
      connected: false,
      message: `无法连接本地画布总线（${baseUrl}/canvas/command: ${reason}）。请确认 mijia-geek-studio-mcp 常驻服务已启动，且已在 Chrome 加载 ${extDir} 扩展并打开 http://${hostHint} 页面`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function registerMiscTools(
  server: McpServer,
  gatewayManager: GatewayManager,
  canvasHub?: CanvasBridgeHub
): void {
  server.registerTool(
    "mijia_call_api",
    {
      title: "调用原始网关 API",
      outputSchema: z.object({ method: z.string(), params: z.record(z.unknown()), result: z.unknown() }),
      description: `维护/排障用：直接调用米家网关原始 API 方法。

只允许调用代码中明确列出的只读方法；写入、删除、恢复以及未知方法都会被拒绝。
普通设备和自动化操作优先使用专用工具。

只读示例：
- getVarScopeList: {}
- getVarList: {"scope":"global"}
- getLog: {"num":0}
- getBackupList: {"from":"fds"}

Args:
  - method: API 方法名
  - params: 参数对象，默认 {}
  - timeout: 超时时间毫秒，默认 10000，最大 120000
  - max_bytes: 结果文本上限（字节），默认且最大 40000；超出会截断，请缩小 params 范围

Returns: 紧凑 JSON {method, params, result}`,
      inputSchema: z.object({
        method: z.string().min(1).describe("API 方法名"),
        params: z.record(z.unknown()).default({}).describe("参数对象"),
        timeout: z.number().int().positive().max(120000).default(10000).describe("超时时间毫秒，最大 120000"),
        max_bytes: z.number().int().min(1000).max(MAX_RESULT_BYTES).optional().default(MAX_RESULT_BYTES).describe("结果文本上限（字节），默认且最大 40000"),
      }),
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ method, params = {}, timeout = 10000, max_bytes = MAX_RESULT_BYTES }) => {
      try {
        gatewayManager.ensureConnected();
        const result = await callGatewayApi(
          gatewayManager.gateway!,
          method,
          params,
          timeout
        );

        if (!result.success) return errorResult(new Error(result.error), "call_api");

        return jsonResult(
          { method, params, result: result.data },
          { hint: "请缩小 params 范围（如减少 num/条目数）后重试", maxBytes: max_bytes }
        );
      } catch (error) {
        return errorResult(error, "call_api");
      }
    }
  );

  server.registerTool(
    "mijia_browser_canvas",
    {
      title: "联动 Chrome 极客版浏览器画布",
      outputSchema: z.object({
        ok: z.boolean().optional(),
        open: z.boolean(),
        connected: z.boolean().optional(),
        tabId: z.number().optional(),
        url: z.string().optional(),
        title: z.string().optional(),
        loggedIn: z.boolean().optional(),
        activeRuleId: z.string().optional(),
        activeRuleName: z.string().optional(),
        hasUnsavedChanges: z.boolean().optional(),
        actionResult: z.unknown().optional(),
        draft: z.unknown().optional(),
        message: z.string().optional(),
      }),
      description: `通过 Chrome MV3 页面内直连扩展与本地 /canvas/* 长轮询总线联动你在 Chrome 中打开的「米家自动化极客版」标签页（零弹窗、零抢焦点、绝不触发整页 F5 刷新，避免网关网页 6 位码会话失效）。

action 说明：
  - status: 检查扩展是否已在线心跳、极客版是否已登录、当前正在看哪条规则以及是否有未保存修改（防覆盖冲突）
  - focus_rule: 把刚写入/修改的规则免刷新切换到当前浏览器画布展示（可传 id 和 name）
  - read_draft: 读取浏览器画布上正在编辑或拖了一半的临时节点草稿（用于接着补完）`,
      inputSchema: z.object({
        action: z.enum(["status", "focus_rule", "read_draft"]).describe("操作类型"),
        id: z.string().optional().describe("规则 ID（focus_rule 时使用）"),
        name: z.string().optional().describe("规则名称（focus_rule 时辅助匹配）"),
        gatewayHost: z.string().optional().describe("网关 IP/主机名；缺省从 GATEWAY_URL 解析，未配置时匹配当前唯一活跃画布心跳"),
      }),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: true,
      },
    },
    async ({ action, id, name, gatewayHost }) => {
      try {
        const resolvedGatewayHost = gatewayHost || getConfiguredGatewayHost();
        const result = canvasHub
          ? await canvasHub.executeAction({ action, id, name, gatewayHost: resolvedGatewayHost })
          : await callRemoteCanvasCommand({ action, id, name, gatewayHost: resolvedGatewayHost });
        return jsonResult({ ...result });
      } catch (error) {
        return errorResult(error, "browser_canvas");
      }
    }
  );
}
