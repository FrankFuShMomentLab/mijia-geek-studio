# 更新日志（Changelog）

本文件记录 **Mijia Geek Studio** 的版本迭代与重要改进，按发布时间倒序排列。

---

## [v1.2.0] - 2027-01-02（Skill `v1.13`）

### 核心引擎与 MCP 契约升级
- **新建规则原子停用与布局直出（`src/core/tools/graph.ts`、`src/mcp/tools/graph.ts`）**
  - `createGraph(enable=false)` 在 `setGraph` 后、`captureRuleSnapshot` 前一律原子补调 `changeGraphConfig(enable=false)`（覆盖新建与幂等重试路径），彻底消除小米网关 `setGraph` 自动启用新规则的安全竞态窗口，不再产生 `v1/v2` 冗余快照。
  - `mijia_create_graph` 与 `mijia_graph_draft_commit` 直接在返回体中透传 `enable` 与精简 `layout` 摘要，免去创建后额外的 `mijia_get_graphs` + `mijia_toggle_graph` + `mijia_check_layout` 多次 RPC 往返。
  - 同步对齐 `mijia_create_graph` 与 `mijia_validate_graph_capabilities` 的 MCP 工具描述，消除 Schema 与 Skill 指令冲突。

### 跨平台开箱与双审计门禁
- **一键向导与纯 Node 台账契约统一（`scripts/setup.mjs`、`examples/*`）**
  - `callMcpTool` 改用标准 MCP `structuredContent` + `response_format: "json"`，修复默认 Markdown 响应切片解析崩溃；同步统一 `home-profile.yaml` Schema（补齐 `light_groups:`、`cloud_bridge_speakers:`、`category`、`model`、`online`）与 `renderLedgerHtml` 的 `modelName` 回退显示。
  - Antigravity 客户端挂载改为自动生成工作区隔离插件 `.agents/plugins/mijia-mcp/{plugin.json,mcp_config.json}`，且在工作区已含 `.agents/skills/mijia-geek-studio` 时跳过全局散装 Skill 复制，保持全局上下文零污染。
  - 重写 `examples/automation-ledger.example.md` 为 6 节标准结构，开箱即可通过 `npm run audit:ledger`。
  - 清理零调用遗留文件 `scripts/browser-bridge.py`，将 `AGENTS.md` 台账导出入口统一至 `npm run export-ledger`。
- **总账与 Skill 双审计门禁加固（`scripts/audit-ledger.mjs`、`scripts/audit-skills.mjs`）**
  - `audit-ledger.mjs` 拦截缺失 `## 二、` 核心规则章节或解析出 `0` 条有效规则的假绿灯。
  - 新增 `scripts/audit-skills.mjs`（`npm run audit:skills` / `npm run clean:skills`）：支持工作区 Skill 嵌套重复检查、全局散装 Skill 打包/无损恢复，以及递归扫描 `references/**/*.md` 相对链接、`references/index.md` 索引覆盖率与仓库文件路径有效性。

### Skill 渐进披露瘦身与全量脱敏
- **升级 `.agents/skills/mijia-geek-studio/SKILL.md` 至 `v1.13`**
  - 体积由 `15,961 B` 压缩至 `9,782 B`（`-38.7%`），去重 `--turn-chrome` 重复指令，补齐 `51 KB` 完整节点参考大表的按需检索护栏，修正 `mijia_status` 与 `mijia_get_graph` 返回字段描述，并保留全部真机硬件护栏下沉至 `references/home-lighting-and-safety.md`。
  - 彻底清理 `references/room-batch-lighting-template.md`、`references/xiaoai-voice-and-scene-mapping.md`、`references/gateway-firmware.md` 与 `references/rule-text-format.md` 中的私宅户型/屏幕残留、死路径与上游仓库旧称，并补齐 `references/index.md` 全索引。

### 测试与工程记录
- TypeScript 单元测试扩展至 **275 / 275** 全绿（含 `tests/audit-skills.test.ts` 与 `createGraph` 原子停用/布局单测）。
- 新增全链路红绿灯评估测试套件 `tests/test_mijia_geek_studio_skill.py`（**16 / 16** 全绿，覆盖 4 项基线 + 12 项跨层行为/契约/脱敏护栏）。
- 更新 `docs/lessons-and-fixes.md` 第 21 条工程复盘记录。

---

## [v1.1.0] - 2026-12-28（Skill `v1.11`）

### 新增功能
- **代码化每轮「快捷台账底栏」与首尾固定组件（`scripts/audit-ledger.mjs`）**
  - 新增 `formatQuickLinksFooter()`：根据本地总账路径动态生成可点击的 `file:///` 链接，自动探测 `devices-preview.html` 是否存在，并优先从 `GATEWAY_URL` 或总账第 1 节主中枢网关说明中提取局域网地址，仓库内零硬编码个人路径或 IP。
  - 新增纯只读、无副作用的 CLI 参数 `--footer-only`（同步注册 `npm run footer:ledger`）与 `--turn-chrome`（一次输出开头待确认提醒 + 末尾快捷入口底栏）；`--json` 输出同步新增 `footerMarkdown` 字段。
- **沉淀经真机验收的三大高频交互范式（`references/home-lighting-and-safety.md`）**
  - **升降日夜蜂巢帘「方案 A 极速单键四拍循环」**：针对小米智能开关 Pro 三开无松手（Release）事件、开启多击有约 `0.35s` 延迟的硬件边界，固化「转无线 + 极速单击」配合 `$R.moving` / `$R.lastDir` 与实时状态属性 `2/4` / `3/4`（枚举 `include`）监听，规避 `deviceGet` 10 秒陈旧缓存，并附双电机起床透光位参考（遮光 `67%` / 纱帘 `0%`）。
  - **卧室床头右键「分时起夜 / 起床 + 长按全关」**：以独立全局时段变量 `$<room>BedNightWindow` 区分夜间低亮起夜与日间起床窗帘，全天候长按一键全关本室灯光并复位起夜态。
  - **公共卫生间三键三态范式**：短按开关各功能场景（保留 `$*Daytime` 昼夜柔光分档）、任意键双击进退日间氛围光、任意键长按经 `signalOr` 汇合强制全关，确保规则在手机 App 中仍可编辑。

### 优化与护栏
- **全屋盘点提速与名称缓存防呆（`SKILL.md` v1.11、`references/lessons-learned.md`）**
  - 固化「总账优先」盘点路径，离线态不再反复扫描 `backups/`；读取 `data/home-profile.yaml` 时禁止全量转储 `lighting_caps.mode.values`（避免 90KB+ 截断拖慢响应）。
  - 明确手机 App 刚改设备名时中枢网关 `getDevList` 缓存可能滞后，定位与写规则一律以永久 `did` 为准。
- **硬件能力与节律安全护栏**
  - 双色温驱动器下挂物理单色温灯带时，未确认支持真调色温前仅下发 `2/1` 开关与 `2/2` 亮度、不下发 `2/3` 色温。
  - 取消“日出自动开底光”等定时动作时，禁止整条禁用同时维护 `$*Daytime` 昼夜分档变量的规则，仅裁剪自动开灯分支。

### 测试与文档
- 在 `tests/audit-ledger.test.ts` 补全 `formatQuickLinksFooter`、`--footer-only`、`--turn-chrome` 与 JSON `footerMarkdown` 单元测试（272/272 全部通过）。
- 同步更新 `AGENTS.md`、`README.md`、Skill 参考索引 `references/index.md` 及 `docs/lessons-and-fixes.md`（#18、#19）。

---

## [v1.0.0] - 2026-12-26（Skill `v1.0` ~ `v1.9`）

### 核心能力
- **局域网直连引擎与 MCP 服务**：基于本地 ECJPAKE 协议直连小米中枢网关，支持紧凑规则文本解析、结构与真实设备能力校验、自动布局、增量快照与一键回滚，以及常驻 HTTP / stdio MCP 模式。
- **Chrome MV3 免刷新切画布扩展**：通过本地长轮询总线在已登录的极客版网页内直接切换目标规则，无需 `F5` 刷新，不掉登录态。
- **总账审计与离线可视化 HTML 仪表盘（`scripts/audit-ledger.mjs`、`scripts/render-ledger-html.mjs`）**：
  - 全量解析总账 6 个章节，校验双表状态一致、App「待启用」漂移及重复规则/事件/待确认编号。
  - 自动导出零依赖单文件离线 HTML 总账（亮白 / 暗黑双主题、全部/分区视图、表格/卡片切换、`/` 即时搜索、一键复制 ID 与待确认清单）。
  - 提供确定性手机 App 交接清单生成器（`npm run handoff:ledger`）与每轮开头未闭环友好提醒（`--reminder-only`）。
- **文档与可视化展示**：采用 Swiss Monochrome 风格的 `README.md` 与脱敏画布/实拍图示，并确立 `MIT + NO CLAUDE License (MITNC-1.0)` 开源协议与本地隐私文件 `.gitignore` 隔离规范。
