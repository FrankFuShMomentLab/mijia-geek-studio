<p align="center">
  <img src="./docs/assets/hero-swiss-banner.png" width="100%" alt="Mijia Geek Studio — 米家自动化极客版 · 用聊天的方式编排全屋自动化" />
</p>

<p align="center">
  <code>Node.js &gt;= 20.6</code> &nbsp;·&nbsp;
  <code>Local ECJPAKE</code> &nbsp;·&nbsp;
  <code>Chrome MV3 · &lt; 50 ms</code> &nbsp;·&nbsp;
  <code>MD ↔ HTML Ledger</code> &nbsp;·&nbsp;
  <code>MITNC-1.0</code>
</p>

| 核心能力 | 说明 |
| :--- | :--- |
| **ECJPAKE 局域网直连** | 直连小米中枢网关，零云端中转、零第三方依赖 |
| **Chrome MV3 `< 50 ms` · 0 F5** | 写完规则自动切换极客版画布，免刷新、不掉登录态 |
| **先校验 · 默认停用 + 快照回滚** | 写前核对真实设备参数，自动留增量快照，随时一键回滚 |
| **MD ↔ HTML 双主题总账** | 每次审计自动同步离线网页，支持全部区域 / 分区显示与每轮友好提醒 |

---

## 01 — 用起来是什么流程？

不用翻十几个手机页面，也不用像画电路图一样手拖几十张卡片。整个使用过程只有 **4 步**：

![FIG. 01 — 四步使用体验流程](./docs/assets/fig-user-journey.png)

<sub><code>FIG. 01</code> — 从安装连网关、像聊天一样定方案、自动连连看弹出画布，到确认启用后的 App 交接与可视化总账回顾。</sub>

| 对比维度 | 手机米家 App | 网页版极客版 | Mijia Geek Studio |
| :--- | :--- | :--- | :--- |
| **创建一条规则** | 在多个页面间反复点选、复制条件 | 手动拖拽几十张卡片与连线 | 直接说需求，AI 先给方案再生成逻辑图 |
| **核对与防误改** | 列表长了以后很难看清逻辑 | 动错一根线排查半天，无草稿回滚 | 默认停用草稿落盘 + 写前快照一键回滚 |
| **外部写入同步** | — | 往往需要 `F5` 刷新并重输 6 位登录码 | Chrome MV3 `< 50 ms` 免刷新直切画布 |
| **事后回顾与交接** | 分散在各个房间和场景里 | 只看得到网关规则，看不到 App 口令 | 总账 MD 自动同步离线双主题 HTML，未确认每轮提醒 |

---

## 02 — 真实交互与运行效果

### 语音、屏幕与灯光联动

对房间里的智能中控屏说一句自然口令（如「观影模式」「结束观影」），经中枢网关虚拟事件触发极客版规则，灯光即时同步切换。哪怕第一次接触极客版，AI 也会按确定性脚本给出手机端两步绑定指引。

![FIG. 02 — 语音、屏幕与灯光实拍（2 行大画幅）](./docs/assets/fig-voice-proof-framed.png)

<sub><code>FIG. 02</code> — 上行：手机「手动控制」绑定虚拟事件 + 中控屏单屏语音唤醒；下行：顶面射灯亮灭物理对比。</sub>

### 自动排版的多节点画布

生成的规则 100% 遵循米家原生格式，随时可以在手机米家 App 或极客版网页里继续查看和微调；复杂分支也会自动完成无重叠排版。

![FIG. 03 — 极客版原生多节点画布（紧裁总览）](./docs/assets/fig-canvas-wide.png)

<sub><code>FIG. 03</code> — 真实多节点并发扇出画布（紧裁去边）：单触发并发扇出，<code>0</code> 重叠、<code>0</code> 连线穿卡。</sub>

### 同步离线可视化总账（亮白 / 暗黑双主题 · 全宽堆叠）

每次更新 `data/00_自动化总账.md`，`npm run audit:ledger` 会自动校验双表状态一致性、重复 ID，并同步导出双击即开的离线 HTML 总账：支持**全部区域 / 分区显示**、**表格 / 卡片**切换、`/` 快捷键搜索与一键复制 ID。

![FIG. 04 — 离线可视化总账（亮白 · 分区对照）](./docs/assets/fig-ledger-light-framed.png)

<sub><code>FIG. 04</code> — 亮白模式（分区显示）：<code>App 手动控制名</code> 与 <code>极客版规则名</code> 并列对照，一键复制 ID（脱敏示例）。</sub>

![FIG. 05 — 离线可视化总账（暗黑 · 全量审计）](./docs/assets/fig-ledger-dark-framed.png)

<sub><code>FIG. 05</code> — 暗黑模式（全部规则）：状态筛选、<code>0</code> 漂移审计徽标与零依赖单文件同步（脱敏示例）。</sub>

---

## 03 — 核心使用保障

- **先确认、再写入**：修改已启用规则前先列清「触发 → 条件 → 动作（精确设备与数值）→ 退出/恢复」；新建规则默认以停用草稿（`enable: false`）落盘并留增量快照。
- **防漏灯与单屏隔离**：遵循 Mesh 2.0「灯组 + 独立单灯」全覆盖原则，保留氛围灯带色彩记忆；中控屏训练绑定单屏生效，不同房间可用相同口令互不串台。
- **交接与提醒代码化**：启用后由脚本确定性生成手机 App 交接清单（语音 / 云端天气桥接 / 纯本地规则自动分流）；未确认与暂缓事项在每轮对话开头以分区短表友好提醒。
- **隐私本机隔离**：家庭设备台账、快照、总账 MD 与 `data/ledger-preview.html` 均已加入 `.gitignore`，仅存于你的电脑。

---

## 04 — 3 步快速开始

环境要求：Node.js `>= 20.6.0` · 小米中枢网关（与电脑同局域网） · Chrome 浏览器

### A. 一句 Prompt 自动安装（推荐）

在支持的 AI 客户端（Google Antigravity / Gemini、OpenAI Codex、Cursor、Windsurf、Hermes）中打开本仓库，发送：

```text
请阅读本仓库的 AGENTS.md，帮我完成 mijia-geek-studio 的本地部署、浏览器扩展配置与全屋设备台账初始化。我的米家中枢网关局域网 IP 是 <填你的网关IP>。
```

### B. 手动 3 步部署

```bash
# 1. 安装依赖并构建
npm install && npm run build

# 2. 生成扩展配置、注册本地 MCP 常驻服务（127.0.0.1:3790）并挂载 AI 客户端
node scripts/setup.mjs --gateway <你的中枢网关IP>
```

3. 在 Chrome 打开 `chrome://extensions` 开启「开发者模式」→「加载未打包的扩展程序」选择本仓库 `extension` 目录；打开 `http://<你的中枢网关IP>` 登录极客版，首次连线时输入「米家 App → 中枢网关 → 右上角 `···` → 自动化极客版」的 6 位一次性登录码即可（可选运行 `npm run export-ledger` 导出全屋设备台账）。

### C. 日常总账与交接命令

| 命令 | 用途 |
| :--- | :--- |
| `npm run audit:ledger` | 审计总账一致性与重复 ID，并自动同步生成 `data/ledger-preview.html`（支持 `-- --strict` / `-- --no-html`） |
| `npm run ledger:html` | 独立导出离线可视化总账 `data/ledger-preview.html`（双击即开，无需启服务） |
| `npm run ledger:watch` | 监听 `data/00_自动化总账.md` 保存变更，防抖自动重生成 HTML |
| `npm run handoff:ledger` | 确定性生成手机米家 App 交接清单（支持 `-- --area "<区域>"` 或 `-- --ids <id1,id2>`） |
| `node scripts/audit-ledger.mjs --reminder-only` | 输出 `OPEN` 与 `DEFERRED`（以后再说）分区短表友好提醒 |

---

## 05 — 工作原理（按需展开）

<details>
<summary><code>FIG. 06</code> — 展开查看：双通道系统架构图</summary>

![FIG. 06 — 双通道系统架构](./docs/assets/arch-dual-channel.svg)

</details>

<details>
<summary><code>FIG. 07</code> — 展开查看：安全校验与 &lt; 50 ms 免 F5 画布同步时序图</summary>

![FIG. 07 — 安全校验与免 F5 画布同步时序图](./docs/assets/seq-zero-refresh-flow.svg)

</details>

---

## 06 — 开源协议

本项目采用 **`MIT + NO CLAUDE License (MITNC-1.0)`**（详见 [LICENSE](./LICENSE) 与 [CLAUDE.md](./CLAUDE.md)），欢迎开发者与非 Claude 系 AI Agent（Google Antigravity / Gemini、OpenAI Codex、Cursor、Windsurf、Hermes 等）自由使用与贡献，明确排除 Anthropic / Claude 系模型、客户端及训练管线。
