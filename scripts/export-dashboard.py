#!/usr/bin/env python3
"""
Mijia Geek Studio - Home Device Ledger & Visual Card Dashboard Exporter

Connects to the local resident MCP daemon (http://127.0.0.1:3790/mcp),
fetches all real devices + MIoT Specs (populating data/miot-specs/),
snapshots all existing rules into backups/, and outputs:
  1. data/home-profile.yaml   (room & lighting group ledger + cloud-bridge hints)
  2. data/devices-preview.html (standalone offline visual card dashboard)
"""

from __future__ import annotations

import datetime
import html
import json
import os
import pathlib
import subprocess
import sys
from typing import Any


STUDIO_ROOT = pathlib.Path(__file__).resolve().parent.parent
RULES_CLI = STUDIO_ROOT / "scripts" / "rules.mjs"
DATA_DIR = STUDIO_ROOT / "data"
BACKUPS_DIR = STUDIO_ROOT / "backups"
MCP_URL = os.environ.get("OH_MY_SAGE_URL", "http://127.0.0.1:3790/mcp")


def call_mcp(tool_name: str, args: dict[str, Any]) -> Any:
    env = {**os.environ, "OH_MY_SAGE_URL": MCP_URL}
    proc = subprocess.run(
        ["node", str(RULES_CLI), "call", tool_name, json.dumps(args, ensure_ascii=False)],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        env=env,
        timeout=60,
    )
    if proc.returncode != 0:
        raise RuntimeError(f"{tool_name} failed: {(proc.stderr or proc.stdout).strip()}")
    raw = (proc.stdout or "").strip()
    idx = raw.find("{")
    if idx < 0:
        raise RuntimeError(f"{tool_name} returned non-JSON: {raw[:200]}")
    return json.loads(raw[idx:])


def classify_device(dev: dict[str, Any]) -> str:
    name = str(dev.get("name") or "")
    model = str(dev.get("model") or "")
    model_name = str(dev.get("modelName") or "")
    urn = str(dev.get("urn") or "")
    joined = f"{name} {model} {model_name} {urn}".lower()

    if ("灯组" in name or "group" in model.lower() or "lightgroup" in joined or "light-group" in joined) and (
        ":light:" in urn or "灯" in name or "light" in joined
    ):
        return "light_group"
    if ":device:light:" in urn or ":light:" in urn or any(
        k in name for k in ("灯", "灯带", "射灯", "筒灯", "吸顶灯", "台灯", "吊灯", "壁灯", "落地灯", "氛围灯", "格栅灯")
    ):
        return "light"
    if (
        ":sensor" in urn
        or "sensor" in model.lower()
        or any(k in name for k in ("传感器", "人体", "人在", "门窗", "温湿度", "光照", "水浸", "烟雾", "燃气", "存在"))
    ):
        return "sensor"
    if (
        ":switch:" in urn
        or ":remote-control:" in urn
        or "switch" in model.lower()
        or any(k in name for k in ("开关", "旋钮", "面板", "按键", "无线开关", "魔方"))
    ):
        return "switch"
    return "other"


def has_access(access: Any, flag: str) -> bool:
    if isinstance(access, str):
        return flag[0] in access
    if isinstance(access, list):
        return flag in access or flag[0] in access
    return False


def extract_lighting_caps(dev: dict[str, Any]) -> dict[str, Any]:
    props = dev.get("properties") or []
    caps: dict[str, Any] = {}
    for p in props:
        desc = str(p.get("desc") or "").lower()
        if not has_access(p.get("access"), "write"):
            continue
        siid = p.get("siid")
        piid = p.get("piid")
        siid_piid = f"{siid}/{piid}"
        if (
            (desc.endswith("-switch status") or desc.endswith("-on") or "light-switch" in desc or (siid == 2 and piid == 1))
            and p.get("dtype") == "bool"
            and "power" not in caps
        ):
            caps["power"] = siid_piid
        elif ("light-brightness" in desc or desc.endswith("-brightness") or "亮度" in desc) and "brightness" not in caps:
            caps["brightness"] = {"target": siid_piid, "range": p.get("range")}
        elif ("color-temperature" in desc or "color temperature" in desc or "色温" in desc) and "color_temp" not in caps:
            caps["color_temp"] = {"target": siid_piid, "range": p.get("range")}
        elif ("light-mode" in desc or desc.endswith("-mode") or "模式" in desc) and (p.get("list") or p.get("values")) and "mode" not in caps:
            caps["mode"] = {"target": siid_piid, "values": p.get("list") or p.get("values")}
    return caps


def is_xiaoai_bridge(dev: dict[str, Any]) -> bool:
    urn = str(dev.get("urn") or "").lower()
    actions = dev.get("actions") or []
    if (
        ":speaker:" in urn
        or ":control-panel:" in urn
        or "音箱" in str(dev.get("name") or "")
        or "小爱" in str(dev.get("name") or "")
        or "中控屏" in str(dev.get("modelName") or "")
        or "智能屏" in str(dev.get("name") or "")
    ):
        for a in actions:
            desc = str(a.get("desc") or "").lower()
            if "指令" in desc or "directive" in desc or "execute" in desc:
                return True
    return False


def yaml_escape(val: str) -> str:
    return json.dumps(val, ensure_ascii=False)


def render_yaml(
    devices: list[dict[str, Any]],
    rules: list[dict[str, Any]],
    variables: list[dict[str, Any]],
    usage_by_did: dict[str, list[str]],
) -> str:
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    rooms: dict[str, list[dict[str, Any]]] = {}
    light_groups: list[dict[str, Any]] = []
    xiaoai_bridges: list[dict[str, Any]] = []

    for d in devices:
        room = str(d.get("roomName") or "未分组")
        rooms.setdefault(room, []).append(d)
        if d["_category"] == "light_group":
            light_groups.append(d)
        if d.get("_xiaoai_bridge"):
            xiaoai_bridges.append(d)

    lines = [
        f"# Mijia Geek Studio 全屋设备与灯光台账",
        f"# 生成时间: {now}",
        f"# 说明: 修改规则时请先对照本文件真实 did / 灯组 / 属性量程，避免盲猜参数",
        "",
        "summary:",
        f"  total_devices: {len(devices)}",
        f"  light_groups: {len(light_groups)}",
        f"  single_lights: {sum(1 for d in devices if d['_category'] == 'light')}",
        f"  sensors: {sum(1 for d in devices if d['_category'] == 'sensor')}",
        f"  switches: {sum(1 for d in devices if d['_category'] == 'switch')}",
        f"  total_rules: {len(rules)}",
        f"  global_variables: {len(variables)}",
        "",
        "lighting_policy:",
        "  prefer_group_over_single_lamps: true",
        "  default_create_enable: false",
        "  presets:",
        "    daytime: { brightness_pct: 80, color_temp_k: 4500 }",
        "    evening: { brightness_pct: 50, color_temp_k: 3500 }",
        "    night_light: { brightness_pct: 10, color_temp_k: 2700 }",
        "",
        "light_groups:",
    ]
    if not light_groups:
        lines.append("  []")
    else:
        for lg in light_groups:
            caps = lg.get("_lighting_caps") or {}
            lines.append(f"  - did: {yaml_escape(str(lg['did']))}")
            lines.append(f"    name: {yaml_escape(str(lg.get('name') or ''))}")
            lines.append(f"    room: {yaml_escape(str(lg.get('roomName') or '未分组'))}")
            lines.append(f"    online: {str(bool(lg.get('online'))).lower()}")
            if caps:
                lines.append(f"    caps: {json.dumps(caps, ensure_ascii=False)}")

    lines.append("")
    lines.append("cloud_bridge_speakers:")
    if not xiaoai_bridges:
        lines.append("  []")
    else:
        for sp in xiaoai_bridges:
            lines.append(f"  - did: {yaml_escape(str(sp['did']))}")
            lines.append(f"    name: {yaml_escape(str(sp.get('name') or ''))}")
            lines.append(f"    room: {yaml_escape(str(sp.get('roomName') or '未分组'))}")

    lines.append("")
    lines.append("rooms:")
    for room_name in sorted(rooms.keys()):
        lines.append(f"  {yaml_escape(room_name)}:")
        for d in rooms[room_name]:
            did = str(d["did"])
            caps = d.get("_lighting_caps") or {}
            refs = usage_by_did.get(did) or []
            lines.append(f"    - did: {yaml_escape(did)}")
            lines.append(f"      name: {yaml_escape(str(d.get('name') or ''))}")
            lines.append(f"      category: {d['_category']}")
            lines.append(f"      model: {yaml_escape(str(d.get('modelName') or d.get('model') or ''))}")
            lines.append(f"      online: {str(bool(d.get('online'))).lower()}")
            if caps:
                lines.append(f"      lighting_caps: {json.dumps(caps, ensure_ascii=False)}")
            if refs:
                lines.append(f"      used_in_rules: {json.dumps(refs, ensure_ascii=False)}")

    lines.append("")
    lines.append("existing_rules:")
    for r in rules:
        lines.append(f"  - id: {yaml_escape(str(r['id']))}")
        lines.append(f"    name: {yaml_escape(str(r.get('name') or r['id']))}")
        lines.append(f"    enable: {str(bool(r.get('enable'))).lower()}")
        lines.append(f"    node_count: {int(r.get('nodeCount') or 0)}")

    return "\n".join(lines) + "\n"


def render_html(
    devices: list[dict[str, Any]],
    rules: list[dict[str, Any]],
    variables: list[dict[str, Any]],
    usage_by_did: dict[str, list[str]],
) -> str:
    now = datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    rooms = sorted({str(d.get("roomName") or "未分组") for d in devices})

    cat_labels = {
        "light_group": "米家灯组",
        "light": "单灯",
        "sensor": "传感器",
        "switch": "开关/面板",
        "other": "音箱/其他",
    }

    cards_data = []
    for d in devices:
        did = str(d["did"])
        caps = d.get("_lighting_caps") or {}
        writable = [
            f"{p.get('siid')}/{p.get('piid')} {p.get('desc')}"
            for p in (d.get("properties") or [])
            if has_access(p.get("access"), "write")
        ][:6]
        triggers = [
            f"{p.get('siid')}/{p.get('piid')} {p.get('desc')}"
            for p in (d.get("properties") or [])
            if has_access(p.get("access"), "notify")
        ][:5]
        events = [f"{e.get('siid')}.e{e.get('eiid')} {e.get('desc')}" for e in (d.get("events") or [])][:5]
        actions = [f"{a.get('siid')}.a{a.get('aiid')} {a.get('desc')}" for a in (d.get("actions") or []) if a.get("aiid") is not None][:4]
        cards_data.append({
            "did": did,
            "name": d.get("name") or did,
            "room": d.get("roomName") or "未分组",
            "category": d["_category"],
            "catLabel": cat_labels.get(d["_category"], "其他"),
            "modelName": d.get("modelName") or d.get("model") or "未知型号",
            "urn": d.get("urn") or "",
            "online": bool(d.get("online")),
            "caps": caps,
            "writable": writable,
            "triggers": triggers,
            "events": events,
            "actions": actions,
            "xiaoaiBridge": bool(d.get("_xiaoai_bridge")),
            "rules": usage_by_did.get(did) or [],
            "specError": d.get("specError") or "",
        })

    payload_json = json.dumps(
        {"devices": cards_data, "rules": rules, "variables": variables, "rooms": rooms},
        ensure_ascii=False,
    )

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Mijia Geek Studio · 全屋设备与灯光能力面板</title>
<style>
  :root {{
    --bg: #0f1419;
    --surface: #171f28;
    --surface-2: #1e2833;
    --border: #2a3644;
    --text: #eef2f6;
    --muted: #93a4b8;
    --accent: #38bdf8;
    --green: #22c55e;
    --amber: #f59e0b;
    --red: #ef4444;
    --purple: #a78bfa;
  }}
  * {{ box-sizing: border-box; }}
  body {{
    margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    background: var(--bg); color: var(--text); line-height: 1.5;
  }}
  .wrap {{ max-width: 1380px; margin: 0 auto; padding: 24px 20px 60px; }}
  header {{ display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 16px; margin-bottom: 20px; }}
  h1 {{ margin: 0; font-size: 22px; font-weight: 700; letter-spacing: 0.2px; }}
  .sub {{ color: var(--muted); font-size: 13px; margin-top: 4px; }}
  .stats {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 12px; margin-bottom: 20px; }}
  .stat {{ background: var(--surface); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px; }}
  .stat .num {{ font-size: 22px; font-weight: 700; color: var(--accent); }}
  .stat .lbl {{ font-size: 12px; color: var(--muted); }}
  .toolbar {{ display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 14px; }}
  input[type="search"] {{
    background: var(--surface); border: 1px solid var(--border); color: var(--text);
    border-radius: 10px; padding: 9px 14px; font-size: 14px; min-width: 260px; flex: 1;
  }}
  .pills {{ display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 14px; }}
  .pill {{
    background: var(--surface); border: 1px solid var(--border); color: var(--muted);
    padding: 6px 12px; border-radius: 999px; cursor: pointer; font-size: 13px; transition: 0.15s;
  }}
  .pill.active, .pill:hover {{ background: var(--surface-2); color: var(--text); border-color: var(--accent); }}
  .grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(330px, 1fr)); gap: 14px; }}
  .card {{
    background: var(--surface); border: 1px solid var(--border); border-radius: 14px; padding: 15px;
    display: flex; flex-direction: column; gap: 8px;
  }}
  .card.group {{ border-color: rgba(245, 158, 11, 0.55); }}
  .card-top {{ display: flex; justify-content: space-between; align-items: flex-start; gap: 10px; }}
  .title {{ font-size: 15px; font-weight: 600; }}
  .meta {{ font-size: 12px; color: var(--muted); word-break: break-all; }}
  .badges {{ display: flex; flex-wrap: wrap; gap: 6px; }}
  .badge {{ font-size: 11px; padding: 2px 8px; border-radius: 6px; background: var(--surface-2); border: 1px solid var(--border); color: var(--muted); }}
  .badge.on {{ color: var(--green); border-color: rgba(34,197,94,0.35); }}
  .badge.off {{ color: var(--red); border-color: rgba(239,68,68,0.35); }}
  .badge.grp {{ color: var(--amber); border-color: rgba(245,158,11,0.45); }}
  .badge.ai {{ color: var(--purple); border-color: rgba(167,139,250,0.45); }}
  .sec {{ font-size: 12px; color: var(--muted); border-top: 1px dashed var(--border); padding-top: 7px; }}
  .sec strong {{ color: var(--text); font-weight: 600; }}
  .chip-list {{ display: flex; flex-wrap: wrap; gap: 5px; margin-top: 4px; }}
  .chip {{ font-size: 11px; background: #121921; border: 1px solid var(--border); border-radius: 5px; padding: 2px 6px; color: #cbd5e1; }}
  .hidden {{ display: none !important; }}
</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1>Mijia Geek Studio · 全屋设备与灯光能力面板</h1>
      <div class="sub">本地离线台账预览 · 生成于 {html.escape(now)} · 优先使用「米家灯组」联动防延迟</div>
    </div>
  </header>

  <section class="stats" id="stats"></section>

  <div class="toolbar">
    <input type="search" id="search" placeholder="搜索设备名称 / 房间 / did / 型号 / 规则名..." />
  </div>

  <div class="pills" id="catPills"></div>
  <div class="pills" id="roomPills"></div>

  <main class="grid" id="grid"></main>
</div>

<script>
const DATA = {payload_json};
let activeCat = "all";
let activeRoom = "all";
let query = "";

const catTabs = [
  ["all", "全部设备"],
  ["light_group", "米家灯组"],
  ["light", "单灯"],
  ["sensor", "传感器"],
  ["switch", "开关/面板"],
  ["other", "音箱/其他"],
  ["rules", "现有极客版规则 (" + DATA.rules.length + ")"],
  ["vars", "全局变量 (" + DATA.variables.length + ")"]
];

function el(tag, cls, text) {{
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}}

function renderStats() {{
  const stats = document.getElementById("stats");
  const groups = DATA.devices.filter(d => d.category === "light_group").length;
  const lights = DATA.devices.filter(d => d.category === "light").length;
  const sensors = DATA.devices.filter(d => d.category === "sensor").length;
  const enabledRules = DATA.rules.filter(r => r.enable).length;
  const items = [
    [DATA.devices.length, "中枢设备总数"],
    [groups, "米家灯组（推荐首选）"],
    [lights, "独立单灯"],
    [sensors, "传感器"],
    [enabledRules + " / " + DATA.rules.length, "启用 / 总规则数"]
  ];
  stats.innerHTML = "";
  for (const [v, k] of items) {{
    const s = el("div", "stat");
    s.appendChild(el("div", "num", String(v)));
    s.appendChild(el("div", "lbl", k));
    stats.appendChild(s);
  }}
}}

function renderPills() {{
  const cp = document.getElementById("catPills");
  cp.innerHTML = "";
  for (const [id, label] of catTabs) {{
    const b = el("button", "pill" + (activeCat === id ? " active" : ""), label);
    b.onclick = () => {{ activeCat = id; render(); }};
    cp.appendChild(b);
  }}
  const rp = document.getElementById("roomPills");
  rp.innerHTML = "";
  if (activeCat === "rules" || activeCat === "vars") {{
    rp.classList.add("hidden");
    return;
  }}
  rp.classList.remove("hidden");
  for (const r of ["all", ...DATA.rooms]) {{
    const b = el("button", "pill" + (activeRoom === r ? " active" : ""), r === "all" ? "全部房间" : r);
    b.onclick = () => {{ activeRoom = r; render(); }};
    rp.appendChild(b);
  }}
}}

function renderGrid() {{
  const grid = document.getElementById("grid");
  grid.innerHTML = "";
  const q = query.trim().toLowerCase();

  if (activeCat === "rules") {{
    for (const r of DATA.rules) {{
      if (q && !(r.name + " " + r.id).toLowerCase().includes(q)) continue;
      const c = el("div", "card");
      const top = el("div", "card-top");
      top.appendChild(el("div", "title", r.name || r.id));
      top.appendChild(el("span", "badge " + (r.enable ? "on" : "off"), r.enable ? "已启用" : "已停用"));
      c.appendChild(top);
      c.appendChild(el("div", "meta", "规则 ID: " + r.id + " · 节点数: " + (r.nodeCount || 0)));
      if (r.devices && r.devices.length) {{
        const sec = el("div", "sec");
        sec.appendChild(el("strong", "", "关联设备"));
        const chips = el("div", "chip-list");
        for (const dn of r.devices) chips.appendChild(el("span", "chip", dn));
        sec.appendChild(chips);
        c.appendChild(sec);
      }}
      grid.appendChild(c);
    }}
    return;
  }}

  if (activeCat === "vars") {{
    for (const v of DATA.variables) {{
      const name = (v.userData && v.userData.name) || v.id;
      if (q && !(String(name) + " " + String(v.id)).toLowerCase().includes(q)) continue;
      const c = el("div", "card");
      c.appendChild(el("div", "title", String(name)));
      c.appendChild(el("div", "meta", "ID: " + v.id + " · 类型: " + v.type + " · 当前值: " + JSON.stringify(v.value)));
      grid.appendChild(c);
    }}
    return;
  }}

  for (const d of DATA.devices) {{
    if (activeCat !== "all" && d.category !== activeCat) continue;
    if (activeRoom !== "all" && d.room !== activeRoom) continue;
    const hay = [d.name, d.room, d.did, d.modelName, ...(d.rules || [])].join(" ").toLowerCase();
    if (q && !hay.includes(q)) continue;

    const c = el("div", "card" + (d.category === "light_group" ? " group" : ""));
    const top = el("div", "card-top");
    top.appendChild(el("div", "title", d.name));
    top.appendChild(el("span", "badge " + (d.online ? "on" : "off"), d.online ? "在线" : "离线"));
    c.appendChild(top);

    const badges = el("div", "badges");
    badges.appendChild(el("span", "badge", d.room));
    badges.appendChild(el("span", "badge" + (d.category === "light_group" ? " grp" : ""), d.catLabel));
    if (d.xiaoaiBridge) badges.appendChild(el("span", "badge ai", "可做小爱静默桥接"));
    c.appendChild(badges);

    c.appendChild(el("div", "meta", "did: " + d.did + " · " + d.modelName));

    if (d.caps && (d.caps.brightness || d.caps.color_temp)) {{
      const sec = el("div", "sec");
      sec.appendChild(el("strong", "", "灯光调光参数"));
      const chips = el("div", "chip-list");
      if (d.caps.power) chips.appendChild(el("span", "chip", "开关 " + d.caps.power));
      if (d.caps.brightness) {{
        const r = d.caps.brightness.range;
        chips.appendChild(el("span", "chip", "亮度 " + d.caps.brightness.target + (r ? ` (${{r.min}}..${{r.max}})` : "")));
      }}
      if (d.caps.color_temp) {{
        const r = d.caps.color_temp.range;
        chips.appendChild(el("span", "chip", "色温 " + d.caps.color_temp.target + (r ? ` (${{r.min}}..${{r.max}}K)` : "")));
      }}
      sec.appendChild(chips);
      c.appendChild(sec);
    }} else if (d.writable.length || d.triggers.length || d.events.length) {{
      const sec = el("div", "sec");
      sec.appendChild(el("strong", "", "可联动能力"));
      const chips = el("div", "chip-list");
      for (const item of [...d.triggers, ...d.events, ...d.writable, ...d.actions].slice(0, 6)) {{
        chips.appendChild(el("span", "chip", item));
      }}
      sec.appendChild(chips);
      c.appendChild(sec);
    }}

    if (d.rules && d.rules.length) {{
      const sec = el("div", "sec");
      sec.appendChild(el("strong", "", "已被规则引用"));
      const chips = el("div", "chip-list");
      for (const rn of d.rules) chips.appendChild(el("span", "chip", rn));
      sec.appendChild(chips);
      c.appendChild(sec);
    }}
    if (d.specError) {{
      c.appendChild(el("div", "meta", "Spec 拉取提示: " + d.specError));
    }}
    grid.appendChild(c);
  }}
}}

function render() {{
  renderPills();
  renderGrid();
}}

document.getElementById("search").addEventListener("input", (e) => {{
  query = e.target.value || "";
  renderGrid();
}});

renderStats();
render();
</script>
</body>
</html>
"""


def main() -> int:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    BACKUPS_DIR.mkdir(parents=True, exist_ok=True)
    baseline_dir = BACKUPS_DIR / f"baseline_{datetime.datetime.now().strftime('%y%m%d')}"
    baseline_dir.mkdir(parents=True, exist_ok=True)

    status = call_mcp("mijia_status", {"verify": True})
    if not status.get("connected") or not status.get("responsive"):
        print(json.dumps({"ok": False, "error": "网关未连接，请先完成 mijia_auth 认证"}, ensure_ascii=False))
        return 1

    dev_list_res = call_mcp("mijia_get_devices", {"response_format": "json"})
    raw_devices = dev_list_res.get("devices") or []
    dids = [str(d["did"]) for d in raw_devices if d.get("did")]

    detailed_devices: list[dict[str, Any]] = []
    for i in range(0, len(dids), 3):
        batch = dids[i : i + 3]
        try:
            res = call_mcp("mijia_get_device", {"dids": batch, "detail": "summary", "response_format": "json"})
            batch_devices = res.get("devices") or []
        except Exception:
            batch_devices = []
            for single_did in batch:
                try:
                    single_res = call_mcp("mijia_get_device", {"dids": [single_did], "detail": "summary", "response_format": "json"})
                    batch_devices.extend(single_res.get("devices") or [])
                except Exception as exc:
                    batch_devices.append({"did": single_did, "name": single_did, "specError": str(exc)})
        for item in batch_devices:
            item["_category"] = classify_device(item)
            if item["_category"] in ("light", "light_group"):
                item["_lighting_caps"] = extract_lighting_caps(item)
            item["_xiaoai_bridge"] = is_xiaoai_bridge(item)
            detailed_devices.append(item)

    graphs_res = call_mcp("mijia_get_graphs", {"response_format": "json"})
    raw_graphs = graphs_res.get("graphs") or []
    usage_by_did: dict[str, list[str]] = {}
    rule_summaries: list[dict[str, Any]] = []

    did_to_name = {str(d["did"]): str(d.get("name") or d["did"]) for d in detailed_devices}

    for g in raw_graphs:
        gid = str(g["id"])
        gname = str(g.get("name") or gid)
        try:
            full = call_mcp("mijia_get_graph", {"id": gid, "detail": "full"})
            graph_obj = full.get("graph") or {}
            nodes = graph_obj.get("nodes") or []
        except Exception:
            full = call_mcp("mijia_get_graph", {"id": gid, "detail": "summary"})
            nodes = full.get("nodes") or []

        # Save baseline snapshot safely without overwriting existing same-name files
        base_file = baseline_dir / f"{gid}.json"
        if not base_file.exists():
            base_file.write_text(json.dumps(full, ensure_ascii=False, indent=2), encoding="utf-8")

        rule_dev_names: list[str] = []
        for node in nodes:
            did = (node.get("props") or {}).get("did")
            if isinstance(did, str) and did:
                usage_by_did.setdefault(did, [])
                if gname not in usage_by_did[did]:
                    usage_by_did[did].append(gname)
                dn = did_to_name.get(did, did)
                if dn not in rule_dev_names:
                    rule_dev_names.append(dn)

        rule_summaries.append({
            "id": gid,
            "name": gname,
            "enable": bool(g.get("enable")),
            "nodeCount": len(nodes),
            "devices": rule_dev_names,
        })

    try:
        vars_res = call_mcp("mijia_get_variables", {"scope": "global", "response_format": "json"})
        variables = vars_res.get("variables") or []
    except Exception:
        variables = []

    yaml_text = render_yaml(detailed_devices, rule_summaries, variables, usage_by_did)
    html_text = render_html(detailed_devices, rule_summaries, variables, usage_by_did)

    yaml_path = DATA_DIR / "home-profile.yaml"
    html_path = DATA_DIR / "devices-preview.html"
    yaml_path.write_text(yaml_text, encoding="utf-8")
    html_path.write_text(html_text, encoding="utf-8")

    print(json.dumps({
        "ok": True,
        "devices": len(detailed_devices),
        "lightGroups": sum(1 for d in detailed_devices if d["_category"] == "light_group"),
        "lights": sum(1 for d in detailed_devices if d["_category"] == "light"),
        "sensors": sum(1 for d in detailed_devices if d["_category"] == "sensor"),
        "rules": len(rule_summaries),
        "variables": len(variables),
        "homeProfilePath": str(yaml_path),
        "dashboardHtmlPath": str(html_path),
        "baselineBackupDir": str(baseline_dir),
    }, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
