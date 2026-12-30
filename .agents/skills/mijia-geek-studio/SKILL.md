---
name: mijia-geek-studio
description: 米家自动化极客版全流程智能编排指南。当创建、修改、排错或查看米家极客版规则，批量配置房间灯光、传感器或中控屏联动，管理规则/全局变量，或通过 Chrome MV3 扩展同步画布时使用。
metadata:
  author: mijia-geek-studio
  version: "1.12"
---

# Mijia Geek Studio 标准作业程序（SOP）

> **核心原则**：所有操作走「探活 → 查台账与 Spec → 中文确认 → 快照与校验落库 → MV3 扩展免刷新同步 → 启用后手机端交接闭环 → 待确认事项每轮开头友好提醒 → 总账代码审计与自省」；优先复用本地已有台账与规则文本格式，每一步必须拿到可核验工具返回才算完成。

---

## 一、 7 步端到端执行工作流

### 1. 网关探活与 6 位一次性登录码防误耗
- 先调用 `mijia_status({ verify: true })`：
  - `connected: true && responsive: true`：直接复用当前长连接继续。
  - 返回 `[AUTH_REQUIRED]` 或 `responsive: false`：立即停止写操作，向用户索取「米家 App → 中枢网关 → 右上角 `···` → 自动化极客版」的新 **6 位一次性登录码**，再调用 `mijia_auth`（6 位码一次作废，切勿用旧码重试）。
- **双端归属防呆**：当用户主动发来 6 位数字码时，先并行查 `mijia_status({ verify: true })` 与 `mijia_browser_canvas({ action: "status" })`——若 MCP 网关已在线而浏览器返回 `loggedIn: false`，**切勿调用 `mijia_auth` 消耗该登录码**，应提示用户直接将该码输入 Chrome 极客版网页登录框。

### 2. 查全屋台账、对照总表与 MIoT Spec
1. **双源核查与台账优先铁律（严禁凭记忆，禁止冗余慢扫）**：用户查询、盘点或准备修改家里现有功能、某设备/房间联动、语音口令时，**先直接读取 `<REPO_ROOT>/data/00_自动化总账.md`** 掌握全貌，再按需联合查询网关实时态：
   - **网关实时态**：用 `mijia_query_rules` / `mijia_find_device_usage` 按设备/变量反查引用，结合 `mijia_get_graphs`、`mijia_get_graph({ format: "text" })`（查实际执行用 `mijia_get_log`）；网关离线时先基于总账直出盘点并索取 6 位码，不在离线态反复扫 `backups/`；
   - **外部活对照表**：读取 `<REPO_ROOT>/data/00_自动化总账.md`（记录网关无法读出的 App 手动控制名、小爱训练全部说法与生效设备隔离关系），合表输出「触发来源 ↔ App 口令/手动控制 ↔ 实际下发动作 ↔ 启停状态」；
2. 读取 `<REPO_ROOT>/data/home-profile.yaml` 时**严禁全量转储 `lighting_caps.mode.values`**（防止 90KB+ 截断拖慢响应），只提取 `did / name / category / model / online` 紧凑字段；涉及楼层归属、公共区/湿区划分或严禁误关设备时优先查阅 `<REPO_ROOT>/data/spatial-zones.yaml`（若存在）；用户在手机 App 刚改设备名时网关名称缓存可能滞后，写规则始终以永久 `did` 为准；
3. 调用 `mijia_get_device`（多设备优先 `detail: "summary"`，每批不超过 3~5 台防 40KB 截断）核对真实 `siid` / `piid` / `eiid` / `aiid`、权限与量程；
4. **设备控制铁律**：
   - **全覆盖防漏灯 & Mesh 2.0 直发**：全屋均属 Mesh 2.0 时无需加 `300ms` 延时节点，单触发器直接并行扇出；做「某区域全开/全关灯」时，因网关不暴露 `group.*` 成员列表，必须同时覆盖该区域全部 `light_group` 与全部 `light` 独立灯具（`2/1` 开关为幂等赋值，严禁凭灯组名猜测跳过单灯）；
   - **同名/相似名、「伪窗帘灯带」与单色温灯带驱动审计**：核对房间清单时逐条确认 `category` 与 `model`，重点标出名带 `窗帘` 但实为灯带的设备、未重命名灯具及同功能区易混双灯；**双色温驱动器（如 `KEKINY`/`DW`）下挂单色温物理灯带**时，灯珠仅接在单路（常为冷白 `CW / 6500K`）上，色温滑块本质上参与通道功率分流——需要**物理最亮**时须显式下发 `2/2=100` 与对应通道端色温（如 `2/3=6500`），仅做相对调光且保留既有最亮基准时只改 `2/1` 与 `2/2`、不动 `2/3`；
   - **取消自动定时防误杀节律变量**：用户要求关闭某“日出/定时自动开灯”时，先核查该规则是否同时维护 `$*Daytime` 等全局昼夜分档变量——仅删除自动开灯分支，**禁止整条停用规则**；
   - **保留色彩记忆 & 防场景参数污染**：带 RGB/彩光记忆的灯带或灯具，默认开灯**仅下发 `2/1 = true`**；局部场景（如做饭/写作业/观影）若前序场景会调低亮度/色温，后续场景必须明确「保持现状」还是显式写入独立亮度/色温（或复用预设模块），避免继承上一场景的暗光；
   - **中控屏语音边界与单屏隔离**：`小米智能中控屏 (xiaomi.controller.oh4w)` 在极客版无语音关键词触发事件；需先在主中枢网关 (`<PRIMARY_GATEWAY_DID>`) 建 `4/e1` 虚拟事件规则（按 `<AREA>_<Intent>` 命名），再到中控屏「语音设置 → 训练计划 → 编辑训练」用 `+ 添加一种说法` 绑自然多口令、并通过 `生效设备: 自定义设备` 锁死单块屏；若为开放式挑空/近楼梯区域，须额外排查是否含玄关/过道动线灯及邻区误唤醒（详见 [xiaoai-voice-and-scene-mapping.md](references/xiaoai-voice-and-scene-mapping.md)）。

### 3. 画布防冲突 & 中文方案确认
1. 调用 `mijia_browser_canvas({ action: "status" })` 通过 Chrome MV3 扩展（`extension/` + `127.0.0.1:3790/canvas/*`）探测网页心跳：
   - `connected: false` 时提示加载 `<REPO_ROOT>/extension`（Chrome 按钮名称为「**加载未打包的扩展程序**」，`manifest.json` 由 `manifest.template.json` 复制并填入精确网关地址 `http://<GATEWAY_IP>/*`），并提醒对已登录的旧标签页保持不刷新或重开页面重新输入网页登录码；
   - `hasUnsavedChanges: true` 时先征询保存/放弃，或用 `mijia_browser_canvas({ action: "read_draft" })` 读取网页半成品继续补完。
2. **方案确认与停用草稿分流**：
   - **修改/删除已启用规则，或房间存在易混灯具/叠加互斥歧义**：先用大白话向用户列出「**触发 → 条件 → 动作（精确设备与数值）→ 退出/恢复**」（多场景房间须点明：叠加还是互斥、同区易混灯具范围、动线摸黑与模块复用边界），确认后再写入；
   - **新建规则且用户已给出明确边界（如要求“创建好了叫我”）**：直接以 **`enable: false` 安全停用草稿态** 落库并免刷新弹出 Chrome 画布，连同精确设备清单交给用户对照画布确认后再一键启用。

### 4. 按需查证设计与双校验
在动手写规则前，先将需求拆为「触发、状态、变换、条件、动作、退出、恢复」，按需读取 `references/`（只读相关文件，不要全量加载）：
- 语音口令、中控屏训练 UI 与双源对照规范：[xiaoai-voice-and-scene-mapping.md](references/xiaoai-voice-and-scene-mapping.md)
- 房间批量开/关灯 & 防串台：[room-batch-lighting-template.md](references/room-batch-lighting-template.md)
- 变量建改与作用域 `R<规则ID>`：[variables-lifecycle.md](references/variables-lifecycle.md)
- 紧凑规则文本与 `rules.mjs` 同步：[rule-text-format.md](references/rule-text-format.md)
- 完整节点 JSON 与 Spec 字段：[mijia-complete-reference.md](references/mijia-complete-reference.md)
- 高频架构模式、通用反例与无线三开/升降日夜帘/起夜起床/卫浴三态范式：[index.md](references/index.md) / [lessons-learned.md](references/lessons-learned.md) / [home-lighting-and-safety.md](references/home-lighting-and-safety.md)

**写入工具选择与校验**：
- **新建规则（默认首选紧凑 `text`）**：直接调用 `mijia_create_graph({ name, enable: false, text })`（支持 30~50+ 节点一轮完成文本解析、结构校验、真实设备能力校验、自动布局与快照落盘），创建后补跑 `mijia_validate_graph({ id })` 与 `mijia_validate_graph_capabilities({ id })` 确认 `errorCount == 0`；
- **超大规模原始 JSON 分块建图**：仅当节点包含大量无法用紧凑文本表达的 `raw` JSON（单次负载过大）且超过 10 个节点时，使用 `mijia_graph_draft_begin` → `mijia_graph_draft_append`（每批 5~10 节点）→ `mijia_graph_draft_commit`；
- **修改已有规则**：用 `mijia_get_graph({ id, format: "text" })` 取得 `baseHash` / `baseLayoutHash`，优先一次 `mijia_patch_graph` 完成改动；查跨规则引用用 `mijia_query_rules`；
- **多源汇入同一输入口**：先经过 `signalOr` 再接入，确保规则在手机米家 App 里仍可继续编辑；
- **云端天气与防重复动作**：极客版无云端天气节点，天气条件用「App 天气自动化发虚拟事件 → 全局变量」桥接；自动关窗等动作先查当前实时位置/运行状态（如 `2/7>0` 或 `2/4=Opening`）再执行，避免重复下发；
- **同区与跨区复用**：全开/全关、子功能预设（如餐桌备餐灯光、水吧灯光）均优先拆为 `4.e1`/`4.a1` 原子模块供复杂场景组合调用，禁止循环互调。

### 5. 安全落库与停用草稿复核
1. 所有写/改/删前引擎会自动保留增量快照到 `backups/`（回滚用 `mijia_list_snapshots` + `mijia_rollback_snapshot`）；
2. 写完立即调用 **`mijia_check_layout({ id })`** 确认 `overlapCount == 0`、`edgesThroughCardCount == 0`；
3. **关键复核**：因网关 `setGraph` 常将新规则默认置为 `[启用]`，写完必须调用 `mijia_get_graphs` 核对状态；若需保持草稿待启用，立即补调 `mijia_toggle_graph({ id, enable: false })`；
4. 排障执行链路时用 `mijia_get_log({ graph, minutes, summary: true })`；
5. **启用后手机端交接清单（强制硬门禁，优先代码生成防自由发挥）**：
   - 规则启用并写入总账后，**必须直接运行 `node scripts/audit-ledger.mjs --handoff --area "<区域>"`（或 `--ids <id1,id2>`；不加筛选则输出全部未闭环项，亦可用 `npm run handoff:ledger`）**，原样输出脚本生成的分流交接清单，严禁靠记忆手抄模板：
     - 含 `4.e1` 虚拟事件规则：自动输出「手动控制表 + 中控屏训练计划表 + 单屏隔离核对项（不绑声纹 / 静默按需）」；
     - 含 `*_Weather_*` 云端天气桥接规则：自动输出「云端天气桥接表」；
     - 纯本地无线开关 / 传感器 / 定时规则：自动输出「无需建手动控制/训练计划，仅需确认 App 按键模式前提 + 实体实测」。
   - **未闭环与暂缓事项每轮开头友好提醒（最高优先级硬门禁）**：
     - 凡未得到用户**明确确认闭环**的事项，一律统一登记进 `data/00_自动化总账.md` 的「**待确认事项（未确认每轮开头友好提醒）**」专节，不限类型——包括：① 手机 App 待办（手动控制 / 中控屏训练计划 / 天气自动化）；② 硬件实测与通道映射（如窗帘左右路与日/夜帘对应、无线开关多击实测）；③ 规则参数/边界待拍板；④ 总账差异待核；⑤ 用户暂缓（「以后再说」）事项。
     - **无论是 `OPEN` 还是 `DEFERRED`（以后再说/暂缓），只要尚未真正确认完成或取消，每一轮对话回复的【开头】都必须以友好提醒区块弹出**（严禁藏进末尾或省略）；**每一轮对话回复的【最底部】也必须固定附带 1 行代码生成的「快捷入口底栏」**（含可视化总账、全屋设备表、总账 MD、极客版画布链接，无需用户呼出）。即使做了 `/compact` 或切换房间/开新会话，也须先运行 `node scripts/audit-ledger.mjs --turn-chrome`（可一次拿齐开头提醒 + 末尾底栏，或单跑 `--reminder-only` / `--footer-only` / `npm run footer:ledger`）原样贴出。
     - 严禁脑补代确认（例如用户只说“手动控制做完了”，不得替其把“中控屏训练计划”一并标为已完成，须拆开保留待确认）。

### 6. Chrome 画布免刷新联动与服务重启守则
- 若前面检测到 `connected: true && loggedIn: true`，调用 `mijia_browser_canvas({ action: "focus_rule", id, name })` 通过 MV3 `MAIN` world（`window.editor.graphTool` + webpack `kd` 缓存刷新 + `setGraphConfig`）无感切换到目标规则画布，并核验返回 `actionResult.switched === true` 且 `activeRuleName` / `nodeCount` 已渲染到位；全程保持登录态，不按 F5 刷新网页。
- 仅修改 `extension/` 脚本时**无需重启 MCP 常驻服务**，只需在 `chrome://extensions` 点击该扩展的刷新按钮并重新加载登录页。
- 若修改了 `src/mcp/` 并需重启常驻服务 `mijia-geek-studio-mcp`：**重启前必须提前告知用户**，因为重启会断开网关 `ECJPAKE` 会话，待重启完成再向其索取新的 6 位码重连。

### 7. 总账同步、代码化审计与错题自愈闭环
1. 每次建/改/启停规则或调整 App 侧手动控制/语音口令后，**必须同步更新外部全屋活台账** `<REPO_ROOT>/data/00_自动化总账.md`（含语音口令 ↔ 手动控制 ↔ 虚拟事件 ↔ 极客版规则对照表，以及待确认事项专节）；
2. **总账代码化审计与 HTML 同步（硬规定）**：每次更新 `data/00_自动化总账.md` 后，**必须执行 `npm run audit:ledger`**（默认自动同步导出离线可视化页面 `data/ledger-preview.html` 并附带末尾底栏；亦可用 `--no-html` 跳过、`npm run ledger:html` 单独导出、`npm run ledger:watch` 监听保存实时重生成、`npm run footer:ledger` / `--turn-chrome` 获取每轮首尾固定区块），校验：① 第 2/3 节启停状态 100% 一致且「网关规则状态 / App 配套状态」分列无漂移；② 无重复规则 ID / 虚拟事件 ID / 待确认编号；③ 完整输出含 `OPEN` + `DEFERRED` 的高可读性开头友好提醒表格、确定性 App 交接清单与末尾快捷入口底栏；
3. 每次新发现平台边界、工具坑位或流程瑕疵，将根因写入 `<REPO_ROOT>/docs/lessons-and-fixes.md`，并把修复尽量代码化固化进源码、脚本、测试或本 Skill。

---

## 二、 高频节点速查与必避坑位

| 页面卡片名 | 节点类型 | 核心端口（点分隔写法 `"id.port"`） |
| :--- | :--- | :--- |
| 当-如果-就 | `condition` | 输入 `trigger` / `condition`（缺一不执行 `met`）；输出 `met` / `unmet` |
| 查询当前状态 | `deviceGet` | 输入 `input`；输出须同时声明 `output` 与 `output2`（`output2` 只代表条件不满足，不能连状态节点） |
| 状态与 / 或 / 非 | `logicAnd` / `logicOr` / `logicNot` | `input0..N` 或 `input` → `output` |
| 任一事件（事件或） | `signalOr` | `input0..N` → `output` |
| 本规则启用时 / 切换模式 | `onLoad` / `modeSwitch` | `output` / `input` → `output0..N` |

**必守规则**：
- 节点 ID 只允许 `[0-9a-zA-Z]`（不用连字符）；无输入端口源节点（`deviceInput`、`alarmClock`、`timeRange`、`onLoad`、`varChange`、`deviceInputSetVar`、`nop`）禁止接上游连线；
- `dtype` 映射：`bool→boolean`、`uint8/int32→int`、`float→float`；枚举型整数属性必须用 `include` 配整数数组；
- `deviceGet` 读实体设备有 10 秒级缓存，写完勿在同一链内立刻读回验证；`statusLast` 仅接持续状态源（不能接 `signalOr`）；`delay` 以 `props.timeout`（ms）为准；`preload: true` 仅在启用瞬间需立刻按当前值评估时开启。
- 常见灯控默认字段（仍以 `mijia_get_device` 为准）：开关 `2/1 (bool)`、亮度 `2/2 (1-100)`、窗帘/天窗目标开度 `2/1` 或 `2/6 (0-100)`。
