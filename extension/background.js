/**
 * Mijia Geek Studio Canvas Sync - Background Service Worker (MV3)
 *
 * 职责：
 * - 代理扩展内容脚本与本地 MCP HTTP 服务（127.0.0.1:3790/canvas/*）之间的通信，绕过内网 HTTP 页面的 PNA/CORS 限制。
 * - 绝不新开窗口、绝不切换标签页或抢占窗口焦点。
 */

const BRIDGE_BASE_URL = "http://127.0.0.1:3790";
const EXT_VERSION = chrome.runtime.getManifest().version;

/** 每个 tabId 当前进行中的长轮询控制器，避免重连时重复挂起 */
const tabPollControllers = new Map();

function extractHost(url) {
  if (!url) return undefined;
  try {
    return new URL(url).hostname || undefined;
  } catch {
    return undefined;
  }
}

async function fetchJson(url, options = {}, timeoutMs = 30000) {
  const controller = new AbortController();
  const externalSignal = options.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) controller.abort();
    else externalSignal.addEventListener("abort", onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
    });
    if (!res.ok) {
      return { ok: false, status: res.status };
    }
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      aborted: err && err.name === "AbortError",
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) externalSignal.removeEventListener("abort", onExternalAbort);
  }
}

async function handleCanvasPoll(message, sender) {
  const tabId = sender.tab && typeof sender.tab.id === "number" ? sender.tab.id : undefined;
  const tabUrl = (message.state && message.state.url) || (sender.tab && sender.tab.url) || undefined;
  const tabTitle = (message.state && message.state.title) || (sender.tab && sender.tab.title) || undefined;
  const gatewayHost = extractHost(tabUrl);

  if (tabId !== undefined) {
    const prev = tabPollControllers.get(tabId);
    if (prev) prev.abort();
  }
  const controller = new AbortController();
  if (tabId !== undefined) {
    tabPollControllers.set(tabId, controller);
  }

  try {
    const state = message.state || {};
    const hbRes = await fetchJson(
      `${BRIDGE_BASE_URL}/canvas/heartbeat`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tabId,
          url: tabUrl,
          title: tabTitle,
          gatewayHost,
          loggedIn: state.loggedIn,
          activeRuleId: state.activeRuleId ?? null,
          activeRuleName: state.activeRuleName || "",
          hasUnsavedChanges: Boolean(state.hasUnsavedChanges),
          extensionVersion: EXT_VERSION,
        }),
        signal: controller.signal,
      },
      4000
    );

    if (!hbRes.ok) {
      return { ok: false, offline: true, aborted: Boolean(hbRes.aborted) };
    }

    const qs = new URLSearchParams({ waitMs: "25000" });
    if (gatewayHost) qs.set("gatewayHost", gatewayHost);

    const pollRes = await fetchJson(
      `${BRIDGE_BASE_URL}/canvas/poll?${qs.toString()}`,
      { method: "GET", signal: controller.signal },
      30000
    );

    if (!pollRes.ok) {
      return { ok: false, offline: !pollRes.aborted, aborted: Boolean(pollRes.aborted) };
    }

    return {
      ok: true,
      command: (pollRes.data && pollRes.data.command) || null,
    };
  } finally {
    if (tabId !== undefined && tabPollControllers.get(tabId) === controller) {
      tabPollControllers.delete(tabId);
    }
  }
}

async function handleCanvasResult(message, sender) {
  const result = message.result || {};
  const tabId = sender.tab && typeof sender.tab.id === "number" ? sender.tab.id : undefined;
  const tabUrl = (sender.tab && sender.tab.url) || undefined;
  const tabTitle = (sender.tab && sender.tab.title) || undefined;
  const gatewayHost = extractHost(tabUrl);

  const res = await fetchJson(
    `${BRIDGE_BASE_URL}/canvas/result`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ...result,
        tabId,
        url: result.url || tabUrl,
        title: result.title || tabTitle,
        gatewayHost,
      }),
    },
    5000
  );
  return { ok: Boolean(res.ok) };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== "object") return false;

  if (message.type === "CANVAS_POLL") {
    handleCanvasPoll(message, sender)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false, offline: true }));
    return true;
  }

  if (message.type === "CANVAS_RESULT") {
    handleCanvasResult(message, sender)
      .then(sendResponse)
      .catch(() => sendResponse({ ok: false }));
    return true;
  }

  return false;
});
