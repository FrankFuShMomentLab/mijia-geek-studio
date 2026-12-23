/**
 * Mijia Geek Studio Canvas Sync - ISOLATED World Relay
 *
 * 仅在确认当前标签页为「米家自动化极客版」后激活：
 * - 循环向 Background SW 发送 CANVAS_POLL（附带当前页面心跳状态）
 * - 收到 MCP 下发指令后通过 window.postMessage 转发给 content-main.js 执行并回传结果
 * - MCP 重启/离线时自动静默退避重连（2s -> 5s -> 10s），不刷爆控制台
 */

(() => {
  if (window.__MIJIA_GEEK_CANVAS_RELAY_LOADED__) return;
  window.__MIJIA_GEEK_CANVAS_RELAY_LOADED__ = true;

  const RELAY_SOURCE = "mijia-canvas-relay";
  const MAIN_SOURCE = "mijia-canvas-main";

  let stopped = false;
  let seq = 0;
  const pendingMainRequests = new Map();

  function isMijiaGeekPage() {
    if ((document.title || "").includes("米家自动化极客版")) return true;
    if (document.getElementById("ruleList")) return true;
    if (document.querySelector('link[href*="mijia-tob/common/ai-config"]')) return true;
    const text = (document.body && document.body.innerText) || "";
    return text.includes("自动化极客版");
  }

  function runtimeAvailable() {
    try {
      return Boolean(chrome && chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve) => {
      if (!runtimeAvailable()) {
        stopped = true;
        resolve({ ok: false, invalidated: true });
        return;
      }
      try {
        chrome.runtime.sendMessage(message, (reply) => {
          const err = chrome.runtime.lastError;
          if (err) {
            const msg = String(err.message || "");
            if (msg.includes("Extension context invalidated")) {
              stopped = true;
            }
            resolve({ ok: false, offline: true, error: msg });
            return;
          }
          resolve(reply || { ok: false, offline: true });
        });
      } catch {
        stopped = true;
        resolve({ ok: false, invalidated: true });
      }
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || typeof msg !== "object" || msg.source !== MAIN_SOURCE || msg.type !== "CANVAS_RESULT") {
      return;
    }
    const waiter = pendingMainRequests.get(msg.commandId);
    if (!waiter) return;
    clearTimeout(waiter.timer);
    pendingMainRequests.delete(msg.commandId);
    waiter.resolve(msg);
  });

  function callMainWorld(command, timeoutMs = 6000) {
    const commandId = command.commandId || `local-${++seq}`;
    const payloadCmd = { ...command, commandId };
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingMainRequests.delete(commandId);
        resolve({
          commandId,
          ok: false,
          error: `MAIN world 执行 ${command.action} 超时（${timeoutMs}ms）`,
        });
      }, timeoutMs);

      pendingMainRequests.set(commandId, { resolve, timer });
      window.postMessage(
        {
          source: RELAY_SOURCE,
          type: "CANVAS_COMMAND",
          command: payloadCmd,
        },
        window.location.origin
      );
    });
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  async function waitForGeekPageMount(maxWaitMs = 4000) {
    const deadline = Date.now() + maxWaitMs;
    while (!stopped && Date.now() < deadline) {
      if (isMijiaGeekPage()) return true;
      await sleep(400);
    }
    return isMijiaGeekPage();
  }

  async function pollLoop() {
    const matched = await waitForGeekPageMount();
    if (!matched || stopped) return;

    let backoffMs = 2000;

    while (!stopped && runtimeAvailable()) {
      const stateReply = await callMainWorld({ action: "status" }, 2500);
      const state = stateReply.ok && stateReply.data ? stateReply.data : {
        url: window.location.href,
        title: document.title || "",
      };

      const pollReply = await sendRuntimeMessage({ type: "CANVAS_POLL", state });
      if (stopped || pollReply.invalidated) break;

      if (!pollReply.ok) {
        await sleep(pollReply.aborted ? 300 : backoffMs);
        if (!pollReply.aborted) {
          backoffMs = Math.min(10000, Math.round(backoffMs * 1.8));
        }
        continue;
      }

      backoffMs = 2000;

      if (pollReply.command) {
        const cmd = pollReply.command;
        const timeoutMs = cmd.action === "focus_rule" ? 7500 : 4500;
        const execResult = await callMainWorld(cmd, timeoutMs);
        await sendRuntimeMessage({
          type: "CANVAS_RESULT",
          result: {
            commandId: cmd.commandId,
            ok: execResult.ok !== false,
            data: execResult.data,
            error: execResult.error,
          },
        });
      }
    }
  }

  window.addEventListener("pagehide", () => {
    stopped = true;
    for (const waiter of pendingMainRequests.values()) {
      clearTimeout(waiter.timer);
    }
    pendingMainRequests.clear();
  });

  void pollLoop();
})();
