---
name: mijia-geek-studio
description: 米家自动化极客版全流程智能编排指南。当创建、修改、排错或查看米家极客版规则，批量配置房间灯光、传感器或中控屏联动，管理规则/全局变量，或通过 Chrome MV3 扩展同步画布时使用。
metadata:
  author: mijia-geek-studio
  version: "1.13"
---

# Mijia Geek Studio 标准作业程序（SOP）

> **核心原则**：所有操作走「探活 → 查台账与 Spec → 中文确认 → 一轮校验与停用草稿落库 → MV3 扩展免刷新切画布 → 启用后手机端确定性交接 → 每轮首尾待确认提醒与快捷底栏 → 总账代码审计与自省」；每一步凭可核验工具返回闭环。

---

## 一、 7 步端到端执行工作流

### 1. 网关探活与 6 位一次性登录码防误耗
- 先调用 `mijia_status({ verify: true })`：
  - `connected: true && responsive: true`：直接复用当前长连接。
  - `connected: false` 或 `responsive: false`（或后续工具报 `[AUTH_REQUIRED]`）：立即停写，向用户索取「米家 App → 中枢网关 → 右上角 `···` → 自动化极客版」的新 **6 位一次性登录码**再调 `mijia_auth`（一次作废，禁拿旧码重试）。
- **双端归属防呆**：收到 6 位码时先并行查 `mijia_status({ verify: true })` 与 `mijia_browser_canvas({ action: "status" })`——若 MCP 已在线而网页 `loggedIn: false`，**切勿调 `mijia_auth` 误耗该码**，提示用户直接填入 Chrome 极客版登录框。

### 2. 查全屋台账、对照总表与 MIoT Spec
1. **双源核查与台账优先（严禁凭记忆）**：盘点或修改现有联动、语音口令前，先直读 `<REPO_ROOT>/data/00_自动化总账.md`（新环境缺失时先从 `examples/automation-ledger.example.md` 复制初始化），再联合查网关实时态：
   - **网关实时态**：用 `mijia_query_rules` / `mijia_find_device_usage` 反查引用，配合 `mijia_get_graphs`、`mijia_get_graph({ format: "text" })`（查运行记录用 `mijia_get_log`）；离线时基于总账盘点并索取 6 位码，勿反复扫 `backups/`。
   - **外部对照表**：结合总账中网关读不到的 App 手动控制名、训练说法与单屏绑定，合表输出「触发来源 ↔ App 口令/手动控制 ↔ 实际动作 ↔ 启停状态」。
2. 读 `<REPO_ROOT>/data/home-profile.yaml`（缺失时运行 `npm run export-ledger` 生成）**严禁转储 `lighting_caps.mode.values`**，只取 `did / name / category / model / online`；空间与排除边界查 `<REPO_ROOT>/data/spatial-zones.yaml`（若存在）；App 刚改名时网关缓存可能滞后，写规则一律以永久 `did` 为准。
3. 调 `mijia_get_device`（多设备用 `detail: "summary"`，每批 3~5 台防 40KB 截断）核对真实 `siid` / `piid` / `eiid` / `aiid`、权限与量程。
4. **设备控制硬护栏**（驱动分流、升降帘极速四拍循环、床头与卫浴多态范式详见 [home-lighting-and-safety.md](references/home-lighting-and-safety.md)）：
   - **全覆盖防漏灯 & Mesh 2.0 直发**：Mesh 2.0 无需加 `300ms` 延时，单触发直接并行扇出；网关不暴露 `group.*` 成员，「某区域全开/全关」必须同时覆盖该区全部 `light_group` 与全部独立 `light`（`2/1` 幂等，禁凭名字跳单灯）。
   - **类别核验与状态保护**：核对 `category` 与 `model`（防带 `窗帘` 字样的灯带及同名双灯混淆）；带 RGB 记忆灯具默认开灯**只发 `2/1 = true`**；多场景共用灯具须明确保持现状或设独立亮度/色温；取消定时开灯前先查是否维护 `$*Daytime` 等全局节律变量，仅删开灯支路，**禁整条停用规则**。
   - **中控屏单屏语音隔离**：`xiaomi.controller.oh4w` 无极客版语音事件，统一在主网关建 `4/e1` 虚拟事件（`<AREA>_<Intent>`），再在 App 建手动控制并在目标单屏「训练计划」绑多说法 + `自定义设备` 锁单屏（详见 [xiaoai-voice-and-scene-mapping.md](references/xiaoai-voice-and-scene-mapping.md)）。

### 3. 画布防冲突 & 中文方案确认
1. 调 `mijia_browser_canvas({ action: "status" })` 探活 MV3 扩展：`connected: false` 提示加载 `<REPO_ROOT>/extension` 且勿刷已登录页；`hasUnsavedChanges: true` 先征询保存/放弃或 `read_draft` 读草稿。
2. **确认分流**：改/删已启用规则或有叠加/互斥歧义时，先大白话列清「**触发 → 条件 → 动作（精确设备与数值）→ 退出/恢复**」确认后再写；边界明确的新建规则直接 `enable: false` 草稿落库并切出画布待核验启用。

### 4. 按需查证设计与一轮写入
动手前拆解「触发、状态、变换、条件、动作、退出、恢复」，按 [index.md](references/index.md) 只读最小参考集：
- 语音训练与交接：[xiaoai-voice-and-scene-mapping.md](references/xiaoai-voice-and-scene-mapping.md)
- 区域批量灯控与模块化：[room-batch-lighting-template.md](references/room-batch-lighting-template.md)
- 变量作用域 `R<规则ID>`：[variables-lifecycle.md](references/variables-lifecycle.md)
- 紧凑规则文本与宏：[rule-text-format.md](references/rule-text-format.md)
- 灯光护栏与硬件范式：[home-lighting-and-safety.md](references/home-lighting-and-safety.md) / [lessons-learned.md](references/lessons-learned.md)
- 节点 JSON 与函数全集：[mijia-complete-reference.md](references/mijia-complete-reference.md)（51KB 大文档，**切勿全量读取**，仅在查 `raw` 节点或函数时按章节切片检索）

**写入工具选择**：
- **新建规则（首选紧凑 `text`）**：调 `mijia_create_graph({ name, enable: false, text })`——引擎一轮完成解析、结构/设备能力/变量三校验、自动布局、`changeGraphConfig(enable=false)` 原子停用、快照落盘并返回 `layout`，无需事后重复补跑校验（`mijia_validate_graph` / `mijia_validate_graph_capabilities` 仅用于未落库 JSON 预检或存量排障）；超 10 个超大 `raw` JSON 节点才走 `mijia_graph_draft_begin` → `mijia_graph_draft_append` → `mijia_graph_draft_commit`。
- **修改已有规则**：调 `mijia_get_graph({ id, format: "text" })` 取得返回的 `hash` 与 `layoutHash`，作为 `baseHash` / `baseLayoutHash` 传给 `mijia_patch_graph` 一次改完（固件升级报旧 URN 失配时改用 `mijia_put_graph_text` 刷新 URN）。
- **结构约定**：多源汇入同一输入口经 `signalOr` 归一化保手机 App 可编辑；云端天气用虚拟事件写全局变量桥接；关窗等动作前查实时状态防重发；公共预设拆 `4.e1`/`4.a1` 原子模块禁环路。

### 5. 落库核验、启用交接与每轮首尾门禁
1. 写/改/删前自动留快照至 `backups/`（`mijia_list_snapshots` + `mijia_rollback_snapshot` 回滚）；直接核验写入回执的 `layout`（`overlaps` 为空、`edgesThroughCards == 0`）与 `enable` 状态（仅手工传 `positions` 预览坐标时单调 `mijia_check_layout`）；查运行日志用 `mijia_get_log({ graph, minutes, summary: true })`。
2. **启用后手机端交接清单（硬门禁）**：规则启用并写总账后，必须运行 `node scripts/audit-ledger.mjs --handoff --area "<区域>"`（或 `--ids <id1,id2>` / `npm run handoff:ledger`）原样输出手动控制、训练计划、天气桥接或纯本地说明，禁手抄漏项。
3. **每轮首尾组件**：所有未确认闭环项（`OPEN` 与 `DEFERRED`）记入 `data/00_自动化总账.md` 待确认专节，严禁脑补代确认；每轮回复运行 `node scripts/audit-ledger.mjs --turn-chrome`（或 `--reminder-only` / `--footer-only` / `npm run footer:ledger`），开头原样弹未闭环提醒，最底部固定附 1 行快捷台账底栏。

### 6. Chrome 画布免刷新联动与服务重启守则
- 网页 `connected: true && loggedIn: true` 时调 `mijia_browser_canvas({ action: "focus_rule", id, name })` 免 F5 切画布，核验 `actionResult.switched === true` 与 `activeRuleName` / `nodeCount`。
- 改 `extension/` 仅刷扩展；改 `src/` 需重启 `mijia-geek-studio-mcp` 前**必须先提醒用户**（会断 `ECJPAKE` 会话，重启后需新 6 位码）。

### 7. 总账代码化审计与错题自愈
1. 更新 `data/00_自动化总账.md` 后必跑 `npm run audit:ledger`（支持 `--no-html`）校验第 2/3 节状态一致、无漂移与无重复 ID，自动同步 `data/ledger-preview.html`。
2. 新踩坑根因记入 `docs/lessons-and-fixes.md` 并转化为源码、脚本或测试硬修复。

---

## 二、 高频节点速查与必避坑位

| 页面卡片名 | 节点类型 | 核心端口（点分隔 `"id.port"`） |
| :--- | :--- | :--- |
| 当-如果-就 | `condition` | 输入 `trigger` / `condition`（缺一不执行 `met`）；输出 `met` / `unmet` |
| 查询当前状态 | `deviceGet` | 输入 `input`；输出须同时含 `output` 与 `output2`（`output2` 禁连状态节点） |
| 状态与 / 或 / 非 | `logicAnd` / `logicOr` / `logicNot` | `input0..N` 或 `input` → `output` |
| 任一事件（事件或） | `signalOr` | `input0..N` → `output` |
| 本规则启用时 / 切换模式 | `onLoad` / `modeSwitch` | `output` / `input` → `output0..N` |

**必守规则**：
- 节点 ID 仅限 `[0-9a-zA-Z]`；无输入源节点（`deviceInput`、`alarmClock`、`timeRange`、`onLoad`、`varChange`、`deviceInputSetVar`、`nop`）禁接上游连线。
- `dtype`：`bool→boolean`、`uint8/int32→int`、`float→float`；枚举整数属性必用 `include` 数组；`*SetVar` 的 `dtype` 写 `number`。
- `deviceGet` 有 10 秒级缓存，写完勿同链立读；`statusLast` 禁接 `signalOr`；`delay` 以整数 `props.timeout`（ms）为准；双向同步必须 `preload: false`。
