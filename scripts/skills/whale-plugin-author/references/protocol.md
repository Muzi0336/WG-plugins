# 鲸鲸插件协议（whale-plugin/1）

本文件说明当前唯一由市场接收的插件协议 `whale-plugin/1`。纯数据人设包继续作为独立类型提供。
协议适用范围：鲸鲸 4.5.0 起的 whale-plugin/1。本 skill 随附固定提交的作者契约；注册表、清单校验与受限 Wasm 实现一起同步，来源见 source.json。宿主 main 的开发契约不等于已发布客户端已经支持；投稿流程以 [市场与安装](market.md) 为准。

协议有四个数字插件等级（1–4）；主题为 `kind: "theme"` 的独立资源/UI 包，不占插件等级。旧 `level: 0`、`theme-data` 和以数字等级伪装的 `theme-runtime` 包均不兼容。

## 1. 包里有什么

普通插件 ZIP 根目录只能有 `plugin.json` 和等级入口；主题另允许 `theme.json` 与声明的 `background/`、`ui/` 资源。普通插件 `level` 是 1–4 的必填整数：

| 等级 | 入口与环境 | 允许的能力 |
| --- | --- | --- |
| 1 | `plugin.wasm` / `wasm-restricted` | 手动整数工具 `tool.run@1` |
| 2 | `plugin.wasm` / `wasm-restricted` | 手动 UTF-8 文本工具 `tool.run@1` 或只读 Agent 工具 `agent.tool@1` |
| 3 | `plugin.wasm` / `wasm-restricted` | `tool.run@1`、`chat.reply@1`、`chat.pre_reply@1`(gate)、`chat.prompt@1`、`chat.before_send@1`、`chat.received@1`(observe)；可申请 `chat.history` / `model.prompt` |
| 4 | `plugin.js` / `node-full` | 注册表允许的 provider：`tool.run@1`、`agent.tool@1`、`chat.generate@1`、`chat.reply@1`、`chat.handle@1`、`chat.search@1`、`task.tick@1`、`chat.pre_reply@1`、`chat.prompt@1`、`chat.before_send@1`、`chat.dispatched@1`、`app.start@1`、`app.stop@1`、`chat.received@1`；另加声明的 `calls` |

独立主题清单写 `kind: "theme"`、`runtime: "theme-runtime"`、`entry: "theme.json"`，不得写 `level`、`settingsSchema`、`dataAccess` 或插件能力；主题资源总量、路径和大小受市场协议限制。

等级、执行类与授权集合是不同维度。`level` 决定入口文件、运行时、ABI，以及清单能声明哪些 provider/call；具体启用了哪些 provider、哪些宿主调用和哪些聊天数据，由授权记录另外决定。1 级与 2 级只是同一个受限 Wasm 边界里的 ABI/入口能力差异（整数返回值与 UTF-8 文本 ABI），不是新的安全边界，也不表示 2 级比 1 级拥有更多系统权限。

3 级与 4 级可在清单写 `dataAccess` 逐项申请读取最近 12 条聊天记录或本轮系统提示词；不申请就不传入，启用时与对应授权一并确认（3 级随聊天授权，4 级随完整系统权限确认）。声明 `chat.reply@1`、`chat.pre_reply@1`、`chat.prompt@1`、`chat.before_send@1` 任一时都按“聊天内容类”要求确认（`chat.generate@1` 只在 4 级可用，随完整系统权限确认）；1、2 级不得声明 `dataAccess`。

1–3 级的 `calls` 必须为空。受限 Wasm 的输入限于宿主提供的数据，不提供文件、网络、进程、主动发送或 WASI 导入。3 级聊天内容类 provider 按各自 schema 接收当前消息、草稿、system/history 等已授权字段；额外字段按各插件自己的 `dataAccess` 授权投影。1–3 级没有 host.call，不能直接读取记忆；4 级可按声明及实际授权调用 memory.recent@1 / memory.recall@1 / memory.write@1 等已开放能力，不可由此推断 Wasm 有相同权限。

**4 级 Node 的完整系统权限与宿主 RPC 授权分开。** 4 级插件始终以当前 Windows 用户权限运行，`fs`、`fetch`、`child_process` 等 Node 系统能力本来就不受 `approvedProviders` / `approvedCalls` / `approvedDataAccess` 约束；部分授权只限制宿主数据投影和 `host.call` 能到达的能力，不把 Node 插件变成沙箱。1–3 级没有这层 Node 系统能力，但它们同样不是额外“等级权限”的叠加，只是受限 Wasm 运行时。

4 级可提供 `agent.tool@1` 做联网查询，可按声明和逐项授权使用 `calls`，也可组合聊天 provider 并申请 `dataAccess`；不得声明 `compat`，须在 `settingsSchema` 声明布尔 `allowAgentQueries`，默认关闭。Agent 调用只接收校验后的工具参数与自己的设置，不注入聊天上下文，`dataAccess` 只作用于同包聊天 provider。2 级 Agent 的 `calls` 必须为空且不能申请 `dataAccess`。详见 [Agent 查询工具](agent-tools.md)。

### Wasm 入口

导出 `run() -> i32`。只允许从 `whale_plugin` 导入 `input_size() -> i32`、`input_byte(i32) -> i32`，以及 2–3 级的 `output_byte(i32)`。读取越界返回 `-1`。2 级工具收到原样 UTF-8 文本；3 级收到 UTF-8 JSON 信封 `{capability, input, settings, state}`，其中 `state` 是对象，首次为 `{}`、上限 8 KiB。1 级使用 `run` 的整数返回值；2–3 级须返回 `0`，并在 `run` 内逐字节输出 UTF-8。输出按该能力 schema 校验；手动工具输出文本。每次执行都使用独立的受限 Wasm Worker，仍受宿主预算与撤权约束。

其他文件（README、测试、fixtures）留在作者项目里，不放进安装包。

## 2. 清单

```json
{
  "format": "whale-plugin/1",
  "level": 4,
  "id": "word-count",
  "name": "字数统计",
  "author": "你的名字",
  "version": "1.0.0",
  "minAppVersion": "4.3.0",
  "description": "统计输入文本的字数",
  "entry": "plugin.js",
  "runtime": "node-full",
  "provides": {
    "tool.run@1": { "mode": "tool", "scope": "manual" }
  },
  "calls": ["status.read@1"],
  "settingsSchema": {
    "type": "object",
    "properties": { "maxChars": { "type": "integer", "minimum": 1, "maximum": 10000 } },
    "additionalProperties": false
  },
  "executionTimeoutMs": 30000
}
```

规则：

- 未知字段直接拒绝；`format`、`runtime`、`entry` 必须与上面一致。
- `id` 小写字母开头，只含小写字母、数字和短横线，最长 48。
- `version` / `minAppVersion` / `maxAppVersion` 为三段或四段数字版本。只写 minAppVersion 表示跟随该代次的更新，不要求每个补丁都改包；只在确认更高版本不兼容时设 maxAppVersion，或用 appCompatibility 按代次列范围，不臆造上限。
### 独立主题包（`kind: "theme"`）

主题是全局 UI 包，不属于数字等级。`theme.json` 统一使用 `schema: 1`，保留颜色、字体、间距、圆角和对话框 token，并支持 `background` 动态/静态壁纸、`ui.surfaces` 页面覆盖、`ui.chrome` 启动器外观及 `ui.layout: "full"` 完整 HTML 界面。页面 `pages: ["*"]` 可覆盖 status、persona、stickers、voice、moments、reminders、bridge、diagnostics、plugins、settings。轻量与局部页面主题的 `minAppVersion` 下限由 `registry.themes.minAppVersion` 决定（当前 4.5.0）；完整 HTML 布局的下限由 `registry.themes.packageSchema.fullLayout.minAppVersion` 决定（当前 4.9.0）。市场 ZIP 校验与作者 `market-check` 均按布局检查最低版本，不能通过降低声明适配旧客户端。

`ui.chrome` 字段均可选，未知字段拒绝。`navigation` 支持 `layout: sidebar|rail|bottom`、`itemStyle: pill|tile|underline`、`showLabels` boolean、`width` 56–280；`labels` 与 `icons` 的键仅允许 status/persona/stickers/voice/moments/reminders/bridge/diagnostics/plugins/settings，标签值 1–24 字符，图标值为 dashboard/person/stickers/voice/moments/reminders/bridge/diagnostics/plugins/settings；`groupLabels` 仅允许 workspace/connection/system 字符串。

`topBar` 支持 `style: solid|transparent|floating`、`height` 40–100、`brandTitle` 0–30 字符、`brandIcon: wave|water|star|heart|sparkle|leaf|whale`、`showVersion`/`showStatus` boolean，以及唯一 `actions` 数组（announcement/theme/settings/restart/power）；省略 actions 时使用宿主默认顺序。

`typography` 允许 `navigation` / `title` / `body` / `control` / `input` / `caption` / `label` / `value` / `dialog` / `code` / `table` / `menu` / `tooltip` / `brand` / `navigationGroup` / `icon` 角色，每项可写 `size` 9–40、100–900 的百位整数 `weight`、`lineHeight` 0.8–2.2、`letterSpacing` -2–8；`icon` 用于导航/顶栏 glyph 尺寸。`controls.button.style` 为 `filled|outline|ghost|text`，`controls.input.style` 为 `filled|outline|underline`；button/input `radius` 0–28、button `height` 28–72。`controls.input.height` 为 28–72，严格固定所有单行输入框高度；多行输入框保留内容自适应高度，不受该值约束。`checkbox` 支持 `size` 12–28、`radius` 0–12、`gap` 2–20；`dropdown` 支持 `height` 28–72、`radius` 0–28、`padding` 4–24；`slider` 支持 `trackHeight` 2–12、`thumbRadius` 6–18；`chip` 支持 `height` 24–48、`radius` 0–24；`switch` 支持 `padding` 0–16、`tapTarget: shrink|padded`；`progress` 支持 `thickness` 1–12、`radius` 0–12。

主题清单固定 `entry: "theme.json"`、`runtime: "theme-runtime"`，不得写 `level`、`provides`、`calls`、`settingsSchema`、`dataAccess` 或 Agent/Node 执行字段。包除 `plugin.json`、`theme.json` 外只含入口引用的 `background/` 或 `ui/` 文件；路径必须安全、资源必须完整且无未声明文件。详细 schema 与资源限制见 `protocol.json` 及宿主 `launcher_flutter/docs/theme-packages.md`。

主题的 `permissions` 允许值见 `registry.themes.packageSchema.permissions`。当前开发快照新增 `stickers.read`、`stickers.write`、`diagnostics.read` 和 `plugins.read`：分别用于图库逻辑列表与计数、经宿主确认的重新扫描、脱敏诊断摘要和固定字段的已安装插件列表。不提供任意 API 调用、日志正文、账号、凭据、完整插件清单或本地路径。使用前查询客户端能力；固定的开发来源提交不证明旧正式客户端已经支持，候选预加载期间拒绝这些业务接口。

`background.image` 与 `background.html` 二选一；HTML 可配 `script` 实现动态壁纸。页面引擎为 `widget`、`dart`、`html`，`replace` / `overlay` 只作用于页面主体；主题可改导航外观，但宿主仍保留危险操作确认。HTML/JS 是可执行数据，客户端隔离 WebView；可信市场门禁只静态校验，绝不执行候选 HTML/JS。

旧 `level: 0`、`theme-data` 和 `level: 1 + theme-runtime` 一律拒绝，不做兼容迁移。当前市场没有已发布的 0 级主题包需要转换。

## 3. 扩展点

| 能力 ID | 允许模式 | 允许作用域 | 何时调用 | 数据边界 |
| --- | --- | --- | --- | --- |
| `tool.run@1` | `tool` | `manual` | 用户在插件卡片点「运行一次」 | 任意 JSON 输入、JSON 输出 |
| `agent.tool@1` | `tool` | `agent` | 聊天模型按需调用 | 工具键与已校验参数；只返回 `{text}`，见 agent-tools.md |
| `chat.handle@1` | `replace` | `all` | 收到消息、宿主安全闸通过后 | 当前消息；只能返回回复或忽略 |
| `chat.generate@1` | `replace` / `route` | `all` | 本轮需要生成回复时 | 当前消息、system、turns；返回文本 |
| `chat.reply@1` | `observe` / `enhance` / `replace` | `all` | 生成出草稿之后、发送之前 | 当前消息与草稿文本；返回新文本 |
| `chat.received@1` | `observe` | `all` | 宿主基础检查（禁言/白名单/去重等）通过后、触发判定前 | 当前收到的消息与 `localWechat`；**输入里的 `state` 只存在于 schema、宿主当前不注入**（见 §3.2）；返回值丢弃，不改变后续流程 |
| `chat.pre_reply@1` | `gate` | `all` | 宿主前置闸（禁言/白名单/去重）之后、决定是否回复与生成之前 | 当前消息与 `localWechat`；返回 pass/skip/wake，不直接发送 |
| `chat.prompt@1` | `enhance` | `all` | 组装完本轮 system 后、生成之前 | system、当前消息与可选 history；返回新的 system |
| `chat.before_send@1` | `enhance` | `all` | 草稿已生成、最终发送与拆分之前 | 当前消息与草稿文本；返回最终文本 |
| `chat.search@1` | `replace` / `enhance` / `route` | `all` | 本轮需要联网资料时 | 当前消息；返回结构化检索结果 |
| `chat.dispatched@1` | `observe` | `all` | 本轮回复已发送或被忽略之后 | 当前消息、文本、action、sent、reason；返回值丢弃 |
| `task.tick@1` | `schedule` | `all` | 宿主按清单 `intervalSeconds` 触发 | `{scheduledAt, now, settings}` |
| `app.start@1` | `observe` | `all` | 插件运行时启动后 | `{at, settings}`；返回值丢弃 |
| `app.stop@1` | `observe` | `all` | 插件运行时停止前 | `{at, settings}`；返回值丢弃 |


`chat.pre_reply@1` 只对宿主基础检查通过的消息询问：`skip` 压制本轮回复，`wake` 可让原本不回复的消息开口，`pass` 保持原判定。提供者报错、输出不合法或超时按 `pass` 记录（fail-open），不能用异常表达“不回复”。

`gate` 只在前置阶段询问：多个提供者按插件 id 顺序执行，`pass` 继续，首个 `skip`/`wake` 生效；提供者报错按 `pass` 记录（fail-open），不能用异常表达“不回复”。

`enhance` 收到上一层有效结果：`chat.search@1` 用 `previous`，其它能力用 `output`；必须返回完整的新输出。`observe` 的返回值一律丢弃，失败只记日志，不影响主流程。
`replace` 同一能力同一作用域只能有一个提供者，冲突在调用任何插件之前返回 `capability_owner_conflict`。

`route` 只用于 `chat.generate@1` / `chat.search@1`，可多个并存。`priority` 只允许 route 使用，必须为 -1000–1000 的整数，省略为 0；先高后低，同优先级按插件 ID。未命中返回严格的 `{"action":"pass"}`（不能附带 text）；全部放行才走 replace 或内置实现。空文本、异常和非法输出都不是 pass，也不会自动重试计费调用。replace 仍只能有一个，不能借 route 掩盖两个 replace 的冲突。

接管 `chat.handle@1` 时，以下情况仍由宿主先处理并直接返回，不进入插件：管理员魔咒、禁言/白名单、
重复消息。插件返回 `{action:'reply', reply, bubbles?, mention?}` 后，宿主仍会做发送范围检查。

`[[pat]]`、`[[sticker:分类]]`、`((silence:分钟))` 是宿主模型私有控制标记，不是插件输出契约。宿主会先把模型自己的动作从正文中收走，再把净正文交给插件；`chat.generate@1`、`chat.reply@1`、`chat.handle@1`、`chat.before_send@1` 的输出里即使带这些标记也只会当作普通文本被清除，不能触发拍一拍、排队表情包、静默或占用额度。插件链失败替换成失败话术时也不会执行原正文里的动作；builtin 回退仍保留宿主模型自己的动作。

### 3.1 输入输出实例（与注册表 schema 对齐）

只保留同名 provider 不够：实现必须满足注册表的 `inputSchema` / `outputSchema`、模式和作用域，否则宿主在调用前/后直接拒绝。以下是各扩展点的最小真实形状（字段可省略的按 schema 规定，未知字段会被拒绝）。每段代码都是独立、可直接复制的 JSON。

**tool.run@1**（任意 JSON，手动运行）

输入：

```json
{
  "text": "你好"
}
```

输出：

```json
{
  "characters": 2
}
```

**chat.handle@1**（全接管，replace）

输入：

```json
{
  "localWechat": true,
  "message": {
    "platform": "wechat",
    "chatType": "private",
    "chatId": "wxid_demo",
    "senderId": "wxid_demo",
    "senderName": "主人",
    "text": "在吗",
    "atMe": false,
    "msgId": "1001",
    "chatTitle": ""
  }
}
```

回复：

```json
{
  "action": "reply",
  "reply": "在的",
  "bubbles": ["在的"],
  "mention": ""
}
```

忽略：

```json
{
  "action": "ignore",
  "reason": "not_for_me"
}
```

`reply` 必填且非空；`bubbles` 只是建议，宿主仍会做气泡拆分、群聊输出兜底与字数上限，**不会直接下发**；`mention` 是否真正 @ 到人由桥接发送结果决定。

**chat.generate@1**（替换本轮模型生成）

输入：

```json
{
  "message": {
    "platform": "wechat",
    "chatType": "private",
    "chatId": "wxid_demo",
    "senderId": "wxid_demo",
    "text": "在吗"
  },
  "system": "你是鲸鲸。",
  "turns": [
    { "role": "user", "content": "在吗" }
  ]
}
```

输出：

```json
{
  "text": "在的"
}
```

**chat.reply@1**（observe / enhance / replace）

输入：

```json
{
  "message": {
    "platform": "wechat",
    "chatType": "private",
    "chatId": "wxid_demo",
    "senderName": "主人",
    "text": "在吗"
  },
  "text": "在的"
}
```

输出：

```json
{
  "text": "在的呀"
}
```

增强模式会额外拿到上一轮结果：`chat.search@1` 的增强输入是 `previous`，其它能力的增强输入是 `output`。例如回复增强：

输入：

```json
{
  "message": {
    "platform": "wechat",
    "chatType": "private",
    "chatId": "wxid_demo",
    "senderName": "主人",
    "text": "在吗"
  },
  "text": "在的",
  "output": { "text": "在的" }
}
```

输出：

```json
{
  "text": "在的呀"
}
```

**chat.search@1**（replace / enhance）

输入：

```json
{
  "message": {
    "platform": "wechat",
    "chatType": "private",
    "chatId": "wxid_demo",
    "text": "今天天气"
  }
}
```

输出：

```json
{
  "status": "ok",
  "text": "来源摘要",
  "items": [
    {
      "title": "示例来源",
      "url": "https://example.com/weather",
      "snippet": "晴，20 度",
      "publishedAt": null,
      "fetchedAt": null
    }
  ]
}
```

空结果：

```json
{
  "status": "empty",
  "text": "",
  "items": []
}
```

增强模式输入额外带 `previous`（上一轮的完整输出），返回完整的新输出；只改 `items` 不够。

**task.tick@1**（宿主定时触发）

输入：

```json
{
  "scheduledAt": 1730000000000,
  "now": 1730000060000,
  "settings": {}
}
```

输出：

```json
{
  "checked": true
}
```

输出只需是 JSON；宿主代办的副作用须来自清单 calls 中已授权且启用的能力；Node 自身仍有系统权限，不是沙箱。
**chat.pre_reply@1**（gate，前置闸）

输入：

```json
{
  "localWechat": true,
  "message": {
    "platform": "wechat",
    "chatType": "group",
    "chatId": "wxid_group",
    "senderId": "wxid_member",
    "senderName": "群友",
    "text": "在吗",
    "atMe": false,
    "msgId": "2001",
    "chatTitle": "测试群"
  }
}
```

跳过：

```json
{
  "action": "skip",
  "reason": "quiet hours"
}
```

`pass` 继续询问下一个 gate；`wake` 请求接话；不带 `reason` 也可以。

**chat.prompt@1**（enhance，改系统提示词）

输入：

```json
{
  "system": "你是鲸鲸。",
  "message": {
    "platform": "wechat",
    "chatType": "private",
    "chatId": "wxid_demo",
    "senderId": "wxid_demo",
    "senderName": "主人",
    "text": "在吗",
    "atMe": false,
    "msgId": "2002",
    "chatTitle": ""
  },
  "history": [
    { "role": "user", "text": "在吗" }
  ]
}
```

输出：

```json
{
  "system": "你是鲸鲸。回复保持简短。"
}
```

3 级只有授权 `model.prompt`/`chat.history` 时才分别拿到 system/history。

**chat.before_send@1**（enhance，发送前改文本）

输入：

```json
{
  "message": {
    "platform": "wechat",
    "chatType": "private",
    "chatId": "wxid_demo",
    "senderId": "wxid_demo",
    "senderName": "主人",
    "text": "在吗",
    "atMe": false,
    "msgId": "2003",
    "chatTitle": ""
  },
  "text": "在的"
}
```

输出：

```json
{
  "text": "在的。"
}
```

**chat.dispatched@1**（observe，发送结果只读）

输入：

```json
{
  "message": {
    "platform": "wechat",
    "chatType": "private",
    "chatId": "wxid_demo",
    "senderId": "wxid_demo",
    "senderName": "主人",
    "text": "在吗",
    "atMe": false,
    "msgId": "2004",
    "chatTitle": ""
  },
  "text": "在的",
  "action": "reply",
  "sent": true,
  "reason": "sent"
}
```

输出：

```json
{}
```

返回值会被丢弃；`sent:true` 只表示宿主已向本地桥接或网关提交，不等于微信已送达。非本地 dryRun 会被明确排除；
本地 handoff 可以报告为已提交，但发送结果仍以桥接/微信侧为准。

**app.start@1 / app.stop@1**（observe，生命周期）

输入：

```json
{
  "at": 1730000000000,
  "settings": {}
}
```

输出：

```json
{}
```

`at` 是毫秒时间戳；返回值被丢弃。

### 3.2 会话状态（`state`）

`chat.pre_reply@1`、`chat.prompt@1`、`chat.before_send@1`、`chat.reply@1` 的输入与输出都支持可选 `state`（JSON 对象，≤8 KiB）；`chat.received@1` 既不读也不写 state：注册表的输入 schema 里保留了可选 `state` 字段（历史原因），但宿主只对上面四个能力注入 state，received 拿到的 `state` 不存在，输出又必须是空对象——想跨轮记忆只能写插件数据目录。它是插件自己定义的会话级数据：

- 宿主按「安装包摘要 × `platform` × `chatType` × `chatId`」隔离保存；同一插件 id 更新后包摘要变化，旧版本的 state 不可见（不迁移、不保留给新版本）；首次为 `{}`。
- 停用、卸载、更新会清除该插件的 state；内核进程重启后 state 丢失（内存实现，不落盘）；
- 单插件最多保留 200 个会话的 state，超出按最近最少使用（LRU）淘汰。
- 输出 `state` 非对象或超过 8 KiB 会被判 `invalid_capability_output`；
- 宿主先校验本次调用的完整输出（含能力 schema、`text`/`action`/`reply` 等），全部通过后才保存输出里的 `state`；校验失败时本次 state 不落库。
- 日志只记录字节数，不打印内容；
- `chat.reply@1` 的输入另含 `senderId`、`atMe`、`replyToBot`、`msgId`，可用于「同一个人 / 被引用」判定。

`chat.generate@1`、`chat.handle@1`、工具类与生命周期能力没有 state。

### 3.3 dataAccess、now/lastBot 与 mentionedNames

- `chat.prompt@1`、`chat.reply@1`、`chat.before_send@1`、`chat.generate@1` 的会话上下文按插件自己的 `dataAccess` 单独发放：`model.prompt` 控制 `system`，`chat.history` 控制 `history`；`chat.generate@1` 的会话内容在必填 `turns` 里，未授权时清成 `[]`（保留字段，不能整段删除），当前 `message` 仍发放。
- enhance 链按 `output`（`chat.search@1` 为 `previous`）递归投影到最多 3 层；未授权插件看不到 `system`/`history`，返回的同名字段也不能覆盖上一层已授权值。`now`/`lastBot` 属于默认接话上下文，不在这里裁剪。
- `now`：宿主毫秒时间戳；只出现在 `chat.pre_reply@1`、`chat.prompt@1`、`chat.before_send@1`、`chat.reply@1` 的输入（`chat.received@1`/`chat.generate@1`/`chat.handle@1` 没有）。
- `lastBot`：宿主本会话最后一条助手回复的受控投影 `{text, at, targetId}` 或 `null`；`text` ≤4000、`targetId` 是当时被回复的发送者 id（≤120），三个字段必填。它不包含完整数据库记录，也不跨会话。
- `mentionedNames`：仅出现在 `chat.received@1`、`chat.pre_reply@1`、`chat.prompt@1`、`chat.before_send@1`、`chat.reply@1`、`chat.dispatched@1`、`chat.handle@1` 的 `message` 里；最多 4 个名字、每个 ≤40 字符，只有名字没有 id，空数组表示没有叫别人。`chat.generate@1`/`chat.search@1` 的 `message` 精简构造，没有该字段。

## 4. 入口与宿主调用
### 4.0 模式、错误与兼容
- **gate**：只用于前置询问。多个 gate 提供者按插件 id 顺序执行；`pass` 继续，首个 `skip`/`wake` 生效。单个提供者抛错、输出不合法或超时，由分发器记录后按 `pass` 继续（fail-open），不能因为插件故障把主人消息静默吞掉。
- **enhance**：按提供者顺序串行；收到上一层有效结果（`chat.search@1` 为 `previous`，其它能力为 `output`），必须返回完整的新输出。失败是否回退取决于能力的 `sideEffect`：`none`/`network-read` 记录后退回上一结果，其它副作用能力向上抛错。
- **observe**：只读回调，返回值一律丢弃；失败只记录日志，不影响主流程。
- **route**：见 §3 的优先级、严格 pass 和失败语义；`priority` 不可用于 replace/enhance。
- **replace**：同一能力同一作用域只允许一个提供者；冲突在调用任何插件前返回 `capability_owner_conflict`。宿主对 `chat.search@1` 这类只读增强会选择回退内置实现（不是静默关闭插件），日志里能看到 `[search] stage=search_failed … code=capability_owner_conflict`；两个搜索插件同时启用时用户看到的是「插件搜索不生效」，所以作者不要把两个插件都写成 `replace`。
- **生命周期**：`app.start@1` 在 `createRuntime` 完成、`server.listen` 之前按授权快照装配；运行中启用/更新后由同一份 500ms 授权 reconcile 补发，同一签名（id+包摘要+授权代次+授权字节摘要）只通知一次。正常停机对仍有效且本进程通知过 start 的插件 await `app.stop@1`；撤权/卸载/更新优先，旧快照不再执行，因此不保证收到 stop。日志不打印 settings。


```js
exports.providers = {
  'tool.run@1': async (input, { host, settings, signal }) => {
    const status = await host.call('status.read@1', {});
    return { chars: [...String(input.text || '')].length, version: status.version };
  },
};
```

- `providers` 的键必须与清单 `provides` 一致；别用旧接口的 `hooks` / `run` / `onHook` 别名。
- 站内调用只允许当前这次执行发起，且必须是清单 `calls` 里声明、宿主已启用的能力。
- 宿主能力：完整清单（输入、输出、副作用、是否需要授权、是否对插件开放）见 本节的机器能力索引，
  唯一事实源是 `src/services/pluginProtocolRegistry.json`；`levels.4.calls` 就是插件可声明的白名单。
  宿主内部（HTTP 路由、桥接取件、定时任务）和插件 `host.call` 走同一个分发器：
  `runtime.capabilities.invokeHost(能力名, 输入)`。按用途分：

| 类别 | 能力 ID |
| --- | --- |
| 只读状态 | `status.read@1`、`settings.read@1`、`features.read@1`、`persona.read@1`、`plugins.status@1`、`wechat.status@1`、`bridge.status@1`、`care.decide@1`、`digest.status@1`、`diary.status@1`、`reminders.list@1`、`reminders.rules@1`、`stickers.status@1`、`moments.latest@1`、`moments.snapshot@1`、`moments.settings@1` |
| 读隐私数据（需授权） | `memory.recent@1`、`memory.recall@1`、`diary.read@1`、`contacts.search@1`、`contacts.list@1`、`contacts.get@1`、`moments.request@1`、`moments.action@1`、`moments.result@1` |
| 写 / 外部动作（需授权） | `reminders.create@1`、`reminders.cancel@1`、`memory.write@1`、`persona.write@1`、`settings.write@1`、`stickers.enqueue@1`、`message.send@1`、`moments.publish@1` |
| 运行时开关（需授权） | `features.control@1` |
| 计费模型调用（需授权） | `diary.generate@1`、`digest.generate@1`、`search.query@1`、`model.complete@1` |

- `message.submit@1` 是保留能力，`enabled: false`：可以写进清单方便将来升级，但运行时不会执行，
  UI 会标成「宿主未开放」。发送请用 `message.send@1`（排队到宿主发送通道，语音用 `delivery:'voice'`）。
  `queued` / `submitted` / `confirmed:false` 都不等于微信已送达。
- `pat.ack@1` 是桥接拍一拍回执的宿主内部能力，登记为 `local-write`，但不在 4 级 `calls` 白名单里。作者 CLI、
  启动器清单校验和运行时都拒绝插件声明或调用；HTTP 入口继续要求本机回环 + 桥接 token。
- 宿主能力没有「唯一所有者」：同一项能力可以被任意多个插件同时声明和调用，各自按自己的授权判定；
  这与 provider（`chat.reply@1` 等）的替换名额限制是两回事。


## 4.1 宿主能力索引（仅 4 级）

完整字段来自随包 protocol.json，不手抄易过期的能力全表。启动器与作者工具按注册表校验；只有 registry.levels[4].calls 中的能力可以声明，enabled:false 仍不可执行。
##### 分发模型：宿主能力没有唯一所有者

宿主在内部登记能力，插件只通过 `host.call` 使用；宿主内部调用不经过插件授权。

- **宿主内部调用**（HTTP 路由、桥接取件、定时任务）传 `plugin = null`，只校验输入输出；
- **插件调用**传插件对象，额外校验「授权有效 → 清单已声明 → 能力已开放」；
- 同一个宿主能力可以被**任意多个插件同时声明和调用**，不存在谁先登记谁独占，
  也不会像 provider（`chat.reply@1` 等）那样有「唯一所有者/替换名额」限制；
- 宿主实现按领域拆分，HTTP 路由只保留传输层；插件只需按本协议调用，不需要阅读宿主源码。

**失败码：先分「插件可见」与「宿主诊断」**

Node 4 级 Worker 的实际反馈是：大多数宿主实现错误、参数/返回校验错误会被统一折叠成 `host_call_failed`；撤权和超时可能直接终止本次调用，插件未必能 catch 到原始分发器错误码。**不要按内部码分支，也不要在失败后盲目重试。**

插件在 `host.call` 返回里能看到的码（`ok:false`）：

| 码 | 含义 | 建议处理 |
| --- | --- | --- |
| `host_capability_disabled` | 能力已登记但被宿主关闭（如 `message.submit@1`） | 不重试，提示用户 |
| `host_capability_not_declared` | 清单 `calls` 或授权里没有这个能力 | 改清单并重新授权 |
| `host_call_limit` | 本次调用的并发/次数超过上限 | 减少调用或拆批次 |
| `host_input_limit` / `host_output_limit` | 输入或输出超过 512 KiB | 缩小数据 |
| `host_capability_unavailable` | 已登记但宿主没有装配实现 | 视为不可用，不要重试 |
| `host_call_failed` | 其它宿主调用失败（内部码见下） | 按一次普通失败处理，不按内部码分支 |

可能直接终止本次 invocation、未必能以返回值形式捕获的码：

| 码 | 含义 |
| --- | --- |
| `grant_revoked` | 授权已撤回或代次变化 |
| `capability_timeout` | 超过调用时限 |
| `invalid_plugin_ipc` | Worker 与宿主的调用消息不合法 |
| `plugin_error` | 插件自身抛错或返回不合契约 |

宿主诊断码（分发器内部使用，插件通常只会看到 `host_call_failed`；写日志或排查时参考，不要用于业务分支）：

| 码 | 含义 |
| --- | --- |
| `host_capability_unknown` | 注册表里没有这个能力名 |
| `invalid_host_capability_input` / `invalid_host_capability_output` | 输入/输出不符合注册表 schema |
| `capability_aborted` | 调用被取消 |
| `plugin_required` | 该能力只接受插件上下文（目前只有 `message.send@1`） |
作者工具和启动器都从同一份注册表生成能力目录；本文的表格就是它的视图，不需要另行阅读宿主源码。

##### 查询完整能力契约

在 skill 目录输出全部插件可声明的能力（去重），包括 schema 名称、enabled、requiresConsent 与 sideEffect：

```bash
node -e "const r=require('./protocol.json').registry; console.log(JSON.stringify([...new Set(r.levels[4].calls)].sort().map(name=>({name,...r.calls[name]})),null,2))"
```

输入输出从 registry.schemas[spec.inputSchema] / registry.schemas[spec.outputSchema] 继续查；其中 object.additionalProperties:false 的对象不可多传字段。schema 为开放对象的能力还会经过宿主业务校验，不能把未写明的字段当作可用能力。

按用途和副作用选能力，尤其先看 [当前宿主能力与边界](host-capabilities.md)：图片与回执、语音、记忆/人设/设置、受管进程与转发均由该文引导到当前 schema，不沿用历史审计中的“无接口”结论。

- reminders.create@1 创建的仍是普通提醒，遵守宿主解析、额度、列表和取消规则；任务额外冻结插件来源授权，撤权后未执行任务作废。不要调用内部的提醒领取/回执接口。
- moments 的读取、互动与发表受宿主当前在线且已确认的微信账号约束，不能传 account/gate 来绕过账号与权限闸；发表成功响应不是已经在微信完成。
- features.control@1 只允许当前授权代次的运行时禁用覆盖，不能开启用户已关闭的功能或改写受保护开关；批准一个 call 不给其他 call 扩权。
- 宿主内部 pat.ack@1、reminders.* 回执与 stickers.* 领取能力不因存在于注册表就对插件开放；只认 levels[4].calls。

## 4.2 常用写入能力：可复制请求体与权限过滤

所有写入都要求：能力在清单 `calls` 里声明、启用时授权、插件授权仍有效；输入不符合 schema 会在调用前被拒绝。下面是直接可用的请求体（字段按需取用，未列字段不要臆造）。

**settings.write@1**（改设置，返回 `{ok,status,settings}`）

```json
{
  "thinking": true,
  "temperature": 0.8,
  "userName": "主人",
  "group": { "requireAt": true, "freeChat": true, "freeChatChance": 0.06, "cooldownSec": 60 }
}
```

约束：`thinking` 布尔；`temperature` 0–2；`userName` 最长 24 字（空字符串表示恢复默认称呼）；`group.freeChatChance` 0–1；`group.cooldownSec` 0–3600。`apiKey` / `visionApiKey` 会被**静默丢弃**（插件不能改密钥，密钥只能从启动器/本机设置页写入）。

**persona.write@1**（改人设，返回 `{ok,persona,tokenCheck,warnings,llm}` 或 `{ok:false,error}`）

```json
{
  "name": "鲸鲸",
  "personality": "温和、爱吐槽，但会认真办事",
  "customPrompt": "说话简短，先回答再解释。",
  "emoji": "正常",
  "maxBubbles": 2
}
```

约束：`name` 最长 40 字；`emoji` 只能是 `关` / `少` / `正常` / `多`；`customPrompt` 过长会按 token 上限返回 `ok:false`（不静默截断）。插件路径会丢弃 `model`：切模型属于设置页的明确操作。

**memory.write@1**（追加记忆）

```json
{"chatId":"wxid_demo","chatType":"private","mode":"message","text":"主人今天加班"}
```

```json
{"chatId":"wxid_demo","uid":"wxid_demo","mode":"note","text":"喜欢喝不加糖的美式"}
```

约束：`mode:"note"` 需要 `uid`；只追加 assistant 消息/长期偏好，不伪造用户发言。

**reminders.create@1**

```json
{"chatId":"wxid_demo","chatType":"private","text":"提醒主人开会","at":1730000000000,"name":"主人"}
```

约束：`at` 是毫秒时间戳；`text` 最长 200 字；`chatType` 只接受 `private` / `group`。

**message.send@1**（排队发送，返回 `{id,status:"queued",confirmed:false}`）

```json
{"chatId":"wxid_demo","chatType":"private","text":"在的","delivery":"text","name":"主人"}
```

```json
{"chatId":"wxid_demo","text":"语音内容的文字稿","delivery":"voice"}
```

约束：插件不能指定发送账号；`queued` / `confirmed:false` **不是已送达**；`delivery:"voice"` 只表达“发语音”的意图，音频由宿主发送通道处理。

**stickers.enqueue@1**

```json
{"emotion":"开心","chat":"wxid_demo"}
```

约束：`emotion` 的合法值由宿主校验；排队不等于已发出。

**moments.publish@1 / moments.action@1**

```json
{"action":"test","withImage":true}
```

```json
{"action":"like","publisher":"示例昵称","keyword":"今天的动态"}
```

```json
{"action":"comment","publisher":"示例昵称","keyword":"今天的动态","content":"好看"}
```

约束：`moments.publish@1` 的 `ok:true` 只表示草稿生成已开始；`gate` 是宿主/桥接内部闸门，插件传会被拒绝；互动与发表都不能指定账号，`account` 字段会被丢弃。
## 5. 授权、执行与撤销

- 安装不执行任何代码，也不产生授权。
- 主题通过启动器主题管理器启用/停用，不进入数字插件授权/Worker；其 HTML/JS 资源仍是可执行内容，按隔离 WebView 运行。
- 3 级启用时，只要用户选中的 provider 里包含 `chat.reply@1`、`chat.pre_reply@1`、`chat.prompt@1`、`chat.before_send@1`、`chat.received@1` 任一聊天内容类能力，就要确认聊天访问（读取当前消息/系统提示词/历史与发送前改写范围）；4 级启用时须确认完整系统权限。授权记录绑定等级、插件 ID、安装包摘要、入口摘要、授权代次、
  批准的 provider 列表、call 列表、dataAccess 列表与设置快照。
- 启用时可逐项勾选清单声明的 provider、call 与 dataAccess；三个批准列表都必须是清单/注册表允许的唯一子集，空列表合法。初次启用默认保留 provider 以维持插件主功能，但宿主 call 与额外聊天数据默认不选，需要用户主动开启；未选时插件可能无法完整工作。宿主未启用的 call 不能写入授权，也不能到达 `host.call`。旧版全量授权继续可读。
- 4 级声明 `dataAccess` 时，启用确认框也会展示具体数据范围（当前为 `chat.history` / `model.prompt`）。
- 修改设置只更新授权记录里的设置快照，保留原批准集合、授权代次和包/清单/入口摘要；不会因保存设置扩权或轮换 epoch。授权字节摘要变化仍会让本次运行中的旧快照失效。
- 停用/更新会撤销授权、终止受管理的 Worker；已经发生的外部副作用无法撤回。
- 每次调用有超时预算，排队时间计入预算；超时、取消、撤权都会拒收迟到结果。
- 同时最多 2 个 Worker、最多 16 个已安装插件、单次输入输出 512 KiB、单份设置 64 KiB。
- 失败返回稳定错误码：`invalid_capability_input`、`invalid_capability_output`、`capability_owner_conflict`、
  `capability_not_declared`、`capability_timeout`、`capability_aborted`、`grant_revoked`、
  `host_capability_not_declared`、`host_capability_disabled`、`plugin_error`。

**Node 插件不是沙箱。** 它以自己的 Windows 用户身份运行，可以读写文件、联网、启动其他进程；
`calls` 只约束「宿主代为执行的能力」，不能限制代码本身。只启用信任的作者。

### 5.1 重写与重构时的兼容边界

- **对外必须保持**：插件入口与包结构、能力名与输入输出 schema、模式/作用域、授权与确认语义，以及旧设置/旧插件数据继续可读。透明的重写/重构在「授权未撤回、安装包与设置都不变」的前提下，不得要求用户重新授权；一旦撤权、换包或改设置，仍按现有规则重新确认。
- **内部可随版本改**：宿主内部 IPC、调度实现、进程/Worker 机制不构成插件 API，可以与宿主一起改；但不能把跨调用状态隔离等内部实现细节变成可观察变化。外部行为、触发时机、重试与错误语义不得静默改变；入队/排队不等于已送达，不得因重写改变这一语义。插件也不应依赖内部消息格式。
- **内部 HTTP 不是 SDK**：`/api/*`、`/api/plugins/run` 等只服务启动器、桥接和宿主自身，不承诺对插件兼容；插件只依赖本协议与 `host.call`。

## 6. 作者工具

使用随 skill 的独立工具，不依赖宿主工作区或 npm install：

```text
node <skill>/scripts/author.js init <新目录/my-tool> 2
node <项目>/build.js
node <项目>/test.js
node <skill>/scripts/author.js validate <项目或ZIP>
node <skill>/scripts/author.js test <项目或ZIP>
node <skill>/scripts/author.js market-check <项目>
node <skill>/scripts/author.js pack <项目> --out <新ZIP>
node <skill>/scripts/author.js trial <ZIP>
```

`validate` / `test` / `trial` 都是静态检查，不执行插件。test 检查 CommonJS 语法或编译校验受限 Wasm，不实例化；trial 的 executed/installed/authorizationGranted 都为 false。真实行为必须另跑已检查的作者测试，用合成输入与假宿主。模板与构建说明见 [制作与测试](workflow.md)。

## 7. 安装、更新与卸载

- 启动器「插件市场 → 从本地安装」选择 ZIP；确认框会显示提供者、版本、声明的 provider、calls 和作者变化。
- 独立主题安装后通过主题管理器应用/停用/卸载；应用主题不得改变宿主导航或跳过安全确认。
- 旧版独立 `data/launcher-theme.json`会在免责声明放行后登记为 0 级主题插件（`legacy-theme-<视觉摘要前 8 位>`）。现有外观数据保留在主题快照中，快照同时记录选中的插件 ID，重复打开不会重复迁移。
- 首次进入插件市场必须先阅读页内免责声明：全文滚到底并停留满 10 秒才能确认，确认与正文摘要一起保存到本机；正文更新后旧确认自动失效，需要重新阅读。
- 在插件卡片启用：1–4 级都会写入授权记录；1–2 级没有额外权限弹窗，3 级在声明任一聊天内容类能力（`chat.reply@1`/`chat.pre_reply@1`/`chat.prompt@1`/`chat.before_send@1`）时确认聊天访问，4 级确认完整系统权限。插件总开关（`features.plugins`）默认关闭。此前未声明 `level` 的开发版包须更新清单、重新打包并重新授权，不会被自动升为 4 级。
- 同一 ID 更新必须升版本、保持作者一致；更新后需要重新启用，设置保留，授权重新签发。
- 卸载会删除包文件、授权、设置与该插件的会话状态。

## 8. 投稿

投稿目标固定为 `Muzi0336/WG-plugins:main`。作者交 `plugins/<id>/plugin.json`、该等级入口、`packages/<id>-<version>.zip` 和可审核的源码说明；目录条目、下载地址与 SHA-256 由市场 CI 生成，不要手改 `index*.json`。同一 id 只能升版本、作者不变，已发布版本包不覆盖。独立主题与 1–4 级插件走同一目录与可信校验流程，但主题使用自己的 kind/runtime/resources schema。

## 9. 旧启动器兼容

- 主题要求 4.5.0 及以上；`ui.chrome` 属于当前 4.5.0 主题契约，不额外要求 4.6.0。旧 0 级和数字等级伪装主题清单不兼容，升级协议后拒绝旧清单，不自动迁移。
- 页级样式 `launcher-pages.json` 只由启动器读取，旧启动器忽略该文件，默认外观与顺序不受影响。
- 新启动器仍能读入旧格式 `launcher-theme.json`。迁移后的快照包含插件 ID，旧启动器无法读取这一新格式。
