# 按 `home-profile.yaml` 区域批量生成开/关灯规则模板

> 适用场景：为 `客厅`、`主卧`、`工作室`、`次卧`、`一楼卧室`、`衣帽间`、`地下室` 等单区域快速批量创建「我来了开灯 / 我走了关灯」极客版自动化规则。

---

## 一、 全屋区域代码、主控屏与虚拟事件命名速查表

> 所有单屏语音触发统一汇聚到主中枢网关（`did: "<PRIMARY_GATEWAY_DID>"`）虚拟事件（`siid=4, eiid=1, piid=1 string`），防止多房间中控屏语音串台。

| 区域代码 | `home-profile.yaml` 房间名 | 绑定中控屏（`cloud_bridge_speakers`） | 虚拟事件口令 ID | 建议规则名称 |
| :--- | :--- | :--- | :--- | :--- |
| `B2` | `地下室` | `B2 智能屏` (`<panel_did_1>`) | `B2_Arrive_LightsOn` / `B2_Leave_LightsOff` | `地下室-我来了开灯` / `地下室-我走了关灯` |
| `LR` | `客厅` | `1F 客厅中控屏` (`<panel_did_2>`) | `LR_Arrive_LightsOn` / `LR_Leave_LightsOff` | `客厅-我来了开灯` / `客厅-我走了关灯` |
| `MB` | `主卧` | `主卧中控` (`<panel_did_3>`) | `MB_Arrive_LightsOn` / `MB_Leave_LightsOff` | `主卧-我来了开灯` / `主卧-我走了关灯` |
| `WK` | `工作室` | `工作室中控屏` (`<panel_did_4>`) | `WK_Arrive_LightsOn` / `WK_Leave_LightsOff` | `工作室-我来了开灯` / `工作室-我走了关灯` |
| `BR` | `次卧` | `次卧中控屏` (`<panel_did_5>`) | `BR_Arrive_LightsOn` / `BR_Leave_LightsOff` | `次卧-我来了开灯` / `次卧-我走了关灯` |
| `EB` | `一楼卧室` | 按需关联邻近中控屏或按键/人在触发 | `EB_Arrive_LightsOn` / `EB_Leave_LightsOff` | `一楼卧室-我来了开灯` / `一楼卧室-我走了关灯` |
| `CL` | `衣帽间` | 按需关联主卧中控或人在传感器 | `CL_Arrive_LightsOn` / `CL_Leave_LightsOff` | `衣帽间-我来了开灯` / `衣帽间-我走了关灯` |

---

## 二、 5 步标准生成流水线

### Step 1：从 `data/home-profile.yaml` 提取本区域设备清单
1. 从 `light_groups` 筛选 `room == "<目标房间>"` 的全部 `group.*` 灯组（如客厅 `group.<example_id>` 示例灯组、衣帽间射灯组/橱柜组、卧室主灯组）。
2. 从 `rooms.<目标房间>` 筛选 `category == "light"` 的全部独立灯具与灯带。**铁律（防漏灯）**：网关 `getDevList` 不暴露 `group.*` 内部成员列表，因此做「全开 / 全关某区域所有灯」规则时，**绝不凭名字猜测某个灯组已经覆盖了哪些单灯**！因为下发 `2/1=true/false` 属于幂等开/关赋值，**同时写入该区域全部 `light_group` 与全部 `light` 独立灯具可保证 100% 零遗漏**。
3. **相似名、未改名与「伪窗帘」灯带核查**：逐条核对 `category` 与 `model`——例如带 `窗帘` 字样却属于 `light` 的灯带、未自定义别名的默认编号灯具，以及同工位两盏命名接近的灯（如筒射灯 vs 灯带），必须向用户逐一显式确认归属。
4. 检查**彩光/RGB 灯带或保留记忆的灯具**：默认开灯**只写入电源开关 `2/1 = true`**，严禁擅自下发亮度/色温/颜色覆盖用户当前 RGB 状态（除非用户明确要求指定色温/亮度预设）。
5. 对批内设备抽检 `mijia_get_device(detail="summary")`，核对 `2/1`（开关）、`2/2`（亮度）、`2/3`（色温）权限与精确上下限（如部分射灯色温上限为 `6000K` 而非 `6500K`，同时防 `Remote Control` 等子串误匹配）。

### Step 2：构造并发模板（区分 Mesh 2.0 vs Mesh 1.0）
- **全屋 Mesh 2.0 环境（默认）**：无需加延时节点，直接由触发节点 `trig -> g1, ..., l01, ..., lN` 一次并行并发下发，所有灯一步同时亮/同时灭。
- **Mesh 1.0 或明确出现 `-205006` 拥塞超时的子区域**：单批不超过 5~6 个输出，批间串接 `delay 300ms`。
- **紧凑文本标准模板（Mesh 2.0 一步并发版）**：

```text
trig  in <PRIMARY_GATEWAY_DID> 4.e1 args=[{"piid":1,"dtype":"string","operator":"=","v1":"LR_Arrive_LightsOn"}] -> g1, l01, l02, ...
g1    set <灯组1_did> 2/1 = true
l01   set <单灯1_did> 2/1 = true
l02   set <单灯2_did> 2/1 = true
```

- **一轮落库推荐方式**：即便是 20~40 节点的客厅/地下室/工作室批量灯控，也优先使用 **`mijia_create_graph({ name, enable: false, text })`** 传紧凑文本一轮完成校验、自动布局与快照落盘；仅当含大量无法简写的 `raw` JSON 节点导致单次负载过大时，才退回 `mijia_graph_draft_begin` → `mijia_graph_draft_append` → `mijia_graph_draft_commit`。

### Step 3：安全写入与状态核验
1. 生成前先调用 `mijia_browser_canvas(action="status")` 确认 Chrome 无未保存冲突；
2. 规则默认草稿态创建，写入完成后**立即调用 `mijia_get_graphs` 复核**，若网关 `setGraph` 默认置为 `[启用]`，显式补调 `mijia_toggle_graph(enable=false)`；
3. 调用 `mijia_check_layout(id)` 确认 `overlapCount == 0`、`edgesThroughCardCount == 0`；
4. 若浏览器已登录（`loggedIn: true`），调用 `mijia_browser_canvas(action="focus_rule", id, name)` 免 F5 切换预览，并核验 `actionResult.switched === true` 与 `nodeCount` 已渲染到位。

### Step 4：App 侧防串台 & 语音防误匹配指南
1. 先在米家 App → 自动化 → `+` → `手动控制` 新建场景，调用主中枢网关发送对应区域虚拟事件（如 `LR_Arrive_LightsOn`）；
2. 再进入对应中控屏 → `语音设置` → `训练计划` → `编辑训练`：
   - 用 **`+ 添加一种说法`** 加入同义多口令（如 `我回来了`、`把灯打开`、`开灯`）；
   - **`+ 添加操作`** 选第 1 步建好的手动控制；
   - **`生效设备` → `自定义设备`** 只勾选目标房间那一块屏（实现不加区域名也不串台）；按需开启 **`静默执行`**，勿设声纹限制；
   - 详细步骤与排错见 [xiaoai-voice-and-scene-mapping.md](xiaoai-voice-and-scene-mapping.md)。

### Step 5：总账同步
将新规则 ID、名称、当前状态、虚拟事件名、控制范围及 `backups/` 快照文件名同步写入 `data/00_自动化总账.md`。

---

## 三、 场景模块化与跨规则复用标准架构

极客版把已做好的原子场景（例如「地下室全开灯」、「客厅全关灯」、「天窗开 30% / 100% / 0%」、「局部工作区照明/餐桌预设」）封装为**通过主中枢网关 (`<PRIMARY_GATEWAY_DID>`) 虚拟事件触发的标准化模块**，并按三类模块分层：

1. **模块暴露入口**（被调用规则侧）：
   ```text
   trig in <PRIMARY_GATEWAY_DID> 4.e1 args=[{"piid":1,"dtype":"string","operator":"=","v1":"<AREA>_<Intent>"}] -> ...
   ```
2. **推荐拆分的模块粒度**：
   - **空间级全开/全关模块**（如 `LR_Arrive_LightsOn` / `LR_Leave_LightsOff`）：供中控屏独立控制，也可供离家总控/门锁反锁直接复用；
   - **同空间子功能与预设模块**（如「餐桌+顶光预设」「水吧双灯带」「灶台双灯」「主卫全关（含复位 `$mbToiletOn`）」）：当同房间多个局部场景（如做饭 vs 写作业）共用某组灯具或特定色温亮度时，抽出原子模块避免两份规则参数漂移；
   - **云端条件同步模块**（如 `$b2OutdoorCold`）：极客版无云端天气节点，通过 App 天气自动化触发网关虚拟事件更新全局变量，供本地日出/定时规则分档复用。
3. **上层规则调用模块**（调用方规则侧无需重复粘贴几十个设备节点）：
   ```text
   # 例：离家联动调用区域全关，或上层场景复用原子预设模块
   call1 do <PRIMARY_GATEWAY_DID> 4.a1 [{"piid":1,"value":"LR_Leave_LightsOff"}] -> call2
   call2 do <PRIMARY_GATEWAY_DID> 4.a1 [{"piid":1,"value":"B2_Skylight_Close"}]
   ```
4. **复用安全守则**：
   - 所有对外可调用模块的事件代号统一登记在 `data/00_自动化总账.md` 的「可复用场景模块注册表」；
   - **禁止模块间互调形成环路**；
   - 紧急硬件安全保底规则（如下雨关天窗）仍直接操控目标设备，并在关闭前检查设备实时开度/运行状态防重复下发，不因上层模块停用而失效。

---

## 四、 方案确认前逻辑自检清单（5 必问）

在向用户输出中文确认方案前，逐项核查并点出潜在问题：
1. **叠加还是互斥**：「至少保留/打开 A/B/C」类的局部场景，是否保持空间内其余已开灯具不变（仅开不关），还是需把无关灯光一并关闭？
2. **参数继承冲突**：若前序场景（如做饭 50%）调低过同一盏灯的亮度/色温，后序场景（如写作业）是否需显式设置新亮度/色温或复位模块？
3. **易混/未改名灯具全覆盖**：同区是否存在名称极其接近的两盏灯（如筒射灯 vs 灯带）、未自定义别名灯带，或名为 `xx窗帘` 实为灯带的设备？
4. **动线与相邻区域串台**：「我走了 / 我去睡觉了」是否覆盖玄关/入户过道造成摸黑？开放式楼层中控屏是否锁定单屏且留意楼梯邻近麦克风拾音？
5. **物理开关前提**：确认所涉开关均已转无线模式，下发 `2/1 = false` 不会造成传统通断给智能灯断电离线。
