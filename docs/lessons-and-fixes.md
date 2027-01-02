# 错题自省与系统改进记录

> 原则：每次出错、踩坑或发现盲区，**不能只记在本子里**，必须把根因转化为对源码、脚本、`spec-overrides.json` 或 `SKILL.md` 的硬性修复，保证同类问题下一次自动免疫。

## 1. [2026-12-21] 空作用域查询 `getVarList("global")` 报错中断全屋扫描
- **现场**：网关从未建过全局变量时，`mijia_get_variables(scope="global")` 返回 `Scope global does not exist`，导致 `export-dashboard.py` 崩溃退出。
- **根因**：把“尚未初始化的空变量作用域”当成了异常错误抛出。
- **已落地的改进**：
  1. `scripts/export-dashboard.py` 已捕获该报错并安全降级为空列表 `[]`；
  2. 后续代码迭代时在 `src/core/tools/variable.ts` 的 `getVariables` 中对 `Scope ... does not exist` 返回空数组。

## 2. [2026-12-21] 灯具电源属性识别被 `"Remote Control"` 子串污染 & 遗漏中控屏小爱能力
- **现场**：`export-dashboard.py` 用 `"on" in desc` 匹配开关，误命中了 `Remote Control`（字母里包含 `on`）导致写入了 `6/1`（遥控器可添加开关），漏掉真正的 `2/1 Light-Switch Status`；同时 `is_xiaoai_bridge` 只查 `:speaker:`，漏掉了自带小爱和执行文本指令的 5 块 `小米智能中控屏`（`:control-panel:`）。
- **已落地的改进**：
  1. 已修改 `scripts/export-dashboard.py`：电源属性精确匹配 `-switch status` / `light-switch` / `siid=2,piid=1`；中控屏纳入小爱桥接识别并重跑生成台账；
  2. 铁律固化：写任何设备控制规则前，一律复核 `mijia_get_device` 原始 `siid.piid` 描述，不轻信缩写摘要。

## 3. [2026-12-21] 批量 `mijia_get_device` 传 `detail="full"` 触发 40KB 输出截断
- **现场**：一次查询 5~10 台复杂灯带（含大量自定义服务）时，返回文本超过 `MAX_RESULT_BYTES (40,000)` 被截断，导致 JSON 解析失败。
- **已落地的改进**：`export-dashboard.py` 已改为 `detail="summary"` + 每批 3 台 + 异常拆单台兜底；平时交互查询多设备优先用 `detail="summary"` 或指定 `siids`。

## 4. [2026-12-21] 极客版「指定中控屏语音触发」的平台边界
- **事实核查**：`小米智能中控屏 (xiaomi.controller.oh4w)` 的 MIoT Spec 事件仅有左/中/右物理按键单击和人体感应，**不存在语音关键词触发事件**。
- **已落地的改进**：明确采用「中枢网关虚拟事件 + 米家 App 对应中控屏个人训练」双边接力方案，并按 `<区域>_<意图>` 命名虚拟事件写入总账，防止多屏串台。

## 5. [2026-12-21] `browser-bridge.py` `focus-rule` JS IIFE 拼接 `lstrip("(")` 语法错误
- **现场**：首次执行 `mijia_browser_canvas(focus_rule)` 返回 `actionResult: null`，排查发现 `js.strip().lstrip("(")` 把 `(() => {` 开头的两个左括号全剥掉，导致页面 `eval` 静默语法失败。
- **已落地的改进**：将 `FIBER_FINDER_BODY` 拆成无外层括号的函数体，同步/异步场景分别显式拼接 `(() => {` 与 `(async () => {`。

## 6. [2026-12-21] Windows `opencli.cmd` 多行 JS 截断与 Chrome 多窗口 `bind` 串页
- **现场**：真机复测 `browser-bridge.py status --deep` 与 `focus-rule` 时，多行 JS 参数在 Windows `opencli.cmd` 批处理入口被换行截断（`SyntaxError: Unexpected token ')'`），且 Chrome 存在多个窗口时 `opencli browser bind` 误附着到 `about:blank` / 扩展空闲页导致返回 `null`。
- **已落地的改进**（已在 `scripts/browser-bridge.py` 修复并真机验证通过）：
  1. 新增 `collapse_js()` 将无单行注释的 JS 压为单行，彻底规避 `.cmd` 参数换行截断；
  2. `eval_in_tab()` 先解绑残留 `mijia-studio` 会话，通过 `windows.update(focused:true)` + `tabs.update(active:true)` 聚焦目标窗口与标签页，再执行 `bind` 并强制校验 `identity.tabId == tab.id`；
  3. 对 `data` 字符串返回值做 `json.loads` 解包，未登录时输出明确中文提示。

## 7. [2026-12-21] 网关 `setGraph` 新建规则默认以启用态落盘
- **现场**：调用 `mijia_create_graph` 虽向 `setGraph` 传入 `cfg.enable=false`，但经 `mijia_get_graphs` / `mijia_get_graph` 复核发现网关侧仍将新建规则置为 `enable: true`（而 `changeGraphConfig` / `mijia_toggle_graph` 才真正生效停用）。
- **已落地的改进与规范**：创建完新规则后必须复核 `mijia_get_graphs` 状态，若需保持草稿待启用，应显式补调 `mijia_toggle_graph(enable=false)`，避免未经核验的传感器联动提前在真机触发；所有测试规则均需核对并置为 `[禁用]` 与总账对齐。

## 8. [2026-12-21] 彻底替换 `opencli` 浏览器子进程链，升级为 Chrome MV3 扩展 + `/canvas/*` 长轮询直连
- **现场**：`opencli` 方案每次画布联动需拉起 `python` + 多次 `opencli` 子进程，不仅串行耗时高，还会在多窗口时弹出 `OpenCLI Browser` 空闲窗口并抢占 Windows 前台焦点。
- **已落地的改进**：
  1. 新增 `src/mcp/canvasBridge.ts` 并在 `src/mcp/http.ts` 中挂入 `/canvas/poll`、`/canvas/heartbeat`、`/canvas/result`、`/canvas/status`、`/canvas/command`（复用 `127.0.0.1:3790` 常驻服务与现有 Host/Token 安全校验）；
  2. 重构 `src/mcp/tools/misc.ts` 的 `mijia_browser_canvas` 为直连 `CanvasBridgeHub`（stdio 模式走 HTTP `/canvas/command`），彻底移除对 `opencli` 与 `scripts/browser-bridge.py` 的调用；
  3. 在 `extension/` 下落地轻量 MV3 扩展（`manifest.json`、`background.js`、`content-relay.js`、`content-main.js`），利用 `MAIN` / `ISOLATED` 双世界通信与 Background SW 绕过内网 PNA/CORS，实现零弹窗、零抢焦点、免 F5 切换画布（< 50ms 级响应），并仅对确认匹配「米家自动化极客版」的页面激活心跳，忽略 NAS/路由器等其他 `192.168.*` 页面。

## 9. [2026-12-21] Chrome MV3 `content_scripts[].matches` 不支持 IP 段后缀通配符
- **现场**：首次在 `chrome://extensions` 加载 `<REPO_ROOT>/extension` 时，Chrome 报错 `Invalid value for 'content_scripts[0].matches[0]': Invalid host wildcard`。
- **根因**：Chrome Match Pattern 规范只允许 `*` 作为完整主机名或域名前缀（如 `*.example.com`），不允许 `http://192.168.*/*` 这种末尾通配符。
- **已落地的改进**：将 `extension/manifest.json` 的 `matches` 改为精确中枢网关地址 `http://<GATEWAY_IP>/*`（仓库以 `extension/manifest.template.json` 模板形式跟踪）并通过 JSON 校验与加载；同步把该规范、小爱车控/声纹词冲突与技能精简重构沉淀进 `mijia-geek-studio` Skill。

## 10. [2026-12-21] 禁止凭灯组名猜测“已包含单灯”，且 Mesh 2.0 全屋不加 `300ms` 延时
- **现场**：某区域配置全开/全关灯时，仅凭名称猜测灯组（如 `group.<example_id>`）已包含周边几盏射灯而跳过单灯，实机测试导致相关筒射灯未点亮；同时保守套用了 Mesh 1.0 的 `300ms` 分批延时，造成全屋蓝牙 Mesh 2.0 亮灯有明显分批延迟感。
- **已落地的改进**：
  1. 区域全开/全关规则改为包含该区域**全部灯组 + 全部独立灯具**（`2/1=true/false` 为幂等赋值，全覆盖保证零遗漏），同时删除所有 `300ms` 延时节点改单触发器直连并发；
  2. 同步修改 `references/room-batch-lighting-template.md`：Mesh 2.0 环境默认无延时并发；「全开/全关某区域所有灯」场景下，在无法读取网关组内真实成员清单时，**必须同时覆盖灯组与该房间全部单灯，绝不凭名字剔除单灯**。

## 11. [2026-12-23] MV3 扩展 `focus_rule` 在首页 `#/` 假报成功且画布空白
- **现场**：极客版页面停留在 `#/` 首页时，调用 `mijia_browser_canvas(action="focus_rule")` 返回 `switched: true`、`url: "#/graph/<id>"`、`activeRuleName: ""`，但浏览器中并未渲染出新规则画布。
- **根因（经极客版前端运行时分析实证）**：
  1. 极客版将编辑器实例直接挂在 `window.editor`（`window.editor.graphTool`），但网关控制器 `kd` 位于 webpack 5 模块缓存（`self.webpackChunkai_config`）中，首页 `#/` 下旧版 React Fiber 扫描找不到 `kd` / `graphTool`，导致 `graphTool.rules` 未刷新；
  2. 切入 `#/graph/:id` 后，画布组件 `Hh` 调用 `graphTool.setGraphConfig(id)`：若 `rules` 不含新建规则，`setGraphConfig` 会在改写 `this.id = id` 后直接 `return` 导致白屏，且再次切换同一 ID 会因 `if (this.id === t) return` 短路卡死；
  3. 旧版脚本改完地址栏后直接用 URL `hashId` 假报 `switched: true`，未校验画布加载结果。
- **已落地的改进（`extension/content-main.js` v1.0.1）**：
  1. `getGraphTool()` 直取 `window.editor.graphTool`，`getKd()` 通过 `self.webpackChunkai_config` 遍历模块缓存精准获取 `kd`（保留 Fiber 扫描回退）；
  2. `getStatusPayload()` 不再以 `Boolean(graphTool)` 误判登录态（因登录页已初始化 `window.editor`），且仅在画布页返回 `activeRuleId`；
  3. `focusRulePayload()` 改为「拉最新列表写入 `graphTool.rules` + 顺带触发首页 `updateRuleList` + 清 `_graphMap` 缓存并重置 `graphTool.id = 0` 破短路 + 跳转路由 + 按需显式 `await graphTool.setGraphConfig(id)` + `window.update(true)` + 轮询校验 `.graph` DOM 与 `graphTool.graph.id`」闭环，未渲染完成绝不报假成功。

## 12. [2026-12-24] 开源演示视频 OpenFilm 原生编排、真实音画对齐与离线声音克隆规范
- **现场**：早期流水线出现过度堆工具链（跳过 OpenFilm 直接拿 HyperFrames 浏览器慢渲）、用脚本模拟假镜头（`C01`/`C02`）替代 `21-21-28.mp4` 真实操作、塞入灰底 PPT 指标卡、以及 OpenFilm 初版 `.class` 定位失效导致 PiP/分屏被拉成全屏且留下空圆环等问题。
- **根因**：
  1. OpenFilm `SPEC.md §1` 严格要求非全屏元素（PiP、竖屏双屏、三路实证）的 `left` / `top` / `width` / `height` 必须写在行内 `style="..."`，放在 `<style>` 的 CSS class 内会被忽略；
  2. 没有先抽接触表和波形（`timeline_view.py` + `silencedetect`）就盲目剪辑，导致咳嗽残留（如 `0387` `25.5–32.6s`）、`C03` 前 `4.5s` 空白等待帧误用、`0381` 开灯接续点未从 `12s` 起播等硬伤；
  3. 用 HTML 整页悬浮字幕替代 OpenFilm 原生 `<track kind="captions" src="captions.vtt">` 导致在 Studio 里无法双击编辑。
- **已落地的改进**：
  1. 全流程收口至原生 **OpenFilm 工程**（`<REPO_ROOT>/video-project/openfilm-mijia/film.html` + 次时间轴 `timelines/Hero-15s/film.html`），100% 启用 `21-21-28.mp4` 前 5 分钟真实录屏 + 真实手机/智能屏/射灯实拍 + `C03` 有效台账段（`t=4.6s` 起），彻底移除 `C01`/`C02` 假镜头与灰底 PPT 卡片；
  2. 所有非全屏镜头改用行内 `style` 精确定位，PiP 外圈呼吸环独立成 `pages/pip_ring.html` 并与 PiP 时间窗 1:1 绑定（0 空圆环）；字幕改用可编辑 WebVTT `<track kind="captions">` 固定在左下安全区；
  3. 利用本地 `<INDEX_TTS_DIR>`（`IndexTTS-2.5`，须 `chdir` 到其根目录并设 `HF_HUB_OFFLINE=1`）提取作者领麦 10s 参考音，精准克隆生成 `"Mijia Geek Studio"` 补全 3s 脉冲卡口误；BGM/SFX 走 `openfilm media get` 内置 CC0 曲库并用 `openfilm film look --loudness=-16 --apply` 锁定 `-16.1 LUFS / -1.0 dBTP`；
  4. 个人复用方法论同步沉淀为 OpenFilm 个人 Skill：`<OPENFILM_SKILLS>/openfilm-swiss-demo/SKILL.md`。

## 13. [2026-12-24] 规则启用后缺「手机 App 交接清单」强制输出与总账第 2/3 节状态漂移
- **现场**：某房间 4 条语音规则（如 `<AREA>_Arrive_LightsOn` 等）已在网关启用并在 `data/00_自动化总账.md` 第 2 节标为 `启用`，但回复末尾未直接给出可照抄的手机 App 绑定待办清单，且第 3 节仍停留在 `待启用 & App 绑定`；同时另一区域 2 条语音规则仍处于 `已启用（App 绑定待核）`，切换房间后未被置顶提醒。
- **根因**：旧版 `SKILL.md` v1.4 只管到“落库 + 画布 + 写总账”，缺少：① 启用后按触发类型强制向用户输出手机 App 交接清单（以及未闭环待办置顶提醒）；② 总账第 2 节（极客版规则总账）与第 3 节（语音/手动控制总表）的启停状态一致性审计及「网关规则状态 / App 配套状态」分列。
- **已落地的改进**：
  1. `.agents/skills/mijia-geek-studio/SKILL.md` 升级至 `1.5`：在 Step 5 新增「启用后手机端交接清单（强制硬门禁，按触发类型分流）」（覆盖 `4.e1` 虚拟事件、`*_Weather_*` 云端天气桥接、纯本地无线开关/传感器/定时三类及未闭环置顶提醒）；在 Step 7 新增「总账双表一致性审计」硬规定；
  2. `.agents/skills/mijia-geek-studio/references/xiaoai-voice-and-scene-mapping.md` 新增「四、标准回复交接模板（Agent 必抄输出）」，固化手动控制表 + 中控屏训练表 + 单屏隔离核对项 + 云端天气桥接表；
  3. `AGENTS.md` 在「核心工作纪律 → 4. 安全写入闭环」补齐对齐项；
  4. 本地私密总账 `data/00_自动化总账.md` 第 3 节拆清「网关规则状态」与「App 配套状态」两列，修正已启用语音规则的状态漂移（标注 `启用` / `已启用（App 绑定待办）`），核对第 2/3 节 100% 一致，并在文末变更流水登记本次修复。

## 14. [2026-12-26] 米家 App「产生虚拟事件」全量报「此内容不可用，请重新编辑」：实为小米云端后台 Bug
- **现场**：在米家 App 新建手动控制并添加「中枢网关 → 产生虚拟事件」时，无论输入 `AREA_Arrive_LightsOn`、更换前缀还是任意其他区域命名（字符数严格匹配无隐藏空格），点击 `✓` 均在 1 秒内弹出 `此内容不可用，请重新编辑`。进一步对照发现：换另一台中枢网关同样报错，切 `5G` 蜂窝网络也报错，但**原有已建好的手动控制全部能正常执行**。
- **根因与误判复盘**：
  1. 排查初期曾先后怀疑「某双字母前缀命中敏感词」及「当日 iOS 米家 App 更新引入的本地回归 Bug」；
  2. 经用户联系米家官方客服确认：**真正根因是小米官方后台服务 Bug**（非 App 本地版本、非敏感词、非单台网关或家庭网络问题），小米工程师定位修复后即恢复可用。
- **已落地的改进**：
  1. 在 `.agents/skills/mijia-geek-studio/references/xiaoai-voice-and-scene-mapping.md`「三、高频避坑要点」新增第 `3` 条标准分诊流程：遇到同类报错先做「字数/换短词/换网关/切 5G/测旧命令」4 步快速分诊，命中全量拦截时直接提醒用户带截图/录屏联系**米家官方客服**核查云端后台故障，**不误导其重启/重置/解绑网关**，也避免过早归咎当日 App 更新；
  2. 同步写入本地私密总账 `data/00_自动化总账.md` 变更流水与「五、常见外部故障排障提示」。

## 15. [2026-12-26] 待确认事项漏提、未覆盖暂缓项、规则名与手动控制名漂移 → 代码化审计闭环
- **现场**：
  1. 此前的提醒规则只盯着总账第 3 节「语音/手动控制待办」，漏提醒了纯本地设备的硬件实测映射（如双路窗帘左右路与日/夜帘对应关系）；
  2. 用户口述“手动控制做完了”后，若不拆开粒度极易误把“中控屏训练计划”一并代确认；
  3. 仅靠文档口头约束难以防止总账第 2/3 节状态漂移及「极客版规则名 ↔ App 手动控制名」长期不一致（存在仅差连字符 `-` 或用词不同的情况）。
- **根因**：缺乏可执行的自动化校验脚本，且 `SKILL.md` 未强制把 `OPEN` 与 `DEFERRED`（以后再说）全部放在每轮回复**开头**做友好提醒。
- **已落地的改进（代码化）**：
  1. 新增零依赖审计脚本 `scripts/audit-ledger.mjs`（注册 `npm run audit:ledger`），支持 `--json` / `--strict` / `--reminder-only`，自动完成：① 第 2/3 节规则 ID 与启停状态一致性审计（不做强制命名差异检查，命名按用户偏好维持现状）；② 从「待确认事项」专节提取全部 `OPEN` 与 `DEFERRED` 项并渲染为高可读性的分区表格开头友好提醒；
  2. 新增单元测试 `tests/audit-ledger.test.ts`（纳入 `npm test`）；
  3. 升级 `.agents/skills/mijia-geek-studio/SKILL.md` 至 `1.7`，同步 `references/xiaoai-voice-and-scene-mapping.md` 与 `AGENTS.md`：固化「`OPEN` + `DEFERRED` 全部每轮开头友好提醒」「拆开确认粒度」「收尾必跑 `npm run audit:ledger`」。

## 16. [2026-12-26] 将交接清单与重复 ID 校验全部收口进脚本，减少 LLM 自由发挥偏差
- **现场**：即便有了 Markdown 模板，依赖模型每次手动抄表生成 App 交接清单、逐条核对天气桥接和纯本地规则说明、或肉眼检查重复规则/事件/待确认编号，仍存在漏项和格式漂移风险。
- **已落地的改进（代码化）**：
  1. 扩展 `scripts/audit-ledger.mjs` 新增确定性 `--handoff` 生成器（支持 `--area` / `--ids` 及 `npm run handoff:ledger`）：直接从本地总账自动输出「手动控制表 + 中控屏训练表 + 单屏隔离核对项 + 云端天气桥接表 + 纯本地规则说明」；
  2. 新增重复 ID 检测（重复规则 ID / 重复虚拟事件 ID / 重复待确认编号），纳入 `--strict` 失败条件；
  3. 升级 `.agents/skills/mijia-geek-studio/SKILL.md` 至 `1.8`，同步 `references/xiaoai-voice-and-scene-mapping.md`、`AGENTS.md`、`package.json` 与 `tests/audit-ledger.test.ts`（含 `--handoff` 与重复检测单测）。

## 17. [2026-12-26] 本地总账离线可视化 HTML 与 MD 自动同步（零外部依赖）
- **需求**：纯 Markdown 总账条目增多后扫读不便，需要一个与 `data/00_自动化总账.md` 严格同步的可视化网页，保留 `App 手动控制名` 与 `极客版规则名`（去掉 `差异` 列），同时支持「全部区域 / 分区显示」与亮/暗双主题。
- **已落地的改进**：
  1. 扩展 `scripts/audit-ledger.mjs` 全量解析第 1~6 节（节点、规则、语音映射、全局变量、变更流水、常见故障提示、待确认事项），默认运行自动同步导出 `data/ledger-preview.html`（`--reminder-only` / `--handoff` / `--json` 保持纯只读无副作用），并提供 `--export-html`、`--no-html`、`--html-out` 与 `--watch`（`npm run ledger:watch` 防抖监听）；
  2. 新增 `scripts/render-ledger-html.mjs`（零外部依赖单文件 HTML 渲染器），对齐 Swiss/Monolith 视觉（亮色 `#f9f9f9/#ffffff/#000000`，暗色 `#131313/#1b1b1b/#e2e2e2`，`4px` 圆角、细线边框、零阴影），支持 `表格/卡片`、`混排/分区显示`、搜索 `/` 快捷键、点击复制 ID、一键复制待确认 Markdown 清单，并做严格 HTML 与 JSON 脚本边界转义防 XSS；
  3. 将 `data/ledger-preview.html` 加入 `.gitignore`，升级 `SKILL.md` 至 `1.9`，同步 `AGENTS.md`、`package.json` 与 `tests/audit-ledger.test.ts`。

## 18. [2026-12-28] 每轮回复末尾自动附带代码化「快捷台账底栏」
- **需求**：纯对话交互缺少随时点开的视觉锚点，希望无需用户手动呼出，每轮回复最底部都固定附带 1 行简洁的台账快捷链接（可视化总账 / 全屋设备表 / 总账 MD / 极客版画布）。
- **已落地的改进（代码化、零硬编码私密路径/IP）**：
  1. 扩展 `scripts/audit-ledger.mjs` 新增 `formatQuickLinksFooter()`（按总账路径动态生成 `file:///` 链接，自动探测 `devices-preview.html` 存在性，并从 `GATEWAY_URL` 或总账第 1 节主中枢网关说明动态提取局域网地址，不向仓库硬编码任何个人路径或 IP）；
  2. 新增纯只读无副作用 CLI 参数 `--footer-only`（`npm run footer:ledger`）与 `--turn-chrome`（一次取齐每轮开头待确认提醒 + 末尾快捷底栏），`--json` 输出同步返回 `footerMarkdown`；
  3. 在 `tests/audit-ledger.test.ts` 补全底栏生成与 `--footer-only` / `--turn-chrome` 单元测试，升级 `SKILL.md` 并同步写入 `AGENTS.md` 硬规范。

## 19. [2026-12-28] 盘点提速、单色温灯带护栏、升降帘极速四拍循环与节律防误停
- **现场与实证**：
  1. 网关未连接态盘点全屋自动化时，脚本直接展开 `data/home-profile.yaml`（含大量 `lighting_caps.mode.values` 枚举）触发 90KB+ 截断并反复扫 `backups/`，导致首轮响应偏慢；
  2. 无线三开（`xiaomi.switch.2wpro3` / `2w3`）实测仅支持 `Click / Double Click / Long Press` 离散脉冲、**无松手（Release）事件**，且开启多击带来约 `0.35s` 单击等待延迟，用于升降日夜蜂巢帘时停位不够干脆；
  3. 现场确认全屋多条灯带虽配双色温驱动器，但物理灯带为**单色温**，下发 `2/3` 色温无实际效果；此外手机 App 改名后网关 `getDevList` 设备名缓存滞后；
  4. 公共卫生间升级为「短按开/关 + 任意键双击进退日间照明 + 长按全关」并要求关掉日出自动开底光时，原定时规则同时维护 `$*Daytime` 昼夜分档变量，若整条禁用会破坏深夜柔光。
- **已落地的改进（脱敏写入 Skill，遵守渐进披露）**：
  1. 升级 `.agents/skills/mijia-geek-studio/SKILL.md` 至 `1.11`：固化「先直读总账、严禁全量转储 `home-profile.yaml`、`did` 优先防改名缓存滞后、单色温灯带禁盲写 `2/3` 色温、删定时开灯禁误停节律变量」等硬护栏；
  2. 在 `.agents/skills/mijia-geek-studio/references/home-lighting-and-safety.md` 新增「二、已验证高频交互范式」，沉淀经真机验收跨房复用的三大模板：① 升降日夜蜂巢帘「方案 A 极速单键四拍循环 + 实时 `2/4`/`3/4` 状态监听」与起床 `67%/0%` 透光比例；② 卧室床头右键「分时起夜/起床 + 长按全关」；③ 公共卫生间三键「三态多击 + `signalOr` 汇合 + 节律安全裁剪」；
  3. 在 `.agents/skills/mijia-geek-studio/references/lessons-learned.md` 追加单色温灯带与改名缓存避坑准则，并同步更新 `references/index.md` 索引描述。

## 20. [2026-12-30] 修正双色温驱动单路分流机理、杜亚卷帘枚举反差、`$R.bri` 调光模板与 URN 刷新
- **现场与实证**：
  1. 现场核实双色温驱动器下挂单色温物理灯带时，灯珠仅接在冷白（`CW / 6500K`）单路，色温滑块本质上参与功率分流（`100% + 6500K` 才是物理最亮，压低色温会分流至空载通道变暗），推翻了第 19 条中“下发色温无视觉变化”的旧假设；
  2. 为杜亚智能卷帘控制器 WF（`dooya.motor.dc1545`）部署方案 A 极速单键四拍循环时，实查 Spec 发现其控制 `2/1` 为 `0关/1停/2开`、状态在 `2/2`，与双电机日夜蜂巢帘（`2/1` `0停/1开/2关`、状态 `2/4`）枚举顺序完全不同；
  3. 对多灯分时调光（起夜 50% / 日间显式回 100%）采用本规则变量 `$R.bri` + `signalOr` 汇入单套 `on -> set 2/2=$R.bri` 扇出，节点数减半且后期调参只改 1 处；
  4. 用 `mijia_patch_graph` 修改旧规则时因灯带固件升级触发旧节点 URN 失配报错，改用 `mijia_put_graph_text` 整文重写后按实时设备表自动刷新全部 URN 并一次过检；
  5. 新增本地楼层与空间分区配置文件 `data/spatial-zones.yaml`（纳入 `.gitignore`）解决跨会话重复口述楼层/公共区/排除设备问题。
- **已落地的改进（全脱敏写入规则与 Skill）**：
  1. 更新 `AGENTS.md`：将 `data/spatial-zones.yaml` 纳入台账优先查阅与 `.gitignore` 隐私隔离清单；
  2. 升级 `.agents/skills/mijia-geek-studio/SKILL.md` 至 `1.12`，同步修正 `references/home-lighting-and-safety.md` 与 `references/lessons-learned.md`：更正双色温驱动单路分流机理、补充杜亚 WF vs 日夜帘方案 A 枚举对照、新增 `$R.bri + signalOr` 分时调光防重复模板，以及 `mijia_put_graph_text` 刷新旧 URN 排障方案。

## 21. [2027-01-02] 全链路红绿灯治理：`createGraph` 原子禁启用与返回布局、`setup` 契约统一及 Skill 渐进披露瘦身
- **审计发现（红灯实测定位）**：
  1. `src/core/tools/graph.ts` 的 `createGraph()` 先执行 `setGraph` 即立刻拍 `v1` 快照返回，未在底层补调 `changeGraphConfig(enable=false)`，导致小米网关侧 `setGraph` 自动启用规则产生竞态窗口，且迫使 `SKILL.md` 让模型每次新建后手工追加 `mijia_get_graphs` + `mijia_toggle_graph` + `mijia_check_layout`（白费 3~4 次 RPC 往返并产生 `v1/v2` 重复快照）；
  2. `scripts/setup.mjs` 的 `callMcpTool` 使用 `contentText.indexOf("{")` 截取 `mijia_get_devices` 默认 Markdown 返回体导致 `JSON.parse` 崩溃，且导出的 `home-profile.yaml` 缺失 `light_groups:` / `cloud_bridge_speakers:` / `model`，与 `examples/home-profile.example.yaml` 及 `SKILL.md` 三方分裂；此外工作区已含 `.agents/skills/mijia-geek-studio` 时向全局目录重复复制散装 Skill，直接触发 `audit-skills.mjs --strict` 失败；
  3. `scripts/audit-ledger.mjs` 在完全缺失 `## 二、` 核心规则章节的残缺 Markdown 上误报 `ok: true`（假绿灯）；`scripts/audit-skills.mjs` 仅扫描顶层 `SKILL.md` 链接，漏检 `references/*.md` 内部死路径、未索引孤儿文件与失效仓库路径；
  4. `SKILL.md`（`15,961 B`）存在 `mijia_status(verify=true)` 与 `mijia_get_graph`（`baseHash`/`baseLayoutHash`）返回字段失配、`--turn-chrome` 重复指令、创建后冗余双校验，以及 `references/room-batch-lighting-template.md` 残留 7 间私宅房间硬编码。
- **已落地的改进（16 项 Pytest 红→绿 + 275 项 TS 单测全绿）**：
  1. `src/core/tools/graph.ts` + `src/mcp/tools/graph.ts`：`createGraph()` 在 `setGraph` 后、`captureRuleSnapshot` 前对 `enable=false` 新规则原子调用 `changeGraphConfig(enable=false)`，并直接透传 `arrangeNodes().report` 精简 `layout` 摘要与 `enable` 状态；
  2. `scripts/setup.mjs` + `examples/*`：复用 `structuredContent` + `response_format: "json"`，统一 `home-profile.yaml` 与 6 节版 `automation-ledger.example.md` Schema，并在工作区已具备同名 Skill 时跳过全局散装复制；同时结合 Ponytail 审计删除零调用遗留文件 `scripts/browser-bridge.py`，将 `AGENTS.md` 统一至 `npm run export-ledger`；
  3. `scripts/audit-ledger.mjs` + `scripts/audit-skills.mjs`：拦截缺失 `## 二、` 核心章节的假绿灯；递归扫描 `references/**/*.md` 相对链接、`references/index.md` 索引覆盖率与仓库文件路径引用；
  4. 升级 `.agents/skills/mijia-geek-studio/SKILL.md` 至 `1.13`（由 `15,961 B` 压缩至 `9,782 B`，`-38.7%`）：对齐底层真实 Schema、移除冗余校验与手工补关动作、完成批量房间模板全脱敏及 `oh-my-sage` 残留清理；
  5. **二次对抗式独立复审收口**：
     - `scripts/setup.mjs`：Antigravity 挂载改为生成工作区隔离插件 `.agents/plugins/mijia-mcp/{plugin.json,mcp_config.json}`，彻底消除全局 `~/.gemini/antigravity/mcp_config.json` 错路与泄漏；补齐 `renderLedgerHtml` 的 `d.modelName` 回退（解决离线设备卡片全显「未知型号」）；
     - `src/core/tools/graph.ts` + `src/mcp/tools/graph.ts`：`createGraph` 停用草稿一律幂等补调 `changeGraphConfig(enable=false)`（覆盖 `resumedExisting` 重试路径），同步修正 `mijia_validate_graph_capabilities` 与 `mijia_create_graph` 工具描述，消除 Schema 与 `SKILL.md` 冲突；
     - `scripts/audit-ledger.mjs`：补齐「`## 二、` 存在但解析出 `0` 条规则」假绿灯拦截；
     - `references/*.md` + `tests/test_mijia_geek_studio_skill.py`：清零 `xiaoai-voice-and-scene-mapping.md` 与 `room-batch-lighting-template.md` 残留私宅标识，收紧全目录脱敏测试与正向返回契约测试。
