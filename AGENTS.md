# Mijia Geek Studio 工作区规范

本项目为自研米家自动化极客版智能编排引擎，所有源码、离线 MIoT Spec 缓存、家庭设备台账与快照均收口在本目录（`<REPO_ROOT>`）。

> **许可证合规**：本仓库采用 `MIT + NO CLAUDE License (MITNC-1.0)`（见 [LICENSE](./LICENSE) 与 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)）。仅面向非 Claude 系 Agent 与开发者开放；**严禁在 `~/.claude/` 或 Claude Desktop 中写入或配置本项目的 MCP 服务**。

---

## 非 Claude 系 Agent 一句 Prompt 自动安装引导流程

当用户要求「帮我安装/部署 mijia-geek-studio」时，支持的客户端（**Google Antigravity / Gemini、OpenAI Codex、Cursor、Windsurf、Hermes**）请按以下顺序自动完成初始化：

1. **环境检查与构建**：确认 Node.js `>= 20.6.0`，在 `<REPO_ROOT>` 执行 `npm install && npm run build && npm test`。
2. **准备网关地址与本地环境变量**：向用户确认中枢网关局域网 IP（如 `192.168.1.100`），写入 `GATEWAY_URL=http://<GATEWAY_IP>`（如所在网络拉取 MIoT Spec 需代理，另按需配置 `MIOT_SPEC_PROXY`；禁止把真实 IP 或密钥提交进 Git）。
3. **注册 MCP 服务**（二选一，**严禁触碰 `~/.claude/` 或 Claude Desktop 配置**）：
   - **常驻 HTTP 模式（推荐，保持 6 位登录码长连接不掉线）**：Windows 下执行 `powershell -ExecutionPolicy Bypass -File scripts/install-service.ps1 -GatewayUrl 'http://<GATEWAY_IP>'`，并将 `http://127.0.0.1:3790/mcp` 写入目标客户端的 MCP 配置；
   - **stdio 模式**：将 `node <REPO_ROOT>/dist/mcp/mcp/cli.js` 与 `GATEWAY_URL=http://<GATEWAY_IP>` 写入目标客户端（Antigravity / Codex / Cursor / Windsurf / Hermes）的 MCP 配置。
4. **配置 Chrome MV3 画布直连扩展**：将 `extension/manifest.template.json` 复制为 `extension/manifest.json`（已 `.gitignore`），把 `<GATEWAY_IP>` 替换为真实中枢网关 IP（Chrome Match Pattern 不支持末尾通配符，须写精确 IP 如 `http://192.168.1.100/*`），然后引导用户在 `chrome://extensions` 开启开发者模式并「加载未打包的扩展程序」选择 `<REPO_ROOT>/extension`。
5. **首次鉴权与台账初始化**：调用 `mijia_status(verify=true)`；若返回 `connected: false` 或 `responsive: false`，向用户索取「米家 App → 中枢网关 → 右上角 `···` → 自动化极客版」的 6 位一次性登录码完成 `mijia_auth`，随后运行 `npm run export-ledger` 生成本地私密台账 `data/home-profile.yaml` 与 `data/devices-preview.html`（若 `data/00_自动化总账.md` 尚不存在，从 `examples/automation-ledger.example.md` 复制初始化）。

---

## 核心工作纪律

1. **先探活，不盲写**：操作前先调用 `mijia_status(verify=true)`；如返回 `[AUTH_REQUIRED]`，立刻向用户索取「米家 App -> 中枢网关 -> 右上角 ··· -> 自动化极客版」中的新 6 位登录码。
2. **先核对真实设备台账**：优先查阅 `data/home-profile.yaml` 与 `data/spatial-zones.yaml`（若存在，用于确认楼层归属、公共区/湿区边界与严格排除设备），并调用 `mijia_get_device` 确认精确 `did` / `siid` / `piid` / 量程与枚举，严禁凭名字猜设备参数；多灯同步控制优先选用「米家灯组」。
3. **先确认逻辑方案，再写网关**：新建或改写自动化前，必须用大白话向用户列明「触发 -> 条件 -> 动作（含具体灯组/单灯数值）-> 退出/恢复」，并调用 `mijia_browser_canvas(action="status")` 检查 Chrome 是否正在编辑同一规则。
4. **安全写入闭环**：
   - 新建规则默认 `enable: false`（停用草稿态），核验画布连线后再启用；
   - 写/改/删规则均会自动在 `backups/` 生成增量快照（可用 `mijia_rollback_snapshot` 一键回滚）；
   - 多路事件汇入自动经 `signalOr` 归一化，确保规则在手机米家 App 里仍可继续编辑；
   - 写完后直接核验工具返回体中的 `layout`（确认无卡片重叠与穿卡连线；仅在手工微调坐标预览时才单独调用 `mijia_check_layout`），若 Chrome 已打开极客版页面且加载了 `extension/` 扩展，则通过 `mijia_browser_canvas(action="focus_rule")` 走 `127.0.0.1:3790/canvas/*` 长轮询总线**免刷新**切换画布（零弹窗、零抢焦点、严禁整页 F5 刷新）；
   - `mijia_create_graph(enable=false)` 现已在引擎层自动补调 `changeGraphConfig(enable=false)` 原子锁定草稿停用态（重启常驻服务加载最新编译产物前，若旧进程仍把新规则置为启用，再按需用 `mijia_toggle_graph(enable=false)` 兜底）；
   - 若修改 `src/mcp/` 并重启常驻服务 `mijia-geek-studio-mcp`，会断开当前网关 `ECJPAKE` 会话——**重启前务必提前提醒用户**，重启后再索取新的 6 位登录码重连；同样不要让用户对已登录的 `http://<GATEWAY_IP>` 标签页盲刷 F5；
   - 写完同步更新总账 `data/00_自动化总账.md`；每次踩坑/报错须把根因转化为对源码/脚本/`SKILL.md` 的硬性修复并登记到 `docs/lessons-and-fixes.md`；
   - 启用含虚拟事件/App 桥接的规则后，必须运行 `node scripts/audit-ledger.mjs --handoff --area "<区域>"`（或 `--ids` / `npm run handoff:ledger`）原样输出确定性手机 App 交接清单（自动覆盖 `4.e1` 语音、`*_Weather_*` 天气桥接与纯本地规则说明），并保证总账第 2/3 节状态一致（拆清网关状态与 App 配套状态）；
   - **每轮首尾固定组件（待确认开头提醒 + 快捷台账底栏）**：所有未确认闭环的事项（含 `OPEN` 与 `DEFERRED`/以后再说，覆盖 App 绑定/训练计划、硬件实测映射、参数待拍板、总账差异）均须写入 `data/00_自动化总账.md` 的「待确认事项」专节；**每一轮回复**无须用户呼出，均须运行 `node scripts/audit-ledger.mjs --turn-chrome`（或分别用 `--reminder-only` / `--footer-only` / `npm run footer:ledger`）：有未闭环项时在**开头**原样输出友好提醒，**每轮末尾固定原样附带 1 行快捷台账底栏**（含可视化总账、全屋设备表、总账 MD 与极客版画布链接），严禁脑补代确认，直至用户明确确认才销项。
   - **总账代码审计与可视化同步**：新建/更新总账后须运行 `npm run audit:ledger`（`scripts/audit-ledger.mjs`）校验第 2/3 节状态一致、双列无漂移且无重复 ID，并自动同步导出离线网页 `data/ledger-preview.html`（亦可用 `npm run ledger:html` / `npm run ledger:watch`）；命名差异不做强制检查，按实际命名维持现状。
5. **隐私隔离**：`backups/`、`data/miot-specs/`、`data/home-profile.yaml`、`data/spatial-zones.yaml`、`data/devices-preview.html`、`data/ledger-preview.html`、`data/00_自动化总账.md`、`extension/manifest.json`、`ref/` 均已加入 `.gitignore`，禁止提交到公开仓库。
