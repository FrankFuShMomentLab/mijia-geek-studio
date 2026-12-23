<div align="center">

<img src="./docs/assets/logo-512.png" width="88" alt="Mijia Geek Studio Logo" />

# Mijia Geek Studio

**让米家自动化极客版开启「口喷」编程模式**  
用自然语言代替手机巴掌屏点到手软与网页蓝图“连连看”的本地 AI 编排工作台

<p>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D20.6-111111?style=flat-square" alt="Node.js >= 20.6" />
  <img src="https://img.shields.io/badge/MCP-Local%20ECJPAKE-111111?style=flat-square" alt="MCP Local ECJPAKE" />
  <img src="https://img.shields.io/badge/Chrome%20MV3-%3C50ms%20Sync-111111?style=flat-square" alt="Chrome MV3 <50ms Sync" />
  <img src="https://img.shields.io/badge/License-MITNC--1.0-111111?style=flat-square" alt="License MITNC-1.0" />
</p>

<img src="./docs/assets/showcase-live-workflow.png" width="100%" alt="Mijia Geek Studio 实机双栏工作流" />

<sub>左：AI Agent 核对设备真实参数并给出虚拟事件两步绑定指引 ｜ 右：Chrome 极客版免 F5 刷新直切原生规则画布</sub>

</div>

---

## 为什么做这套工具

| 维度 | 手机米家 App | 网页版米家极客版 | Mijia Geek Studio（口喷模式） |
| :--- | :--- | :--- | :--- |
| **编排方式** | 巴掌屏在十几个页面间来回点选、复制粘贴 | 类蓝图可视化“连连看”，手动拖拽几十张卡片与连线 | 直接像聊天一样说人话，AI 自动生成完整逻辑图 |
| **可读性与维护** | 几天后回头看密密麻麻一长串文字，很难读懂 | 动错一根线排查半天，节点一多全靠人工排布 | `mijia_check_layout` 自动防重叠排版，带注释卡片 |
| **外部同步体验** | — | 外部写入后往往要按 `F5` 刷新并重输 6 位登录码 | Chrome MV3 扩展 `< 50ms` 免 `F5` 无感切画布 |
| **防漏灯 / 防错** | 全靠个人记忆，容易漏选同区单灯或误覆盖场景 | 直接写入生效，误改后难以快速回溯 | 写前校验真实 MIoT Spec、默认停用草稿 + 增量快照回滚 |

---

## 从「说人话」到「全屋亮灯」：真机实拍闭环

<div align="center">
  <img src="./docs/assets/showcase-voice-lighting.png" width="100%" alt="真机语音与灯光联动实证" />
</div>

- **100% 遵循米家原生规范**：生成的自动化规则在手机米家 App 里随时可以点开查看和微调，不破坏原有家庭配置。
- **零门槛打通语音与手动控制**：哪怕第一次用极客版、不清楚什么是“手动添加 / 虚拟事件”，AI 也会手把手引导你用中枢网关**虚拟事件（暗号）**串起手机「手动控制」与智能中控屏小爱训练，实现一句话切换“观影模式 / 结束观影”。

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/01-geek-canvas-sync.png" width="100%" alt="Chrome 免 F5 画布直连同步" />
      <br />
      <sub><b>防重叠自动排版与停用草稿落盘</b>：默认 <code>enable: false</code> 安全写入，<code>0</code> 重叠 <code>0</code> 穿线</sub>
    </td>
    <td width="50%" align="center">
      <img src="./docs/assets/screenshots/03-device-ledger-preview.png" width="100%" alt="全屋设备台账与 MIoT Spec 预览" />
      <br />
      <sub><b>全屋设备台账与 Spec 预览</b>：一句 Prompt 自动盘点灯组、传感器与可用属性</sub>
    </td>
  </tr>
</table>

---

## 核心特性与双通道架构

- **自然语言直出原生规则**：支持 Google Antigravity (Gemini)、OpenAI Codex、Cursor、Windsurf、Hermes 等客户端。
- **写前参数校验 + 自动排版 + 快照兜底**：写入网关前核对设备真实 MIoT Spec 属性与量程，校验通过后再落盘，每次写/改/删前自动保存增量快照（支持一键回滚）。
- **免 `F5` 刷新切画布（`< 50ms` 响应）**：通过 Chrome MV3 双世界扩展（[extension/](./extension/)）与本地 `127.0.0.1:3790/canvas/*` 长轮询桥接，写完瞬间直接跳出整齐画布（零弹窗、零抢焦点）。
- **全屋实战防坑 Skill**：内置 `mijia-geek-studio` 技能库，沉淀了全屋蓝牙 Mesh 2.0「灯组 + 独立单灯」全覆盖防漏灯、中控屏单屏语音防串台与新建草稿防误触规范。
- **跨平台纯 Node 一键向导**：[scripts/setup.mjs](./scripts/setup.mjs) 零 Python 依赖，支持 Windows / macOS / Linux，自动完成扩展配置、常驻 MCP 服务注册与全屋设备台账导出。

<div align="center">
  <img src="./docs/assets/arch-dual-channel.svg" width="100%" alt="Mijia Geek Studio 双通道系统架构图" />
</div>

<details>
<summary>展开查看：一句 Prompt 安全校验与 &lt; 50ms 免 F5 画布同步时序图</summary>

<div align="center">
  <img src="./docs/assets/seq-zero-refresh-flow.svg" width="100%" alt="安全校验与免 F5 画布同步时序图" />
</div>

</details>

---

## 快速开始

### 环境要求
- Node.js `>= 20.6.0`
- 小米中枢网关（与电脑处于同一局域网）
- Chrome 浏览器

### 方式一：给你的 AI 发一句 Prompt 自动安装（推荐）

在受支持的 AI 客户端（Antigravity / Codex / Cursor / Windsurf / Hermes）中打开本仓库，发送：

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
   - 在 Chrome 打开 `chrome://extensions`，开启右上角「开发者模式」→ 点击「加载未打包的扩展程序」选择本仓库 `extension` 目录；
   - 在 Chrome 打开 `http://<你的中枢网关IP>` 登录米家自动化极客版；
   - AI 首次操作提示鉴权时，输入「米家 App → 中枢网关 → 右上角 `···` → 自动化极客版」的 6 位一次性登录码完成连接（可选运行 `npm run export-ledger` 导出全屋设备台账）。

---

## 开源协议

本项目采用 **`MIT + NO CLAUDE License (MITNC-1.0)`**（详见 [LICENSE](./LICENSE) 与 [CLAUDE.md](./CLAUDE.md)），欢迎开发者与非 Claude 系 AI Agent（Google Antigravity / Gemini、OpenAI Codex、Cursor、Windsurf、Hermes 等）自由使用与贡献，明确排除 Anthropic / Claude 系模型、客户端及训练管线。
