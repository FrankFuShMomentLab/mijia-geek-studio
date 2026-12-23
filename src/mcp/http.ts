/**
 * MCP Server - Streamable HTTP 传输
 *
 * 一个长驻 HTTP 进程服务多个客户端会话：
 * - 所有会话共享同一个 GatewayManager（网关登录一次，客户端重启后仍可用）
 * - 所有会话共享同一个 GraphDraftStore
 * - 每个会话独立的 McpServer + StreamableHTTPServerTransport
 */

import http from "node:http";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { createGatewayManager } from "../core/index.js";
import type { GatewayManager } from "../core/gateway/manager.js";
import { CanvasBridgeHub } from "./canvasBridge.js";
import { getConfig, type Config } from "./config.js";
import { GraphDraftStore } from "./tools/graphDraft.js";
import { createServer } from "./server.js";

// ==================== 常量 ====================

export const DEFAULT_HTTP_HOST = "127.0.0.1";
export const DEFAULT_HTTP_PORT = 3790;
export const MCP_PATH = "/mcp";
export const HEALTH_PATH = "/healthz";
export const CANVAS_PREFIX = "/canvas/";
const DEFAULT_SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_BODY_BYTES = 8 * 1024 * 1024;
const LOOPBACK_HOSTS = ["localhost", "127.0.0.1", "[::1]"];

// ==================== 类型 ====================

export interface HttpOptions {
  host: string;
  port: number;
  /** Bearer token；非回环地址监听时必填 */
  authToken?: string;
  /** 允许的 Host 主机名（不含端口），用于防 DNS rebinding */
  allowedHosts: string[];
  /** 会话空闲多久后回收（毫秒） */
  sessionTtlMs: number;
}

export interface StartHttpOptions extends Partial<HttpOptions> {
  userConfig?: Config;
  /** 共享网关管理器；缺省时新建（测试可注入替身） */
  gatewayManager?: GatewayManager;
  /** 共享草稿库；缺省时新建 */
  drafts?: GraphDraftStore;
  /** 共享画布直连总线；缺省时新建 */
  canvasHub?: CanvasBridgeHub;
  /** 空闲回收扫描间隔（毫秒），默认 60 秒 */
  sweepIntervalMs?: number;
}

export interface RunningHttpServer {
  host: string;
  port: number;
  url: string;
  httpServer: http.Server;
  gatewayManager: GatewayManager;
  canvasHub: CanvasBridgeHub;
  sessionCount(): number;
  close(): Promise<void>;
}

interface SessionEntry {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  lastSeen: number;
  /** 进行中的请求数（含客户端常驻的 GET SSE 流），大于 0 时不回收 */
  active: number;
}

// ==================== 配置解析 ====================

/** 是否回环地址（只有本机能访问） */
export function isLoopbackHost(host: string): boolean {
  const h = host.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return h === "localhost" || h === "::1" || /^127\.\d+\.\d+\.\d+$/.test(h);
}

function isWildcardHost(host: string): boolean {
  const h = host.trim().replace(/^\[|\]$/g, "");
  return h === "0.0.0.0" || h === "::" || h === "";
}

/** 规范化主机名：小写，IPv6 加方括号（与 URL.hostname 一致） */
function normalizeHostname(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.includes(":") && !h.startsWith("[")) return `[${h}]`;
  return h;
}

/** 默认允许的 Host：回环地址 + 非通配的监听地址 */
export function defaultAllowedHosts(bindHost: string): string[] {
  const hosts = new Set(LOOPBACK_HOSTS);
  if (!isWildcardHost(bindHost)) hosts.add(normalizeHostname(bindHost));
  return [...hosts];
}

/** 从环境变量解析 HTTP 配置 */
export function resolveHttpOptions(env: Record<string, string | undefined>): HttpOptions {
  const host = (env.MCP_HTTP_HOST || DEFAULT_HTTP_HOST).trim();
  const portText = (env.MCP_HTTP_PORT || "").trim();
  const port = portText ? Number(portText) : DEFAULT_HTTP_PORT;
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`MCP_HTTP_PORT 无效: ${portText}`);
  }
  const ttlText = (env.MCP_SESSION_TTL_MINUTES || "").trim();
  const ttlMinutes = ttlText ? Number(ttlText) : DEFAULT_SESSION_TTL_MS / 60000;
  if (!Number.isFinite(ttlMinutes) || ttlMinutes <= 0) {
    throw new Error(`MCP_SESSION_TTL_MINUTES 无效: ${ttlText}`);
  }
  const allowed = (env.MCP_ALLOWED_HOSTS || "")
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean)
    .map(normalizeHostname);
  return {
    host,
    port,
    authToken: env.MCP_AUTH_TOKEN || undefined,
    allowedHosts: allowed.length > 0 ? [...new Set([...LOOPBACK_HOSTS, ...allowed])] : defaultAllowedHosts(host),
    sessionTtlMs: ttlMinutes * 60000,
  };
}

// ==================== HTTP 工具函数 ====================

function sendJson(res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function sendRpcError(res: http.ServerResponse, status: number, code: number, message: string, headers?: Record<string, string>): void {
  sendJson(res, status, { jsonrpc: "2.0", error: { code, message }, id: null }, headers);
}

/** 解析 Host 头中的主机名（不含端口）；无效返回 null */
function hostnameOf(hostHeader: string | undefined): string | null {
  if (!hostHeader) return null;
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return null;
  }
}

/** 定长比较 token：先做 SHA-256，避免长度差异泄露信息 */
function tokenMatches(header: string | undefined, expected: string): boolean {
  if (!header) return false;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return false;
  const a = createHash("sha256").update(match[1]).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

/** 请求体超过 MAX_BODY_BYTES */
class BodyTooLargeError extends Error {
  constructor() {
    super(`请求体过大（上限 ${MAX_BODY_BYTES / 1024 / 1024} MB）`);
  }
}

/**
 * 读取请求体。先看 Content-Length，声明就超限时不缓存任何数据；分块传输时累计超限即停止缓存。
 * 超限后不销毁连接，而是继续读走剩余数据（req.resume()），让调用方能把 413 发回给客户端；
 * 413 响应带 Connection: close，响应发完后连接关闭。
 */
function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers["content-length"]);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      req.resume();
      reject(new BodyTooLargeError());
      return;
    }
    const chunks: Buffer[] = [];
    let size = 0;
    const onData = (chunk: Buffer): void => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        chunks.length = 0;
        req.removeListener("data", onData);
        req.resume();
        reject(new BodyTooLargeError());
        return;
      }
      chunks.push(chunk);
    };
    req.on("data", onData);
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

/** 超限后最多再读走多少数据、等多久；超过就直接断开（此时客户端可能收不到 413） */
const MAX_DRAIN_BYTES = 64 * 1024 * 1024;
const DRAIN_TIMEOUT_MS = 30_000;

/**
 * 回复 413 并关闭连接。响应带 Content-Length，先整体写出，客户端收全即可读到错误；
 * 但要等客户端把剩余请求体发完（读走丢弃）才结束响应：服务端带着未读数据关闭连接时，
 * 内核会回 RST，客户端常常连已收到的 413 都读不到。
 */
function rejectOversized(req: http.IncomingMessage, res: http.ServerResponse, message: string): void {
  const payload = JSON.stringify({ jsonrpc: "2.0", error: { code: -32000, message }, id: null });
  res.writeHead(413, { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload), Connection: "close" });
  res.write(payload);
  if (req.complete) {
    res.end();
    return;
  }
  let drained = 0;
  const giveUp = (): void => {
    cleanup();
    req.socket.destroy();
  };
  const onData = (chunk: Buffer): void => {
    drained += chunk.length;
    if (drained > MAX_DRAIN_BYTES) giveUp();
  };
  const onEnd = (): void => {
    cleanup();
    res.end();
  };
  const timer = setTimeout(giveUp, DRAIN_TIMEOUT_MS);
  timer.unref();
  const cleanup = (): void => {
    clearTimeout(timer);
    req.off("data", onData);
    req.off("end", onEnd);
  };
  req.on("data", onData);
  req.once("end", onEnd);
  req.once("close", cleanup);
  req.resume();
}

function containsInitialize(body: unknown): boolean {
  if (Array.isArray(body)) return body.some((msg) => isInitializeRequest(msg));
  return isInitializeRequest(body);
}

// ==================== 启动 ====================

/**
 * 启动 Streamable HTTP MCP 服务。
 * 非回环地址监听且未配置 token 时拒绝启动（抛出错误）。
 */
export async function startHttpServer(options: StartHttpOptions = {}): Promise<RunningHttpServer> {
  const host = options.host ?? DEFAULT_HTTP_HOST;
  const port = options.port ?? DEFAULT_HTTP_PORT;
  const authToken = options.authToken || undefined;
  const allowedHosts = (options.allowedHosts ?? defaultAllowedHosts(host)).map(normalizeHostname);
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;

  if (!isLoopbackHost(host) && !authToken) {
    throw new Error(
      `拒绝启动：监听地址 ${host} 不是回环地址，必须设置 MCP_AUTH_TOKEN（Bearer token）以防局域网内任何人控制网关`
    );
  }

  const ownsManager = !options.gatewayManager;
  const gatewayManager = options.gatewayManager ?? createGatewayManager({ connectTimeout: getConfig(options.userConfig).connectTimeout });
  const drafts = options.drafts ?? new GraphDraftStore();
  const canvasHub = options.canvasHub ?? new CanvasBridgeHub();
  const sessions = new Map<string, SessionEntry>();

  // ==================== 会话 ====================

  const createSession = async (): Promise<SessionEntry> => {
    const server = createServer(options.userConfig, gatewayManager, drafts, canvasHub);
    const entry = {} as SessionEntry;
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      onsessioninitialized: (sessionId) => {
        sessions.set(sessionId, entry);
      },
    });
    transport.onclose = () => {
      const sid = transport.sessionId;
      if (sid && sessions.get(sid) === entry) sessions.delete(sid);
    };
    entry.transport = transport;
    entry.server = server;
    entry.lastSeen = Date.now();
    entry.active = 0;
    await server.connect(transport);
    return entry;
  };

  /** 交给 SDK 处理请求，期间计入活跃数（GET SSE 流会一直保持活跃） */
  const dispatch = async (entry: SessionEntry, req: http.IncomingMessage, res: http.ServerResponse, body?: unknown): Promise<void> => {
    entry.active++;
    entry.lastSeen = Date.now();
    res.once("close", () => {
      entry.active--;
      entry.lastSeen = Date.now();
    });
    await entry.transport.handleRequest(req, res, body);
  };

  const closeSession = async (entry: SessionEntry): Promise<void> => {
    try {
      await entry.server.close();
    } catch {
      // 忽略关闭错误
    }
  };

  // 空闲回收：只回收没有进行中请求、且超过 TTL 未活动的会话
  const sweepTimer = setInterval(() => {
    const now = Date.now();
    for (const entry of [...sessions.values()]) {
      if (entry.active <= 0 && now - entry.lastSeen > sessionTtlMs) void closeSession(entry);
    }
  }, options.sweepIntervalMs ?? 60_000);
  sweepTimer.unref();

  // ==================== 路由 ====================

  const verifySecurity = (req: http.IncomingMessage, res: http.ServerResponse, rpcFormat: boolean): boolean => {
    // 防 DNS rebinding：校验 Host（按主机名比较，与端口映射无关）
    const hostname = hostnameOf(req.headers.host);
    if (!hostname || !allowedHosts.includes(hostname)) {
      const msg = `Host 不在允许列表中: ${req.headers.host ?? "(缺失)"}，请设置 MCP_ALLOWED_HOSTS`;
      if (rpcFormat) sendRpcError(res, 403, -32000, msg);
      else sendJson(res, 403, { ok: false, error: msg });
      return false;
    }

    if (authToken && !tokenMatches(req.headers.authorization, authToken)) {
      const headers = { "WWW-Authenticate": 'Bearer realm="oh-my-sage"' };
      if (rpcFormat) sendRpcError(res, 401, -32001, "未授权：缺少或错误的 Bearer token", headers);
      else sendJson(res, 401, { ok: false, error: "未授权：缺少或错误的 Bearer token" }, headers);
      return false;
    }
    return true;
  };

  const parseJsonBody = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false }> => {
    let text: string;
    try {
      text = await readBody(req);
    } catch (error) {
      if (error instanceof BodyTooLargeError) rejectOversized(req, res, error.message);
      else sendJson(res, 400, { ok: false, error: `读取请求体失败: ${error instanceof Error ? error.message : error}` });
      return { ok: false };
    }
    if (!text.trim()) return { ok: true, value: {} };
    try {
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        sendJson(res, 400, { ok: false, error: "请求体必须是 JSON 对象" });
        return { ok: false };
      }
      return { ok: true, value: parsed as Record<string, unknown> };
    } catch {
      sendJson(res, 400, { ok: false, error: "请求体不是合法 JSON" });
      return { ok: false };
    }
  };

  const handleCanvas = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (!verifySecurity(req, res, false)) return;

    const method = req.method || "";
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    if (method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      res.end();
      return;
    }

    if (pathname === "/canvas/poll" && method === "GET") {
      const waitParam = Number(reqUrl.searchParams.get("waitMs"));
      const waitMs = Number.isFinite(waitParam) && waitParam >= 0 ? waitParam : 25_000;
      const gatewayHost = reqUrl.searchParams.get("gatewayHost") || undefined;
      const ac = new AbortController();
      req.once("close", () => ac.abort());
      const command = await canvasHub.poll(waitMs, ac.signal, gatewayHost);
      if (res.writableEnded || res.destroyed) return;
      sendJson(res, 200, { ok: true, command });
      return;
    }

    if (pathname === "/canvas/status" && method === "GET") {
      const gatewayHost = reqUrl.searchParams.get("gatewayHost") || undefined;
      sendJson(res, 200, canvasHub.getStatus(gatewayHost));
      return;
    }

    if (pathname === "/canvas/heartbeat" && method === "POST") {
      const parsed = await parseJsonBody(req, res);
      if (!parsed.ok) return;
      const hb = canvasHub.recordHeartbeat(parsed.value as Parameters<CanvasBridgeHub["recordHeartbeat"]>[0]);
      sendJson(res, 200, { ok: true, receivedAt: hb.updatedAt });
      return;
    }

    if (pathname === "/canvas/result" && method === "POST") {
      const parsed = await parseJsonBody(req, res);
      if (!parsed.ok) return;
      const matched = canvasHub.handleResult(parsed.value as unknown as Parameters<CanvasBridgeHub["handleResult"]>[0]);
      sendJson(res, 200, { ok: true, matched });
      return;
    }

    if (pathname === "/canvas/command" && method === "POST") {
      const parsed = await parseJsonBody(req, res);
      if (!parsed.ok) return;
      const action = parsed.value.action;
      if (action !== "status" && action !== "focus_rule" && action !== "read_draft") {
        sendJson(res, 400, { ok: false, error: "无效 action，只允许 status / focus_rule / read_draft" });
        return;
      }
      const timeoutMs = typeof parsed.value.timeoutMs === "number" && parsed.value.timeoutMs > 0 ? parsed.value.timeoutMs : undefined;
      const result = await canvasHub.executeAction(
        {
          action,
          id: typeof parsed.value.id === "string" ? parsed.value.id : undefined,
          name: typeof parsed.value.name === "string" ? parsed.value.name : undefined,
          gatewayHost: typeof parsed.value.gatewayHost === "string" ? parsed.value.gatewayHost : undefined,
        },
        timeoutMs
      );
      sendJson(res, 200, result);
      return;
    }

    sendJson(res, 404, { ok: false, error: "Canvas route not found" });
  };

  const handleMcp = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    if (!verifySecurity(req, res, true)) return;

    const method = req.method || "";
    if (!["POST", "GET", "DELETE"].includes(method)) {
      sendRpcError(res, 405, -32000, "Method not allowed", { Allow: "POST, GET, DELETE" });
      return;
    }

    const sessionHeader = req.headers["mcp-session-id"];
    const sessionId = Array.isArray(sessionHeader) ? sessionHeader[0] : sessionHeader;

    let body: unknown;
    if (method === "POST") {
      let text: string;
      try {
        text = await readBody(req);
      } catch (error) {
        if (error instanceof BodyTooLargeError) rejectOversized(req, res, error.message);
        else sendRpcError(res, 400, -32000, `读取请求体失败: ${error instanceof Error ? error.message : error}`);
        return;
      }
      try {
        body = JSON.parse(text);
      } catch {
        sendRpcError(res, 400, -32700, "Parse error: 请求体不是合法 JSON");
        return;
      }
    }

    if (sessionId) {
      const entry = sessions.get(sessionId);
      if (!entry) {
        // 规范要求：未知会话返回 404，客户端应重新初始化
        sendRpcError(res, 404, -32001, "Session not found");
        return;
      }
      await dispatch(entry, req, res, body);
      return;
    }

    if (method === "POST" && containsInitialize(body)) {
      const entry = await createSession();
      await dispatch(entry, req, res, body);
      // 初始化失败（未分配会话 ID）时释放实例
      if (!entry.transport.sessionId) void closeSession(entry);
      return;
    }

    sendRpcError(res, 400, -32000, "Bad Request: 缺少 Mcp-Session-Id，且不是 initialize 请求");
  };

  const httpServer = http.createServer((req, res) => {
    const pathname = (req.url || "/").split("?")[0];

    // 健康检查：无需认证，不含敏感信息
    if (pathname === HEALTH_PATH && (req.method === "GET" || req.method === "HEAD")) {
      sendJson(res, 200, { ok: true, connected: gatewayManager.isConnected() });
      return;
    }

    if (pathname.startsWith(CANVAS_PREFIX)) {
      handleCanvas(req, res).catch((error) => {
        console.error("Canvas Bridge HTTP 请求处理失败:", error);
        sendJson(res, 500, { ok: false, error: "Internal server error" });
      });
      return;
    }

    if (pathname !== MCP_PATH) {
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    handleMcp(req, res).catch((error) => {
      console.error("MCP HTTP 请求处理失败:", error);
      sendRpcError(res, 500, -32603, "Internal server error");
    });
  });

  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => {
      httpServer.off("error", reject);
      resolve();
    });
  });

  const address = httpServer.address();
  const actualPort = typeof address === "object" && address ? address.port : port;
  const urlHost = isWildcardHost(host) ? "127.0.0.1" : host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;

  if (isWildcardHost(host) && allowedHosts.every((h) => LOOPBACK_HOSTS.includes(h))) {
    console.error(`提示：监听 ${host} 但未设置 MCP_ALLOWED_HOSTS，只接受 Host 为 ${allowedHosts.join(",")} 的请求`);
  }

  let closed = false;
  return {
    host,
    port: actualPort,
    url: `http://${urlHost}:${actualPort}${MCP_PATH}`,
    httpServer,
    gatewayManager,
    canvasHub,
    sessionCount: () => sessions.size,
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      clearInterval(sweepTimer);
      canvasHub.close();
      await Promise.all([...sessions.values()].map(closeSession));
      sessions.clear();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
        httpServer.closeAllConnections();
      });
      if (ownsManager) {
        try {
          await gatewayManager.disconnect();
        } catch {
          // 忽略断开错误
        }
      }
    },
  };
}
