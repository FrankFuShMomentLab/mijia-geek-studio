<p align="center">
  <img src="./docs/assets/hero-swiss-banner.png" width="100%" alt="Mijia Geek Studio — 米家自动化极客版 · 用对话整理和配置全屋自动化" />
</p>

<p align="center">
  <code>Node.js &gt;= 20.6</code> &nbsp;·&nbsp;
  <code>局域网直连</code> &nbsp;·&nbsp;
  <code>Chrome MV3 扩展</code> &nbsp;·&nbsp;
  <code>MD ↔ HTML 总账</code> &nbsp;·&nbsp;
  <code>MITNC-1.0</code>
</p>

这个工具用来配合「小米中枢网关 · 自动化极客版」使用。它把原本需要在网页里拖卡片、连线、记设备参数的工作，变成一段先确认再执行的对话，并顺手维护一份能用浏览器直接查看的家庭自动化总账。

| 主要能力 | 实际体验 |
| :--- | :--- |
| **局域网直连中枢网关** | 通过本地 ECJPAKE 协议连上家里的小米中枢网关，配置和设备清单都保存在自己的电脑上 |
| **Chrome 扩展自动切画布** | 写完规则后，已打开的极客版网页会自动切到对应规则画布，不用手动按 `F5`，也不会因此掉登录态 |
| **先确认、再写入、可回退** | 改动前会先核对真实设备参数并列出方案；新建规则默认停用，每次写入前留一份备份快照，改错可以回滚 |
| **Markdown 与网页总账同步** | 每次检查总账 `data/00_自动化总账.md`，会自动导出一个离线 HTML 页面，方便按房间查看、搜索和核对待确认项 |

---

## 01 — 实际怎么用

整个使用过程分为 4 步，不需要记设备 ID，也不用自己在极客版网页里反复拖卡片：

![FIG. 01 — 四步使用过程](./docs/assets/fig-user-journey.png)

<sub><code>FIG. 01</code> — 部署连网关、描述需求并确认方案、生成草稿并切出画布、启用后补齐 App 设置并记录总账。</sub>

和直接用手机米家 App 或网页版极客版相比，日常操作上的区别主要在这里：

| 使用场景 | 手机米家 App | 网页版极客版 | 配合本工具 |
| :--- | :--- | :--- | :--- |
| **做一条多灯联动** | 在多个页面间逐盏选灯、调亮度和色温 | 手动拖出几十张卡片并连线 | 说清楚需求，确认方案后自动生成规则图 |
| **改完担心误触发** | 规则多了以后很难看全条件和动作 | 动错一根线需要自己排查，没有自动备份 | 默认先存成停用草稿，写入前自动备份，可回滚 |
| **切换查看刚建的规则** | — | 外部改完通常需要刷新页面并重输 6 位登录码 | 装好 Chrome 扩展后，画布直接切过去，不掉登录 |
| **过一段时间回头查** | 分散在各个房间和场景里 | 看得到网关规则，看不到手机 App 里的语音口令 | 规则、口令和待办事项集中在一份总账和离线网页里 |

---

## 02 — 实际画面和运行效果

### 语音、屏幕和灯光联动

把语音口令绑到对应房间的中控屏上，说完以后会先触发中枢网关里的虚拟事件，再由极客版规则统一控制这个房间的灯。规则启用后，工具会列出在手机米家 App 里需要补的两步操作（建「手动控制」和绑定中控屏语音训练）。

![FIG. 02 — 手机绑定、中控屏唤醒与灯光响应实拍](./docs/assets/fig-voice-proof-framed.png)

<sub><code>FIG. 02</code> — 上行：手机米家 App 绑定虚拟事件、对应房间的中控屏唤醒；下行：执行前后的顶面射灯状态对比。</sub>

### 极客版里的真实画布

生成的规则沿用米家极客版的原生格式，建完以后依然可以在网页里手动查看或调整。下面两张都是实际运行的画布截图（已裁去浏览器标签栏，并隐去了姓名和设备编号）：

![FIG. 03 — 极客版实际画布示例（已脱敏）](./docs/assets/fig-canvas-wide.png)

<sub><code>FIG. 03</code> — 示例 A：一条语音同时打开一个房间里的多盏灯；示例 B：同一个墙面按键通过单击、双击、长按控制窗帘的关、开、停。左侧蓝色备注卡片会写清用途和使用前提。</sub>

### 离线可视化总账（亮白 / 暗黑）

每次更新 `data/00_自动化总账.md` 后运行 `npm run audit:ledger`，脚本会检查两张表的启停状态是否一致、有没有重复规则 ID，并重新生成一个双击就能打开的离线 HTML 页面。页面支持切换**全部区域 / 分区显示**、**表格 / 卡片视图**、`/` 搜索以及一键复制 ID。

![FIG. 04 — 离线可视化总账（亮白 · 分区对照）](./docs/assets/fig-ledger-light-framed.png)

<sub><code>FIG. 04</code> — 亮白模式：按区域分组显示，<code>App 手动控制名</code> 和 <code>极客版规则名</code> 放在同一行方便核对（示例数据）。</sub>

![FIG. 05 — 离线可视化总账（暗黑 · 全部规则）](./docs/assets/fig-ledger-dark-framed.png)

<sub><code>FIG. 05</code> — 暗黑模式：可按状态筛选全部规则，顶部会显示表间一致性检查结果（示例数据）。</sub>

---

## 03 — 使用中的几个基本原则

- **先确认再改**：修改已启用规则前，会先用直白的话列出「触发 → 条件 → 动作（具体到灯和数值）→ 退出/恢复」，确认后再写入；新建规则默认处于停用状态。
- **如实核对设备能力**：建规则前先查家里真实存在的设备和参数范围（比如亮度范围、开关模式、是否支持双色温），不靠设备名称猜功能。
- **区分好网关和手机 App 的分工**：有些动作（比如中控屏语音训练、无线开关转多击模式）必须在手机米家 App 里手动开一次，启用后会单独列出来提醒，没确认的事项每次对话开头会继续提示。
- **数据只留在本机**：家庭设备台账、备份快照、总账 Markdown 和导出的 `data/ledger-preview.html` 都已加入 `.gitignore`，不会提交到公开仓库。

---

## 04 — 安装和启动

需要准备：Node.js `>= 20.6.0` · 与电脑在同一局域网的小米中枢网关 · Chrome 浏览器。

### 方式 A：让 AI 客户端按说明部署

在支持的 AI 客户端（Google Antigravity / Gemini、OpenAI Codex、Cursor、Windsurf、Hermes）中打开本仓库，发送下面这段话：

```text
请阅读本仓库的 AGENTS.md，帮我完成 mijia-geek-studio 的本地部署、浏览器扩展配置与全屋设备台账初始化。我的米家中枢网关局域网 IP 是 <填你的网关IP>。
```

### 方式 B：手动 3 步部署

```bash
# 1. 安装依赖并构建
npm install && npm run build

# 2. 生成扩展配置、注册本地 MCP 常驻服务（127.0.0.1:3790）并挂载 AI 客户端
node scripts/setup.mjs --gateway <你的中枢网关IP>
```

3. 打开 Chrome 的 `chrome://extensions`，开启「开发者模式」→「加载未打包的扩展程序」，选择本仓库里的 `extension` 目录。然后打开 `http://<你的中枢网关IP>` 登录极客版，首次连线时输入「米家 App → 中枢网关 → 右上角 `···` → 自动化极客版」中的 6 位一次性登录码即可（之后可以按需运行 `npm run export-ledger` 导出设备台账）。

### 常用维护命令

| 命令 | 作用 |
| :--- | :--- |
| `npm run audit:ledger` | 检查总账两张表是否一致、有没有重复 ID，并自动导出 `data/ledger-preview.html`（支持 `-- --strict` / `-- --no-html`） |
| `npm run ledger:html` | 单独导出离线 HTML 总账 `data/ledger-preview.html`（双击打开，不用启服务） |
| `npm run ledger:watch` | 监听 `data/00_自动化总账.md`，保存后自动重新导出 HTML |
| `npm run handoff:ledger` | 输出手机米家 App 需要补做的操作清单（支持 `-- --area "<区域>"` 或 `-- --ids <id1,id2>`） |
| `npm run footer:ledger` | 输出单行快捷台账底栏（动态生成可视化总账 / 全屋设备表 / 总账 MD / 极客版画布链接） |
| `node scripts/audit-ledger.mjs --turn-chrome` | 一次输出本轮开头待确认提醒 + 末尾快捷台账底栏（纯只读无副作用；也支持 `--reminder-only`） |

---

## 05 — 实现原理（可选阅读）

<details>
<summary><code>FIG. 06</code> — 展开查看：双通道系统架构图</summary>

![FIG. 06 — 双通道系统架构](./docs/assets/arch-dual-channel.svg)

</details>

<details>
<summary><code>FIG. 07</code> — 展开查看：安全校验与免刷新切画布流程</summary>

![FIG. 07 — 安全校验与免刷新切画布流程](./docs/assets/seq-zero-refresh-flow.svg)

</details>

---

## 06 — 开源协议

本项目采用 **`MIT + NO CLAUDE License (MITNC-1.0)`**（详见 [LICENSE](./LICENSE) 与 [CLAUDE.md](./CLAUDE.md)），可供开发者与非 Claude 系 AI Agent（Google Antigravity / Gemini、OpenAI Codex、Cursor、Windsurf、Hermes 等）使用与修改；明确排除 Anthropic / Claude 系模型、客户端及训练管线。
