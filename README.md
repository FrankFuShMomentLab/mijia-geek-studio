<img src="./docs/assets/logo-512.png" width="52" align="left" alt="Mijia Geek Studio" />

# Mijia Geek Studio

**米家自动化极客版 · 本地自然语言编排工作台**
<br clear="left" />

`RUNTIME: Node.js >= 20.6` · `TRANSPORT: Local ECJPAKE` · `CANVAS: Chrome MV3 (< 50 ms, 0 F5)` · `LICENSE: MITNC-1.0`

知道家里的灯和传感器该怎么联动，就不该在手机巴掌屏里翻十几个页面，也不该在网页上像写代码一样拖几十张卡片玩“连连看”。直接说人话，让 AI Agent 完成参数核验、自动排版、快照备份与免刷新画布同步。

![FIG. 01 — 实机双栏工作流](./docs/assets/showcase-live-workflow.png)

<sub><code>FIG. 01</code> — 左：AI 核对设备真实参数并输出虚拟事件两步绑定指引 ｜ 右：Chrome 极客版免 F5 直切原生规则画布</sub>

---

## 01 — 痛点与范式对比

| 维度 | 手机米家 App | 网页版米家极客版 | Mijia Geek Studio（口喷模式） |
| :--- | :--- | :--- | :--- |
| **编排方式** | 巴掌屏在十几个页面间来回点选、复制粘贴 | 类蓝图可视化“连连看”，手动拖拽几十张卡片与连线 | 直接像聊天一样说人话，AI 自动生成完整逻辑图 |
| **可读性与维护** | 几天后回头看密密麻麻一长串文字，很难读懂 | 动错一根线排查半天，节点一多全靠人工排布 | `mijia_check_layout` 自动防重叠排版，带注释卡片 |
| **外部同步体验** | — | 外部写入后往往要按 `F5` 刷新并重输 6 位登录码 | Chrome MV3 扩展 `< 50 ms` 免 `F5` 无感切画布 |
| **防漏灯 / 防错** | 全靠个人记忆，容易漏选同区单灯或误覆盖场景 | 直接写入生效，误改后难以快速回溯 | 写前校验真实 MIoT Spec、默认停用草稿 + 增量快照回滚 |

---

## 02 — 真机全链路实证

![FIG. 02 — 语音与房间灯光物理联动](./docs/assets/showcase-voice-lighting.png)

<sub><code>FIG. 02</code> — 从手机「手动控制」绑定虚拟事件暗号、智能中控屏单屏语音唤醒，到房间顶面射灯同步亮灭</sub>

- **100% 遵循米家原生规范**：生成的自动化规则在手机米家 App 里随时可以点开查看和微调，不破坏原有家庭配置。
- **零门槛打通语音与手动控制**：哪怕第一次用极客版、不清楚什么是“手动添加 / 虚拟事件”，AI 也会手把手引导你用中枢网关**虚拟事件（暗号）**串起手机「手动控制」与智能中控屏小爱训练，实现一句话切换“观影模式 / 结束观影”。

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/showcase-real-complex-canvas.png" width="100%" alt="FIG. 03 — 真实极客版多节点规则画布" />
      <br />
      <sub><code>FIG. 03</code> — 真实极客版多节点规则画布：直观对比手拖“连连看”复杂度与 <code>0</code> 重叠自动布局</sub>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/showcase-swiss-ledger.png" width="100%" alt="FIG. 04 — 纯黑白网格全屋设备与 MIoT Spec 台账" />
      <br />
      <sub><code>FIG. 04</code> — 一句 Prompt 自动导出的纯黑白网格全屋设备与 MIoT Spec 台账（脱敏示例）</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="./docs/assets/showcase-ledger-html-light.png" width="100%" alt="FIG. 05 — 同步可视化总账（亮白 Studio Minimalist）" />
      <br />
      <sub><code>FIG. 05</code> — 离线可视化总账（亮白模式）：同时展示 <code>App 手动控制名</code> 与 <code>极客版规则名</code>，支持全部区域 / 分区显示（脱敏示例）</sub>
    </td>
    <td width="50%" valign="top">
      <img src="./docs/assets/showcase-ledger-html-dark.png" width="100%" alt="FIG. 06 — 同步可视化总账（暗黑 Monolith）" />
      <br />
      <sub><code>FIG. 06</code> — 离线可视化总账（暗黑模式）：全量规则筛选、状态微圆点、<code>0</code> 漂移审计徽标与零依赖单文件同步（脱敏示例）</sub>
    </td>
  </tr>
</table>

---

## 03 — 核心机制与双通道架构

- **3.1 · 原生规范直出**：支持 Google Antigravity (Gemini)、OpenAI Codex、Cursor、Windsurf、Hermes 等客户端，直接生成合法极客版逻辑图。
- **3.2 · 写前 MIoT Spec 校验与增量快照回滚**：写入中枢网关前核对设备真实属性、量程与枚举；默认以安全停用草稿态（`enable: false`）落盘，并在每次写/改/删前自动保存增量快照支持一键回滚。
- **3.3 · Chrome MV3 双世界 `< 50 ms` 免 `F5` 画布同步**：通过 [extension/](./extension/) 与本地 `127.0.0.1:3790/canvas/*` 长轮询桥接，写完瞬间直接跳出整齐画布（零弹窗、零抢焦点）。
- **3.4 · Mesh 2.0 防漏灯与防误触实战 Skill**：内置 `mijia-geek-studio` 技能库，固化全屋蓝牙 Mesh 2.0「灯组 + 独立单灯」全覆盖防漏灯、中控屏单屏语音防串台与新建草稿防误触规范。
- **3.5 · 跨平台纯 Node 零 Python 依赖自举**：[scripts/setup.mjs](./scripts/setup.mjs) 支持 Windows / macOS / Linux，自动完成扩展渲染、常驻 MCP 服务注册与全屋设备台账导出。
- **3.6 · 总账代码化审计、确定性交接与离线可视化同步**：[scripts/audit-ledger.mjs](./scripts/audit-ledger.mjs) 与 [scripts/render-ledger-html.mjs](./scripts/render-ledger-html.mjs) 零依赖校验双表状态一致性、重复 ID、生成手机 App 交接清单与高可读性待确认提醒，并自动同步导出纯离线单文件 `data/ledger-preview.html`（支持全部区域 / 分区显示、表格 / 卡片与亮 / 暗双主题切换）。

![FIG. 07 — 双通道系统架构](./docs/assets/arch-dual-channel.svg)

<details>
<summary><code>FIG. 08</code> — 展开查看：安全校验与 &lt; 50 ms 免 F5 画布同步时序图</summary>

![FIG. 08 — 安全校验与免 F5 画布同步时序图](./docs/assets/seq-zero-refresh-flow.svg)

</details>

---

## 04 — 快速开始

环境要求：Node.js `>= 20.6.0` · 小米中枢网关（与电脑处于同一局域网） · Chrome 浏览器

### A. 一句 Prompt 自动安装（推荐）

在受支持的 AI 客户端（Antigravity / Codex / Cursor / Windsurf / Hermes）中打开本仓库，发送：

```text
请阅读本仓库的 AGENTS.md，帮我完成 mijia-geek-studio 的本地部署、浏览器扩展配置与全屋设备台账初始化。我的米家中枢网关局域网 IP 是 <填你的网关IP>。
```

### B. 手动 3 步部署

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

### C. 日常总账审计与可视化同步

| 命令 | 说明 |
| :--- | :--- |
| `npm run audit:ledger` | 审计 `data/00_自动化总账.md`（双表状态、App 漂移、重复 ID），并**自动同步生成** `data/ledger-preview.html`（加 `-- --strict` 严格报错，加 `-- --no-html` 跳过导出） |
| `npm run ledger:html` | 独立导出离线单文件可视化总账 `data/ledger-preview.html`（双击即开，无需启服务，已加入 `.gitignore`） |
| `npm run ledger:watch` | 监听 `data/00_自动化总账.md` 变更（`300ms` 防抖），保存后自动重新生成 `data/ledger-preview.html` |
| `npm run handoff:ledger` | 按总账确定性生成手机米家 App 交接清单（支持 `-- --area "<区域>"` 或 `-- --ids <id1,id2>`，自动覆盖语音 / 天气桥接 / 纯本地规则说明） |
| `node scripts/audit-ledger.mjs --reminder-only` | 输出 `OPEN` 与 `DEFERRED`（以后再说）分区短表友好提醒 |

> 提示：`data/ledger-preview.html` 内置 `全部区域 / 分区显示`、`表格 / 卡片`、`亮色 / 暗色` 切换、`/` 搜索快捷键及点击复制 ID；`App 手动控制名` 与 `极客版规则名` 并列展示且不含「差异」列。

---

## 05 — 开源协议

本项目采用 **`MIT + NO CLAUDE License (MITNC-1.0)`**（详见 [LICENSE](./LICENSE) 与 [CLAUDE.md](./CLAUDE.md)），欢迎开发者与非 Claude 系 AI Agent（Google Antigravity / Gemini、OpenAI Codex、Cursor、Windsurf、Hermes 等）自由使用与贡献，明确排除 Anthropic / Claude 系模型、客户端及训练管线。
