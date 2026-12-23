# 变量生命周期与作用域规范

> 需要新建、读写、重命名或调试本规则变量 / 全局变量时读取本文档。

## 一、 能力分层与专用 MCP 工具

| 层级 | 支持范围与注意事项 |
| :--- | :--- |
| 网关原始 API | `createVar`、`deleteVar`、`getVarValue`、`getVarConfig`、`setVarConfig`、`setVarValue`、`getVarList`、`getVarScopeList` |
| 专用 MCP 工具 | `mijia_create_variable`、`mijia_delete_variable`、`mijia_get_variable_value`、`mijia_get_variable_config`、`mijia_set_variable`、`mijia_rename_variable`、`mijia_get_variables` |
| 通用只读工具 | `mijia_call_api` 故意只放行只读方法，拒绝 `createVar` 等写方法；写操作一律走专用工具 |

## 二、 硬性约束

1. **命名与类型**：
   - 变量 ID 必须匹配 `^[a-zA-Z0-9]+$`（不含下划线、连字符或中文）；显示名称 `name` 可写中文。
   - `type` 只能是 `number` 或 `string`，初值与后续写入值必须与类型一致（`number` 传数字或合法数字字符串）。
   - `createVar` 的显示名称必须落在 `userData: { name }`，否则极客版 UI 变量选择器不显示；`mijia_create_variable` 已自动处理，改名用 `mijia_rename_variable`。
2. **赋值节点不会自动建变量**：
   - `varSetNumber`、`varSetString`、`deviceInputSetVar`、`deviceGetSetVar` 只写入**已登记**变量；未先建变量就写入规则会导致前端显示变量丢失。
   - `mijia_set_variable` 只修改已有变量；首次建立需调用 `mijia_create_variable` 或随规则声明。
3. **删除前先查引用**：先调用 `mijia_query_rules({ variable: "$变量名" })` 检查全部引用，确认无引用再删除（不可恢复）。

## 三、 本规则变量作用域（`R<规则ID>`）的 3 种创建时机

- 作用域名规则：`R` + 13 位规则 ID（例：规则 `1700000000000` → 作用域 `R1700000000000`）。

| 使用工具 | `scope: "rule"` 处理行为 | 正确写法 |
| :--- | :--- | :--- |
| `mijia_create_graph` / `mijia_graph_draft_commit` | 自动将声明与节点中的 `"rule"` 替换为真实 `R<规则ID>` | 随 `variables` 声明即可 |
| `mijia_patch_graph` | **只替换 `variables` 声明里的 `scope: "rule"`**，不改写传入节点 JSON | 补丁节点用紧凑文本 `$R.变量名`，或在 JSON 里写死真实 `R<规则ID>` |
| `mijia_update_graph` | 无 `variables` 参数，也不替换节点里的 `"rule"` | 先用 `mijia_create_variable` 按真实 `R<规则ID>` 建好变量，或改用 `mijia_patch_graph` |

## 四、 用变量写设备属性字段坑位

- 数值属性：`dtype` 用 `number`，携带与设备 Spec 一致的 `min`/`max`/`step`。
- 布尔属性：`dtype` 用 `boolean`，不带范围字段。
- `deviceInputSetVar` / `deviceGetSetVar` 中的 `dtype` 用 `number`，不要写 `int` / `float`。
- 同一链中 `varSetNumber` → 下游节点读变量**零延迟**；与 `deviceGet` 读实体设备的 10 秒级陈旧缓存不同，排障时注意区分。
