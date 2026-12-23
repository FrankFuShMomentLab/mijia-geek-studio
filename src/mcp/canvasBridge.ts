/**
 * Chrome MV3 扩展页面内画布直连总线（HTTP 长轮询 + 心跳状态）
 *
 * 设计要点：
 * - 运行在常驻 MCP HTTP 进程（127.0.0.1:3790）内，零子进程开销、零弹窗、零抢焦点。
 * - 扩展 Background SW 通过 GET /canvas/poll 长轮询领命，通过 POST /canvas/heartbeat 与 /canvas/result 上报。
 * - 同进程 MCP 工具直接内存调用 CanvasBridgeHub；stdio 模式也可通过 HTTP /canvas/command 与 /canvas/status 复用该通道。
 */

import { randomUUID } from "node:crypto";
import path from "node:path";
import { resolveStudioRoot } from "../core/paths.js";

export type CanvasAction = "status" | "focus_rule" | "read_draft";

export interface CanvasHeartbeatInput {
  tabId?: number;
  url?: string;
  title?: string;
  gatewayHost?: string;
  loggedIn?: boolean;
  activeRuleId?: string | null;
  activeRuleName?: string;
  hasUnsavedChanges?: boolean;
  extensionVersion?: string;
}

export interface CanvasHeartbeat extends CanvasHeartbeatInput {
  updatedAt: number;
}

export interface CanvasCommand {
  commandId: string;
  action: CanvasAction;
  id?: string;
  name?: string;
  gatewayHost?: string;
  createdAt: number;
}

export interface CanvasCommandInput {
  action: CanvasAction;
  id?: string;
  name?: string;
  gatewayHost?: string;
}

export interface CanvasCommandResultInput {
  commandId: string;
  ok?: boolean;
  data?: Record<string, unknown> | unknown;
  error?: string;
  tabId?: number;
  url?: string;
  title?: string;
  gatewayHost?: string;
}

export interface CanvasStatusResult {
  ok: boolean;
  open: boolean;
  connected: boolean;
  tabId?: number;
  url?: string;
  title?: string;
  loggedIn?: boolean;
  activeRuleId?: string;
  activeRuleName?: string;
  hasUnsavedChanges?: boolean;
  extensionVersion?: string;
  lastHeartbeatAt?: number;
  staleMs?: number;
  message?: string;
}

export interface CanvasActionResponse {
  ok: boolean;
  open: boolean;
  connected?: boolean;
  tabId?: number;
  url?: string;
  title?: string;
  loggedIn?: boolean;
  activeRuleId?: string;
  activeRuleName?: string;
  hasUnsavedChanges?: boolean;
  actionResult?: unknown;
  draft?: unknown;
  message?: string;
}

export interface CanvasBridgeHubOptions {
  /** 心跳超时阈值（毫秒），默认 40 秒 */
  heartbeatTtlMs?: number;
  /** 默认指令等待结果超时（毫秒），默认 5 秒 */
  defaultCommandTimeoutMs?: number;
  /** 默认长轮询超时（毫秒），默认 25 秒 */
  defaultPollWaitMs?: number;
  /** 扩展安装目录提示 */
  extensionDirHint?: string;
}

interface PendingCommand {
  command: CanvasCommand;
  resolve: (value: CanvasCommandResultInput) => void;
  reject: (reason: Error) => void;
  timer: NodeJS.Timeout;
}

interface PollWaiter {
  gatewayHost?: string;
  resolve: (command: CanvasCommand | null) => void;
  cleanup: () => void;
  timer: NodeJS.Timeout;
}

const DEFAULT_HEARTBEAT_TTL_MS = 40_000;
const DEFAULT_COMMAND_TIMEOUT_MS = 5_000;
const DEFAULT_POLL_WAIT_MS = 25_000;
const DEFAULT_EXTENSION_DIR_HINT = path.join(resolveStudioRoot(), "extension");

function normalizeOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function hostMatches(candidateUrlOrHost: string | undefined, gatewayHost: string | undefined): boolean {
  if (!gatewayHost || !candidateUrlOrHost) return true;
  return candidateUrlOrHost.includes(gatewayHost);
}

/**
 * 本地画布通信总线：维护极客版标签页心跳与指令请求/应答匹配。
 */
export class CanvasBridgeHub {
  private readonly heartbeatTtlMs: number;
  private readonly defaultCommandTimeoutMs: number;
  private readonly defaultPollWaitMs: number;
  private readonly extensionDirHint: string;

  private readonly heartbeats = new Map<string, CanvasHeartbeat>();
  private readonly queuedCommands: CanvasCommand[] = [];
  private readonly pendingCommands = new Map<string, PendingCommand>();
  private readonly pollWaiters = new Set<PollWaiter>();
  private closed = false;

  constructor(options: CanvasBridgeHubOptions = {}) {
    this.heartbeatTtlMs = options.heartbeatTtlMs ?? DEFAULT_HEARTBEAT_TTL_MS;
    this.defaultCommandTimeoutMs = options.defaultCommandTimeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS;
    this.defaultPollWaitMs = options.defaultPollWaitMs ?? DEFAULT_POLL_WAIT_MS;
    this.extensionDirHint = options.extensionDirHint ?? DEFAULT_EXTENSION_DIR_HINT;
  }

  /** 记录来自扩展的最新标签页心跳 */
  recordHeartbeat(input: CanvasHeartbeatInput, now = Date.now()): CanvasHeartbeat {
    const key = typeof input.tabId === "number" ? String(input.tabId) : normalizeOptionalString(input.url) ?? "default";
    const entry: CanvasHeartbeat = {
      tabId: typeof input.tabId === "number" ? input.tabId : undefined,
      url: normalizeOptionalString(input.url),
      title: normalizeOptionalString(input.title),
      gatewayHost: normalizeOptionalString(input.gatewayHost) ?? extractHost(input.url),
      loggedIn: typeof input.loggedIn === "boolean" ? input.loggedIn : undefined,
      activeRuleId: input.activeRuleId === null ? null : normalizeOptionalString(input.activeRuleId),
      activeRuleName: normalizeOptionalString(input.activeRuleName),
      hasUnsavedChanges: typeof input.hasUnsavedChanges === "boolean" ? input.hasUnsavedChanges : undefined,
      extensionVersion: normalizeOptionalString(input.extensionVersion),
      updatedAt: now,
    };
    this.heartbeats.set(key, entry);
    return entry;
  }

  /** 获取最新有效心跳；没有或已超时返回 null */
  getLatestHeartbeat(gatewayHost?: string, now = Date.now()): CanvasHeartbeat | null {
    let best: CanvasHeartbeat | null = null;
    for (const [key, entry] of this.heartbeats.entries()) {
      if (now - entry.updatedAt > this.heartbeatTtlMs) {
        this.heartbeats.delete(key);
        continue;
      }
      if (!hostMatches(entry.gatewayHost ?? entry.url, gatewayHost)) continue;
      if (!best || entry.updatedAt > best.updatedAt) best = entry;
    }
    return best;
  }

  /** 返回当前极客版页面心跳状态（不发送指令） */
  getStatus(gatewayHost?: string, now = Date.now()): CanvasStatusResult {
    const hb = this.getLatestHeartbeat(gatewayHost, now);
    if (!hb) {
      const hostHint = gatewayHost || extractHost(process.env.GATEWAY_URL) || "<你的网关IP>";
      return {
        ok: true,
        open: false,
        connected: false,
        message: `未检测到 Chrome 极客版扩展在线心跳。请确认已在 Chrome 加载 ${this.extensionDirHint} 扩展并打开 http://${hostHint} 页面（注意不要盲按 F5 刷新已登录标签页）`,
      };
    }

    const res: CanvasStatusResult = {
      ok: true,
      open: true,
      connected: true,
      lastHeartbeatAt: hb.updatedAt,
      staleMs: Math.max(0, now - hb.updatedAt),
    };
    if (hb.tabId !== undefined) res.tabId = hb.tabId;
    if (hb.url) res.url = hb.url;
    if (hb.title) res.title = hb.title;
    if (hb.loggedIn !== undefined) res.loggedIn = hb.loggedIn;
    if (hb.activeRuleId) res.activeRuleId = hb.activeRuleId;
    if (hb.activeRuleName) res.activeRuleName = hb.activeRuleName;
    if (hb.hasUnsavedChanges !== undefined) res.hasUnsavedChanges = hb.hasUnsavedChanges;
    if (hb.extensionVersion) res.extensionVersion = hb.extensionVersion;
    if (hb.loggedIn === false) {
      res.message = "Chrome 极客版网页端当前停留在登录页，需在浏览器内输入 6 位登录码后才可同步画布";
    }
    return res;
  }

  /** 长轮询获取下一条待执行画布指令 */
  poll(waitMs = this.defaultPollWaitMs, signal?: AbortSignal, gatewayHost?: string): Promise<CanvasCommand | null> {
    if (this.closed) return Promise.resolve(null);

    const queuedIdx = this.queuedCommands.findIndex((cmd) => hostMatches(cmd.gatewayHost, gatewayHost));
    if (queuedIdx >= 0) {
      const [cmd] = this.queuedCommands.splice(queuedIdx, 1);
      return Promise.resolve(cmd);
    }

    const clampedWait = Math.max(0, Math.min(waitMs, 60_000));
    if (clampedWait === 0 || signal?.aborted) {
      return Promise.resolve(null);
    }

    return new Promise((resolve) => {
      const waiter: PollWaiter = {
        gatewayHost,
        resolve: (cmd) => {
          waiter.cleanup();
          resolve(cmd);
        },
        cleanup: () => {
          clearTimeout(waiter.timer);
          this.pollWaiters.delete(waiter);
          signal?.removeEventListener("abort", onAbort);
        },
        timer: setTimeout(() => {
          waiter.resolve(null);
        }, clampedWait),
      };
      waiter.timer.unref();
      const onAbort = (): void => {
        waiter.resolve(null);
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.pollWaiters.add(waiter);
    });
  }

  /** 下发一条指令并等待扩展回传结果 */
  enqueueCommand(input: CanvasCommandInput, timeoutMs = this.defaultCommandTimeoutMs): Promise<CanvasCommandResultInput> {
    if (this.closed) {
      return Promise.reject(new Error("CanvasBridgeHub 已关闭"));
    }

    const command: CanvasCommand = {
      commandId: randomUUID(),
      action: input.action,
      id: normalizeOptionalString(input.id),
      name: normalizeOptionalString(input.name),
      gatewayHost: normalizeOptionalString(input.gatewayHost),
      createdAt: Date.now(),
    };

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingCommands.delete(command.commandId);
        this.removeQueuedCommand(command.commandId);
        reject(new Error(`等待 Chrome 扩展执行 ${command.action} 超时（${timeoutMs}ms）`));
      }, timeoutMs);
      timer.unref();

      this.pendingCommands.set(command.commandId, {
        command,
        resolve,
        reject,
        timer,
      });

      const waiter = this.findMatchingWaiter(command.gatewayHost);
      if (waiter) {
        waiter.resolve(command);
      } else {
        this.queuedCommands.push(command);
      }
    });
  }

  /** 接收扩展回传的指令执行结果并更新心跳 */
  handleResult(result: CanvasCommandResultInput, now = Date.now()): boolean {
    if (!result || typeof result.commandId !== "string" || !result.commandId) {
      return false;
    }

    if (result.ok !== false && result.data && typeof result.data === "object") {
      const dataObj = result.data as Record<string, unknown>;
      if ("url" in dataObj || "loggedIn" in dataObj || result.tabId !== undefined) {
        this.recordHeartbeat(
          {
            tabId: result.tabId ?? asOptionalNumber(dataObj.tabId),
            url: result.url ?? asOptionalString(dataObj.url),
            title: result.title ?? asOptionalString(dataObj.title),
            gatewayHost: result.gatewayHost ?? extractHost(result.url ?? asOptionalString(dataObj.url)),
            loggedIn: typeof dataObj.loggedIn === "boolean" ? dataObj.loggedIn : undefined,
            activeRuleId:
              dataObj.activeRuleId === null ? null : asOptionalString(dataObj.activeRuleId),
            activeRuleName: asOptionalString(dataObj.activeRuleName),
            hasUnsavedChanges:
              typeof dataObj.hasUnsavedChanges === "boolean" ? dataObj.hasUnsavedChanges : undefined,
          },
          now
        );
      }
    }

    const pending = this.pendingCommands.get(result.commandId);
    if (!pending) return false;
    clearTimeout(pending.timer);
    this.pendingCommands.delete(result.commandId);
    pending.resolve(result);
    return true;
  }

  /** 执行高层画布联动动作（供 MCP 工具与 POST /canvas/command 共用） */
  async executeAction(
    input: CanvasCommandInput,
    timeoutMs = input.action === "focus_rule" ? 8_000 : this.defaultCommandTimeoutMs
  ): Promise<CanvasActionResponse> {
    const gatewayHost = normalizeOptionalString(input.gatewayHost);
    const currentStatus = this.getStatus(gatewayHost);

    if (!currentStatus.connected) {
      return {
        ok: input.action === "status",
        open: false,
        connected: false,
        message: currentStatus.message,
      };
    }

    try {
      const reply = await this.enqueueCommand(input, timeoutMs);
      if (reply.ok === false) {
        return {
          ok: false,
          open: currentStatus.open,
          connected: true,
          tabId: reply.tabId ?? currentStatus.tabId,
          url: reply.url ?? currentStatus.url,
          title: reply.title ?? currentStatus.title,
          message: reply.error || `Chrome 扩展执行 ${input.action} 失败`,
        };
      }

      const data = isRecord(reply.data) ? reply.data : {};
      const refreshed = this.getStatus(gatewayHost);
      const base: CanvasActionResponse = {
        ok: true,
        open: true,
        connected: true,
        tabId: reply.tabId ?? refreshed.tabId ?? currentStatus.tabId,
        url: reply.url ?? asOptionalString(data.url) ?? refreshed.url ?? currentStatus.url,
        title: reply.title ?? asOptionalString(data.title) ?? refreshed.title ?? currentStatus.title,
        loggedIn: typeof data.loggedIn === "boolean" ? data.loggedIn : refreshed.loggedIn,
        activeRuleId: asOptionalString(data.activeRuleId) ?? refreshed.activeRuleId,
        activeRuleName: asOptionalString(data.activeRuleName) ?? refreshed.activeRuleName,
        hasUnsavedChanges:
          typeof data.hasUnsavedChanges === "boolean" ? data.hasUnsavedChanges : refreshed.hasUnsavedChanges,
      };

      if (input.action === "status") {
        if (base.loggedIn === false) {
          base.message = "Chrome 极客版网页端当前停留在登录页，需在浏览器内输入 6 位登录码后才可同步画布";
        }
        return stripUndefined(base);
      }

      if (input.action === "focus_rule") {
        const switched = Boolean(data.switched);
        base.actionResult = reply.data;
        base.message = switched
          ? "已通过页面内扩展免刷新同步画布视图"
          : asOptionalString(data.reason) || "极客版标签页已响应，但未匹配到目标规则";
        return stripUndefined(base);
      }

      // read_draft
      base.draft = reply.data;
      if (data.found === false && asOptionalString(data.reason)) {
        base.message = asOptionalString(data.reason);
      }
      return stripUndefined(base);
    } catch (error) {
      if (input.action === "status") {
        return {
          ...currentStatus,
          message: `已收到扩展心跳，实时探测未及时响应（${error instanceof Error ? error.message : String(error)}），已返回最近心跳状态`,
        };
      }
      return {
        ok: false,
        open: currentStatus.open,
        connected: currentStatus.connected,
        tabId: currentStatus.tabId,
        url: currentStatus.url,
        title: currentStatus.title,
        message: `${error instanceof Error ? error.message : String(error)}。请确认 Chrome 极客版标签页处于打开状态且已加载 ${this.extensionDirHint} 扩展`,
      };
    }
  }

  /** 释放全部挂起请求与定时器 */
  close(): void {
    if (this.closed) return;
    this.closed = true;
    for (const waiter of [...this.pollWaiters]) {
      waiter.resolve(null);
    }
    this.pollWaiters.clear();
    for (const pending of this.pendingCommands.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error("CanvasBridgeHub 已关闭"));
    }
    this.pendingCommands.clear();
    this.queuedCommands.length = 0;
  }

  private findMatchingWaiter(gatewayHost?: string): PollWaiter | undefined {
    for (const waiter of this.pollWaiters) {
      if (hostMatches(gatewayHost, waiter.gatewayHost)) return waiter;
    }
    return undefined;
  }

  private removeQueuedCommand(commandId: string): void {
    const idx = this.queuedCommands.findIndex((c) => c.commandId === commandId);
    if (idx >= 0) this.queuedCommands.splice(idx, 1);
  }
}

function extractHost(url: string | undefined): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function asOptionalNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function stripUndefined<T extends object>(obj: T): T {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out as T;
}
