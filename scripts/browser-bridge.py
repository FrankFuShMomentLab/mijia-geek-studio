#!/usr/bin/env python3
"""
[LEGACY / ARCHIVED] Mijia Geek Studio - opencli Chrome Canvas Bridge

Note: This script has been superseded by the Chrome MV3 extension in `extension/`
paired with the local HTTP `/canvas/*` long-polling bus (`src/mcp/canvasBridge.ts`).
It is retained solely for reference and fallback debugging.

Safely inspects, switches rules on, and reads unsaved drafts from an open
Mi Home Automation Geek Edition tab in Chrome WITHOUT ever pressing F5/reload
(preserving the browser's single-use 6-digit login session).
"""

from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
from typing import Any


SESSION_NAME = "mijia-studio"


def resolve_opencli() -> str:
    bin_path = shutil.which("opencli")
    if not bin_path:
        raise RuntimeError("opencli executable not found in PATH")
    return bin_path


def run_opencli(args: list[str], timeout: int = 15) -> dict[str, Any]:
    cmd = [resolve_opencli(), *args]
    env = {**os.environ, "NO_UPDATE_NOTIFIER": "1", "npm_config_update_notifier": "false"}
    proc = subprocess.run(
        cmd,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=timeout,
        env=env,
    )
    raw = (proc.stdout or "").strip()
    idx = raw.find("{")
    if idx >= 0:
        try:
            return json.loads(raw[idx:])
        except json.JSONDecodeError:
            pass
    if proc.returncode != 0:
        err = (proc.stderr or raw or f"exit {proc.returncode}").strip()
        raise RuntimeError(err)
    return {"ok": True, "raw": raw}


def find_mijia_tab(gateway_host: str) -> dict[str, Any] | None:
    res = run_opencli(["browser", "chrome", "call", "tabs.query", "[{}]"])
    tabs = res.get("data") or []
    for tab in tabs:
        url = str(tab.get("url") or "")
        title = str(tab.get("title") or "")
        if (gateway_host and gateway_host in url) or "米家自动化极客版" in title:
            return tab
    return None


def collapse_js(js: str) -> str:
    """Flatten multi-line JS into one line so Windows opencli.cmd never truncates args at newlines."""
    return " ".join(line.strip() for line in js.splitlines() if line.strip())


def eval_in_tab(tab: dict[str, Any], js_expr: str) -> Any:
    tab_id = int(tab["id"])
    window_id = tab.get("windowId")
    try:
        run_opencli(["browser", "unbind", "--session", SESSION_NAME])
    except Exception:
        pass
    if window_id is not None:
        run_opencli(["browser", "chrome", "call", "windows.update", json.dumps([int(window_id), {"focused": True}])])
    run_opencli(["browser", "chrome", "call", "tabs.update", json.dumps([tab_id, {"active": True}])])
    bound = False
    try:
        bind_res = run_opencli(["browser", "bind", "--session", SESSION_NAME])
        bound = True
        bound_tab_id = ((bind_res.get("data") or {}).get("identity") or {}).get("tabId")
        if bound_tab_id is not None and int(bound_tab_id) != tab_id:
            raise RuntimeError(f"opencli bind attached to wrong tab {bound_tab_id} instead of {tab_id}")
        res = run_opencli(["browser", "eval", "--session", SESSION_NAME, collapse_js(js_expr)])
        if not res.get("ok"):
            err = res.get("error") or {}
            raise RuntimeError(err.get("message") or json.dumps(res, ensure_ascii=False))
        data = res.get("data")
        if isinstance(data, str):
            try:
                return json.loads(data)
            except json.JSONDecodeError:
                return data
        return data
    finally:
        if bound:
            try:
                run_opencli(["browser", "unbind", "--session", SESSION_NAME])
            except Exception:
                pass


FIBER_FINDER_BODY = r"""
  const findTools = () => {
    const app = document.getElementById("app");
    if (!app) return {};
    const key = Object.keys(app).find((k) => k.startsWith("__reactContainer$") || k.startsWith("_reactRootContainer"));
    const root = key ? app[key] : null;
    if (!root) return {};
    const visited = new WeakSet();
    const queue = [root];
    let graphTool = null;
    let kd = null;
    let steps = 0;
    const scanObj = (obj) => {
      if (!obj || typeof obj !== "object" || steps > 25000) return;
      if (visited.has(obj)) return;
      visited.add(obj);
      steps++;
      if (!graphTool && obj._graphMap instanceof Map && Array.isArray(obj.tempRules)) {
        graphTool = obj;
      }
      if (!kd && typeof obj.getRuleConfigList === "function" && typeof obj.getRuleContent === "function") {
        kd = obj;
      }
      if (graphTool && kd) return;
      if (obj instanceof Element || obj instanceof Window || obj instanceof Document) return;
      for (const k of Object.keys(obj)) {
        if (k === "return" || k === "stateNode" || k === "_owner") continue;
        try {
          const v = obj[k];
          if (v && typeof v === "object") queue.push(v);
        } catch {}
      }
    };
    while (queue.length > 0 && steps < 25000 && !(graphTool && kd)) {
      scanObj(queue.shift());
    }
    return { graphTool, kd };
  };
"""


def cmd_status(gateway_host: str, deep: bool) -> dict[str, Any]:
    tab = find_mijia_tab(gateway_host)
    if not tab:
        return {
            "ok": True,
            "open": False,
            "message": f"Chrome 当前未打开米家自动化极客版页面（{gateway_host}）",
        }

    url = str(tab.get("url") or "")
    m = re.search(r"#/graph/(\d+)", url)
    active_rule_id = m.group(1) if m else None
    out: dict[str, Any] = {
        "ok": True,
        "open": True,
        "tabId": tab.get("id"),
        "url": url,
        "title": tab.get("title"),
    }
    if active_rule_id:
        out["activeRuleId"] = active_rule_id

    # Only attach/eval when explicitly requested OR tab is already active so we don't steal user focus unexpectedly
    if deep or tab.get("active"):
        js = "(() => {\n" + FIBER_FINDER_BODY + r"""
  const { graphTool } = findTools();
  const bodyText = (document.body && document.body.innerText) || "";
  const needsLogin = bodyText.includes("登录码") || Boolean(document.querySelector("input[maxlength='6']"));
  let activeRuleName = "";
  let hasUnsavedChanges = false;
  if (graphTool) {
    const cur = (graphTool.rules || []).find((r) => String(r.id) === String(graphTool.id));
    activeRuleName = (cur && cur.userData && cur.userData.name) || "";
    hasUnsavedChanges = Array.isArray(graphTool.tempRules) && graphTool.tempRules.some((t) => String(t.id) === String(graphTool.id));
  }
  return {
    loggedIn: !needsLogin && Boolean(document.getElementById("ruleList") || graphTool),
    activeRuleId: (graphTool && graphTool.id ? String(graphTool.id) : null),
    activeRuleName,
    hasUnsavedChanges
  };
})()
"""
        try:
            info = eval_in_tab(tab, js)
            if isinstance(info, dict):
                if info.get("activeRuleId") and not out.get("activeRuleId"):
                    out["activeRuleId"] = str(info["activeRuleId"])
                if info.get("activeRuleName"):
                    out["activeRuleName"] = info["activeRuleName"]
                if "loggedIn" in info:
                    out["loggedIn"] = bool(info["loggedIn"])
                    if not out["loggedIn"]:
                        out["message"] = "Chrome 网页端当前停留在登录页，需浏览器内输入网页登录码后才可同步画布"
                if "hasUnsavedChanges" in info:
                    out["hasUnsavedChanges"] = bool(info["hasUnsavedChanges"])
        except Exception as exc:
            out["message"] = f"已检测到极客版标签页，深度检查跳过: {exc}"

    return out


def cmd_focus_rule(gateway_host: str, rule_id: str | None, rule_name: str | None) -> dict[str, Any]:
    tab = find_mijia_tab(gateway_host)
    if not tab:
        return {
            "ok": True,
            "open": False,
            "message": "Chrome 当前未打开米家自动化极客版页面，跳过前台画布同步（规则已写入网关）",
        }

    async_js = "(async () => {\n" + FIBER_FINDER_BODY + f"""
  const targetId = {json.dumps(rule_id or "")};
  const targetName = {json.dumps(rule_name or "")};
  const {{ graphTool, kd }} = findTools();
  let resolvedId = targetId;
  if (kd && typeof kd.getRuleConfigList === "function") {{
    try {{
      const list = await kd.getRuleConfigList();
      if (graphTool) graphTool.rules = list;
      if (!resolvedId && targetName) {{
        const matched = list.find((r) => r && r.userData && r.userData.name === targetName);
        if (matched) resolvedId = String(matched.id);
      }}
    }} catch {{}}
  }}
  if (graphTool && resolvedId && graphTool._graphMap instanceof Map) {{
    graphTool._graphMap.delete(resolvedId);
    graphTool._graphMap.delete(Number(resolvedId));
  }}
  if (resolvedId) {{
    const targetHash = "#/graph/" + resolvedId;
    const idx = ((window.history.state && window.history.state.idx) || 0) + 1;
    const st = {{ usr: null, key: Math.random().toString(36).slice(2, 10), idx }};
    try {{
      window.history.pushState(st, "", targetHash);
    }} catch {{
      window.location.hash = targetHash;
    }}
    window.dispatchEvent(new PopStateEvent("popstate", {{ state: st }}));
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    return {{ switched: true, ruleId: resolvedId, mode: "hash_router_no_reload" }};
  }}
  if (targetName) {{
    const items = Array.from(document.querySelectorAll("#ruleList *"));
    const matchEl = items.find((el) => el.children.length === 0 && (el.textContent || "").trim() === targetName);
    if (matchEl && typeof matchEl.click === "function") {{
      matchEl.click();
      return {{ switched: true, ruleName: targetName, mode: "sidebar_click" }};
    }}
  }}
  return {{ switched: false, reason: "未找到匹配的规则 ID 或侧边栏条目" }};
}})()
"""
    res = eval_in_tab(tab, async_js)
    return {
        "ok": True,
        "open": True,
        "tabId": tab.get("id"),
        "url": tab.get("url"),
        "actionResult": res,
        "message": "已通过前端路由免刷新同步画布视图" if isinstance(res, dict) and res.get("switched") else "已激活极客版标签页，请在左侧列表点选目标规则查看",
    }


def cmd_read_draft(gateway_host: str) -> dict[str, Any]:
    tab = find_mijia_tab(gateway_host)
    if not tab:
        return {
            "ok": True,
            "open": False,
            "message": "Chrome 当前未打开米家自动化极客版页面",
        }
    js = "(() => {\n" + FIBER_FINDER_BODY + r"""
  const { graphTool } = findTools();
  if (!graphTool) return { found: false, reason: "未找到运行中的前端 graphTool 状态" };
  const id = graphTool.id ? String(graphTool.id) : "";
  const activeGraph = graphTool.graph || (graphTool._graphMap && (graphTool._graphMap.get(id) || graphTool._graphMap.get(Number(id)))) || null;
  const curRule = (graphTool.rules || []).find((r) => String(r.id) === id);
  return {
    found: true,
    activeRuleId: id,
    activeRuleName: (curRule && curRule.userData && curRule.userData.name) || "",
    tempRuleIds: Array.isArray(graphTool.tempRules) ? graphTool.tempRules.map((t) => String(t.id)) : [],
    graph: activeGraph,
  };
})()
"""
    res = eval_in_tab(tab, js)
    return {
        "ok": True,
        "open": True,
        "tabId": tab.get("id"),
        "draft": res,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Chrome Mijia Geek Canvas Bridge")
    parser.add_argument("action", choices=["status", "focus-rule", "read-draft"])
    parser.add_argument("--gateway-host", default=os.environ.get("GATEWAY_HOST", ""))
    parser.add_argument("--id", default="")
    parser.add_argument("--name", default="")
    parser.add_argument("--deep", action="store_true")
    args = parser.parse_args()

    try:
        if args.action == "status":
            result = cmd_status(args.gateway_host, args.deep)
        elif args.action == "focus-rule":
            result = cmd_focus_rule(args.gateway_host, args.id or None, args.name or None)
        else:
            result = cmd_read_draft(args.gateway_host)
        print(json.dumps(result, ensure_ascii=False))
        return 0
    except Exception as exc:
        print(json.dumps({"ok": False, "open": False, "message": str(exc)}, ensure_ascii=False))
        return 1


if __name__ == "__main__":
    sys.exit(main())
