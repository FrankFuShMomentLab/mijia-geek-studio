# Mijia Geek Studio

让米家自动化极客版开启「口喷」编程模式——用说人话代替手机点到手软和网页蓝图“连连看”的本地 AI 编排工作台（MCP Server + Chrome MV3 免刷新画布同步扩展 + 全屋实战 Skill）。

> **许可证说明**：本项目采用 **`MIT + NO CLAUDE License (MITNC-1.0)`**（详见 [LICENSE](./LICENSE) 与 [CLAUDE.md](./CLAUDE.md)），欢迎开发者与非 Claude 系 AI Agent 自由使用与贡献，明确排除 Anthropic / Claude 系模型、客户端及训练管线。

---

## 为什么做这套工具

- **手机米家 App 编复杂规则太折腾**：家里设备一多，巴掌大的屏幕要在十几个页面间来回切换、复制、粘贴，经常点到后面前面设了什么自己都忘了；过几天回头再看密密麻麻一长串文字，根本读不懂、也难维护。
- **网页极客版像写代码搞“连连看”**：换到网页端画面虽然大了，但变成了类似 Unreal 蓝图的节点连线——自己拖几十张卡片、理清模块间的逻辑关系，动错一根线就要排查半天；在外部改完规则后，往往还得按 `F5` 刷新网页、重新输入 6 位一次性登录码。
- **直接说人话，让 AI 干脏活**：既然你明明知道家里的灯和传感器应该怎么联动，直接像聊天一样把场景告诉 AI Agent，参数核对、逻辑排布、防错备份、画布同步全部自动闭环。

---

## 核心特性

- **自然语言直出米家原生规范**
  支持 Google Antigravity (Gemini)、OpenAI Codex、Cursor、Windsurf、Hermes 等客户端。AI 生成的规则 100% 遵循米家原生节点规范，在手机米家 App 里照样可以随时点开查看或修改。
- **写前核对真实参数 + 自动排版 + 快照兜底**
  写入中枢网关前，引擎会自动核对家里设备的真实 MIoT Spec 属性、量程与枚举，自动完成卡片防重叠排版校验（`mijia_check_layout`），默认以安全停用草稿态落盘，并在每次写/改/删前自动留存本地增量快照（支持一键回滚）。
- **免 `F5` 刷新切画布（`< 50ms` 级响应）**
  内置 Chrome MV3 双世界扩展（[extension/](./extension/)）与本地 `127.0.0.1:3790/canvas/*` 长轮询桥接。AI 写完规则的瞬间，不用按 `F5` 刷新页面、也不用重输登录码，整张排得整整齐齐的逻辑图直接切到你眼前（零弹窗、零抢焦点）。
- **实战防坑经验与语音联动闭环**
  内置 `mijia-geek-studio` 实战技能库，打包了全屋蓝牙 Mesh 2.0「灯组 + 独立单灯」全覆盖防漏灯、新建草稿防误触等规则；哪怕之前没碰过极客版、不清楚什么是“手动添加 / 虚拟事件”，AI 也会引导你用虚拟事件“暗号”打通手机米家 App「手动控制」与小爱同学 / 智能中控屏语音训练（例如一句话切换“观影模式”与“结束观影”）。
- **一句 Prompt 自动安装 & 全屋设备台账**
  提供跨平台纯 Node 一键向导（[scripts/setup.mjs](./scripts/setup.mjs)，零 Python 依赖，支持 Windows / macOS / Linux），自动配置后台常驻 MCP 服务与浏览器扩展，并可将全屋设备扫成清晰的本地台账与可视化 HTML 看板。

---

## 快速开始

### 环境要求
- Node.js `>= 20.6.0`
- 小米中枢网关（与电脑处于同一局域网）
- Chrome 浏览器

### 方式一：一句 Prompt 自动安装（推荐）

在受支持的 AI 客户端（Antigravity / Codex / Cursor / Windsurf / Hermes）中打开本仓库，发送以下 Prompt 即可：

```text
请阅读本仓库的 AGENTS.md，帮我完成 mijia-geek-studio 的本地部署、浏览器扩展配置与全屋设备台账初始化。我的米家中枢网关局域网 IP 是 <填你的网关IP>。
```

### 方式二：手动 3 步部署

1. **安装依赖并构建**：
   ```bash
   npm install && npm run build
   ```
2. **运行一键初始化向导**（自动生成 `extension/manifest.json`、注册本地 `127.0.0.1:3790` 常驻 MCP 服务并挂载受支持的 AI 客户端）：
   ```bash
   node scripts/setup.mjs --gateway <你的中枢网关IP>
   ```
3. **加载 Chrome 扩展与网关鉴权**：
   - 在 Chrome 打开 `chrome://extensions`，开启右上角「开发者模式」，点击「加载未打包的扩展程序」并选择本仓库的 `extension` 目录；
   - 在 Chrome 打开 `http://<你的中枢网关IP>` 登录米家自动化极客版；
   - 当 AI 首次操作提示需要鉴权时，在手机「米家 App → 中枢网关 → 右上角 `···` → 自动化极客版」获取 6 位一次性登录码完成连接（可选执行 `npm run export-ledger` 导出全屋设备台账）。

---

## 致谢与许可证

- **上游致谢**：本项目底层中枢网关 `ECJPAKE` 握手与基础图形文本编解码部分衍生自 [`allocnode/oh-my-sage`](https://github.com/allocnode/oh-my-sage)，依其宽松 MIT 许可完整保留上游版权与许可声明，详见 [THIRD_PARTY_NOTICES.md](./THIRD_PARTY_NOTICES.md)。
- **开源协议**：本项目原创源码、Chrome MV3 画布同步扩展、编排工具链与文档均采用 **`MIT + NO CLAUDE License (MITNC-1.0)`**，详见 [LICENSE](./LICENSE) 与 [CLAUDE.md](./CLAUDE.md)。
