# 更新日志（Changelog）

本文件记录 **Mijia Geek Studio** 的版本迭代与重要改进，按发布时间倒序排列。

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
