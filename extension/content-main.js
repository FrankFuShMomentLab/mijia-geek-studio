/**
 * Mijia Geek Studio Canvas Sync - MAIN World Script
 *
 * 运行在极客版页面主上下文中：
 * - 优先直接读取 window.editor.graphTool 与 webpack 模块缓存中的 kd，避免首页 #/ 时 Fiber 扫描不到；
 * - 切换画布时强制刷新规则列表、破除 setGraphConfig 同 ID 短路、按需显式调用 setGraphConfig + window.update(true)；
 * - 切换后轮询校验 .graph DOM、graphTool.id 与 graphTool.graph，杜绝改完地址栏就假报成功。
 */

(() => {
  if (window.__MIJIA_GEEK_CANVAS_MAIN_LOADED__) return;
  window.__MIJIA_GEEK_CANVAS_MAIN_LOADED__ = true;

  const RELAY_SOURCE = "mijia-canvas-relay";
  const MAIN_SOURCE = "mijia-canvas-main";

  let cachedKd = null;

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function isMijiaGeekPage() {
    if ((document.title || "").includes("米家自动化极客版")) return true;
    if (document.getElementById("ruleList")) return true;
    if (document.querySelector('link[href*="mijia-tob/common/ai-config"]')) return true;
    const text = (document.body && document.body.innerText) || "";
    return text.includes("自动化极客版");
  }

  function isKdCandidate(obj) {
    return Boolean(
      obj &&
        typeof obj === "object" &&
        typeof obj.getRuleConfigList === "function" &&
        typeof obj.getRuleContent === "function"
    );
  }

  function isGraphToolCandidate(obj) {
    return Boolean(
      obj &&
        typeof obj === "object" &&
        obj._graphMap instanceof Map &&
        Array.isArray(obj.tempRules)
    );
  }

  /**
   * 通过 webpack 5 chunk 数组读取已加载模块缓存，O(N_modules) 精准定位 kd。
   */
  function findKdFromWebpack() {
    if (isKdCandidate(cachedKd)) return cachedKd;
    try {
      const chunkArr = self.webpackChunkai_config;
      if (!Array.isArray(chunkArr)) return null;
      let wpRequire = null;
      const probeId =
        "__mijia_geek_probe_" + Date.now() + "_" + Math.random().toString(36).slice(2, 7);
      chunkArr.push([
        [probeId],
        {},
        (req) => {
          wpRequire = req;
        },
      ]);
      if (!wpRequire || !wpRequire.c || typeof wpRequire.c !== "object") return null;

      for (const mod of Object.values(wpRequire.c)) {
        const exp = mod && mod.exports;
        if (!exp || typeof exp !== "object") continue;
        if (isKdCandidate(exp)) {
          cachedKd = exp;
          return cachedKd;
        }
        let keys;
        try {
          keys = Object.keys(exp);
        } catch {
          continue;
        }
        for (const k of keys) {
          try {
            const v = exp[k];
            if (isKdCandidate(v)) {
              cachedKd = v;
              return cachedKd;
            }
          } catch {}
        }
      }
    } catch {}
    return null;
  }

  /**
   * 沿 #app 的 React Fiber 树扫描定位 graphTool / kd / 首页 updateRuleList 回调。
   */
  function scanFiber(options = {}) {
    const needGraphTool = Boolean(options.needGraphTool);
    const needKd = Boolean(options.needKd);
    const needUpdateRuleList = Boolean(options.needUpdateRuleList);

    const app = document.getElementById("app");
    if (!app) return {};
    const key = Object.keys(app).find(
      (k) => k.startsWith("__reactContainer$") || k.startsWith("_reactRootContainer")
    );
    const root = key ? app[key] : null;
    if (!root) return {};

    const visited = new WeakSet();
    const queue = [root];
    let graphTool = null;
    let kd = null;
    let updateRuleList = null;
    let steps = 0;

    const done = () =>
      (!needGraphTool || Boolean(graphTool)) &&
      (!needKd || Boolean(kd)) &&
      (!needUpdateRuleList || Boolean(updateRuleList));

    while (queue.length > 0 && steps < 25000 && !done()) {
      const obj = queue.shift();
      if (!obj || typeof obj !== "object") continue;
      if (visited.has(obj)) continue;
      visited.add(obj);
      steps++;

      if (needGraphTool && !graphTool && isGraphToolCandidate(obj)) {
        graphTool = obj;
      }
      if (needKd && !kd && isKdCandidate(obj)) {
        kd = obj;
      }
      if (
        needUpdateRuleList &&
        !updateRuleList &&
        obj.memoizedProps &&
        typeof obj.memoizedProps.updateRuleList === "function"
      ) {
        updateRuleList = obj.memoizedProps.updateRuleList;
      }
      if (done()) break;
      if (obj instanceof Element || obj instanceof Window || obj instanceof Document) continue;

      let keys;
      try {
        keys = Object.keys(obj);
      } catch {
        continue;
      }
      for (const k of keys) {
        if (k === "return" || k === "stateNode" || k === "_owner") continue;
        try {
          const v = obj[k];
          if (v && typeof v === "object") queue.push(v);
        } catch {}
      }
    }

    if (kd) cachedKd = kd;
    return { graphTool, kd, updateRuleList };
  }

  function getGraphTool() {
    const direct = window.editor && window.editor.graphTool;
    if (isGraphToolCandidate(direct)) return direct;
    return scanFiber({ needGraphTool: true }).graphTool || null;
  }

  function getKd() {
    const fromWp = findKdFromWebpack();
    if (fromWp) return fromWp;
    return scanFiber({ needKd: true }).kd || null;
  }

  function findUpdateRuleList() {
    if (!document.getElementById("ruleList")) return null;
    return scanFiber({ needUpdateRuleList: true }).updateRuleList || null;
  }

  function getStatusPayload() {
    const graphTool = getGraphTool();
    const bodyText = (document.body && document.body.innerText) || "";
    const needsLogin =
      bodyText.includes("登录码") || Boolean(document.querySelector("input[maxlength='6']"));

    const hasGraphDom = Boolean(document.querySelector(".graph"));
    const loggedIn =
      !needsLogin &&
      Boolean(
        document.getElementById("ruleList") ||
          hasGraphDom ||
          document.querySelector(".common-page")
      );

    const urlMatch = /#\/graph\/(\d+)/.exec(window.location.href || "");
    const hashId = urlMatch ? urlMatch[1] : null;
    const onGraphPage = loggedIn && (Boolean(hashId) || hasGraphDom);

    let activeRuleId = null;
    let activeRuleName = "";
    let hasUnsavedChanges = false;

    if (onGraphPage) {
      const loadedId =
        graphTool && graphTool.graph && graphTool.graph.id
          ? String(graphTool.graph.id)
          : null;
      const toolId = graphTool && graphTool.id ? String(graphTool.id) : null;
      activeRuleId = loadedId || toolId || hashId || null;

      if (graphTool && activeRuleId) {
        const cur =
          (graphTool.graph && String(graphTool.graph.id) === activeRuleId
            ? graphTool.graph
            : null) ||
          (graphTool.rules || []).find((r) => r && String(r.id) === activeRuleId) ||
          (graphTool.tempRules || []).find((r) => r && String(r.id) === activeRuleId);
        activeRuleName = (cur && cur.userData && cur.userData.name) || "";
        hasUnsavedChanges =
          Array.isArray(graphTool.tempRules) &&
          graphTool.tempRules.some((t) => t && String(t.id) === activeRuleId);
      }
    }

    return {
      isGeekPage: isMijiaGeekPage(),
      url: window.location.href,
      title: document.title || "",
      loggedIn,
      activeRuleId,
      activeRuleName,
      hasUnsavedChanges,
    };
  }

  function isGraphReady(graphTool, targetIdStr) {
    if (!graphTool || !targetIdStr) return false;
    if (!document.querySelector(".graph")) return false;
    if (String(graphTool.id) !== targetIdStr) return false;
    if (!graphTool.graph || String(graphTool.graph.id) !== targetIdStr) return false;
    const mapHas =
      graphTool._graphMap instanceof Map &&
      (graphTool._graphMap.has(targetIdStr) || graphTool._graphMap.has(Number(targetIdStr)));
    const editorHasData = Boolean(window.editor && Array.isArray(window.editor.data));
    return mapHas || editorHasData;
  }

  function navigateHash(targetHash) {
    const prevUrl = window.location.href;
    const idx = ((window.history.state && window.history.state.idx) || 0) + 1;
    const st = { usr: null, key: Math.random().toString(36).slice(2, 10), idx };
    try {
      window.history.pushState(st, "", targetHash);
    } catch {
      window.location.hash = targetHash;
    }
    window.dispatchEvent(new PopStateEvent("popstate", { state: st }));
    try {
      window.dispatchEvent(
        new HashChangeEvent("hashchange", { oldURL: prevUrl, newURL: window.location.href })
      );
    } catch {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    }
  }

  async function focusRulePayload(cmd) {
    const targetId = cmd.id ? String(cmd.id) : "";
    const targetName = cmd.name ? String(cmd.name) : "";
    const initialStatus = getStatusPayload();

    if (!initialStatus.loggedIn) {
      return {
        ...initialStatus,
        switched: false,
        reason: "极客版网页尚未登录，请先在浏览器输入 6 位登录码",
      };
    }

    let graphTool = getGraphTool();
    const kd = getKd();
    const updateRuleList = findUpdateRuleList();

    let latestList = null;
    let matchedRule = null;
    let resolvedId = targetId || "";
    let resolvedIdStr = targetId || "";

    if (kd && typeof kd.getRuleConfigList === "function") {
      try {
        const list = await kd.getRuleConfigList();
        if (Array.isArray(list)) {
          list.forEach((r) => {
            if (!r) return;
            if (!r.userData || typeof r.userData !== "object") r.userData = {};
            r.userData.name = r.userData.name || "";
          });
          latestList = list;
          if (graphTool) {
            graphTool.rules = list;
          }
          if (targetId) {
            matchedRule = list.find((r) => r && String(r.id) === targetId) || null;
          }
          if (!matchedRule && targetName) {
            matchedRule =
              list.find((r) => r && r.userData && r.userData.name === targetName) || null;
          }
          if (matchedRule) {
            resolvedId = matchedRule.id;
            resolvedIdStr = String(matchedRule.id);
          }
        }
      } catch {}
    }

    if (typeof updateRuleList === "function") {
      try {
        updateRuleList();
      } catch {}
    }

    if (latestList && !matchedRule) {
      return {
        ...getStatusPayload(),
        switched: false,
        reason: `网关最新规则列表（共 ${latestList.length} 条）中未找到目标规则（id=${targetId || "-"}, name=${targetName || "-"}）`,
      };
    }

    if (!resolvedIdStr) {
      if (targetName) {
        const items = Array.from(document.querySelectorAll("#ruleList *"));
        const matchEl = items.find(
          (el) => el.children.length === 0 && (el.textContent || "").trim() === targetName
        );
        if (matchEl && typeof matchEl.click === "function") {
          matchEl.click();
          await sleep(400);
          const afterClick = getStatusPayload();
          return {
            ...afterClick,
            switched: Boolean(afterClick.activeRuleId && document.querySelector(".graph")),
            ruleName: targetName,
            mode: "sidebar_click",
          };
        }
      }
      return {
        ...getStatusPayload(),
        switched: false,
        reason: "未找到匹配的规则 ID 或侧边栏条目",
      };
    }

    if (graphTool) {
      const hasTempEdit =
        Array.isArray(graphTool.tempRules) &&
        graphTool.tempRules.some((t) => t && String(t.id) === resolvedIdStr);
      if (!hasTempEdit && graphTool._graphMap instanceof Map) {
        graphTool._graphMap.delete(resolvedId);
        graphTool._graphMap.delete(resolvedIdStr);
        graphTool._graphMap.delete(Number(resolvedIdStr));
      }
      if (String(graphTool.id) === resolvedIdStr) {
        graphTool.id = 0;
      }
    }

    const targetHash = "#/graph/" + resolvedIdStr;
    navigateHash(targetHash);

    // 等待 React Router 挂载画布组件 Hh 并尝试首轮加载
    let waitDeadline = Date.now() + 350;
    while (Date.now() < waitDeadline) {
      graphTool = getGraphTool();
      if (isGraphReady(graphTool, resolvedIdStr)) break;
      await sleep(50);
    }

    graphTool = getGraphTool();
    let forcedReload = false;

    if (graphTool && !isGraphReady(graphTool, resolvedIdStr)) {
      forcedReload = true;
      if (Array.isArray(latestList)) {
        graphTool.rules = latestList;
      }
      graphTool.id = 0;
      if (typeof graphTool.setGraphConfig === "function") {
        try {
          await graphTool.setGraphConfig(resolvedId);
        } catch {}
      }
      if (typeof window.update === "function") {
        try {
          window.update(true);
        } catch {}
      }
    }

    // 最终验收轮询（最多 1500ms），必须真正在画布中渲染出目标规则才返回 switched: true
    let verified = false;
    const verifyDeadline = Date.now() + 1500;
    while (Date.now() < verifyDeadline) {
      graphTool = getGraphTool();
      if (isGraphReady(graphTool, resolvedIdStr)) {
        verified = true;
        break;
      }
      await sleep(100);
    }

    if (verified && typeof window.update === "function") {
      try {
        window.update(true);
      } catch {}
    }

    const finalStatus = getStatusPayload();
    const resolvedName =
      (matchedRule && matchedRule.userData && matchedRule.userData.name) ||
      finalStatus.activeRuleName ||
      targetName ||
      undefined;

    if (verified) {
      return {
        ...finalStatus,
        switched: true,
        ruleId: resolvedIdStr,
        ruleName: resolvedName,
        nodeCount:
          window.editor && Array.isArray(window.editor.data)
            ? window.editor.data.length
            : undefined,
        mode: forcedReload ? "router_plus_setGraphConfig" : "hash_router_verified",
      };
    }

    return {
      ...finalStatus,
      switched: false,
      ruleId: resolvedIdStr,
      ruleName: resolvedName,
      reason: "已跳转画布路由，但前端未完成目标规则加载渲染（请确认网页登录态未过期）",
      diagnostics: {
        hasGraphTool: Boolean(graphTool),
        hasKd: Boolean(kd),
        hasGraphDom: Boolean(document.querySelector(".graph")),
        graphToolId: graphTool ? String(graphTool.id || "") : "",
        graphObjId:
          graphTool && graphTool.graph ? String(graphTool.graph.id || "") : "",
        ruleInList: Boolean(matchedRule),
      },
    };
  }

  function readDraftPayload() {
    const graphTool = getGraphTool();
    if (!graphTool) {
      return {
        found: false,
        reason: "未找到运行中的前端 graphTool 状态（请确认极客版网页已登录）",
      };
    }
    const id = graphTool.id ? String(graphTool.id) : "";
    const activeGraph =
      graphTool.graph ||
      (graphTool._graphMap &&
        (graphTool._graphMap.get(id) || graphTool._graphMap.get(Number(id)))) ||
      null;
    const curRule = (graphTool.rules || []).find((r) => r && String(r.id) === id);
    return {
      found: true,
      activeRuleId: id,
      activeRuleName: (curRule && curRule.userData && curRule.userData.name) || "",
      tempRuleIds: Array.isArray(graphTool.tempRules)
        ? graphTool.tempRules.map((t) => String(t.id))
        : [],
      graph: activeGraph,
    };
  }

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (
      !msg ||
      typeof msg !== "object" ||
      msg.source !== RELAY_SOURCE ||
      msg.type !== "CANVAS_COMMAND"
    ) {
      return;
    }

    const cmd = msg.command;
    if (!cmd || !cmd.commandId) return;

    try {
      let data;
      if (cmd.action === "status") {
        data = getStatusPayload();
      } else if (cmd.action === "focus_rule") {
        data = await focusRulePayload(cmd);
      } else if (cmd.action === "read_draft") {
        data = readDraftPayload();
      } else {
        throw new Error(`未知画布指令: ${cmd.action}`);
      }

      window.postMessage(
        {
          source: MAIN_SOURCE,
          type: "CANVAS_RESULT",
          commandId: cmd.commandId,
          ok: true,
          data,
        },
        window.location.origin
      );
    } catch (err) {
      window.postMessage(
        {
          source: MAIN_SOURCE,
          type: "CANVAS_RESULT",
          commandId: cmd.commandId,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        },
        window.location.origin
      );
    }
  });
})();
