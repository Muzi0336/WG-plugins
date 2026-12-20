# 插件创作指南（whale-plugin/1）

本文面向鲸鲸 4.5 插件市场。先确定用户要完成的行为，再选择等级、扩展点和授权。当前协议的事实源是本 Skill 根目录的 `protocol.json`：使用 `registry.levels`、`registry.providers`、`registry.calls` 和 `registry.schemas`，不要凭相近名称猜接口。

分享图片、逐图含义和向量时，走[纯数据表情包流程](sticker-packs.md)。用 `whale-sticker-pack/1` 打包，无需插件入口或等级。下文适用于功能插件和主题。

## 选择入口与等级

| 需求 | 等级 | 入口与运行时 | 授权边界 |
| --- | --- | --- | --- |
| 全局外观、页面界面与壁纸 | 独立主题类型 | `theme.json` / `theme-runtime` | 无插件等级与宿主能力 |
| 手动整数工具 | 1 | `plugin.wasm` / `wasm-restricted` | 无网络、文件、进程及宿主能力调用 |
| 手动文本工具 | 2 | `plugin.wasm` / `wasm-restricted` | 同上 |
| 观察当前消息、拦截回复、增强提示词或草稿 | 3 | `plugin.wasm` / `wasm-restricted` | 按声明授权聊天历史和提示词；`calls` 必须为空 |
| 模型、搜索、定时、发送、文件、进程或外部服务 | 4 | `plugin.js` / `node-full` | 启用时确认完整系统权限；Node 本身不是沙箱 |

等级由实际入口及能力决定。不能把需要 Node 的实现改成低等级标签。3 级支持的聊天扩展点以 `registry.levels["3"].providers` 为准；4 级也只能调用自己声明且宿主启用的能力。

## 初始化独立项目

在安装好的 Skill 目录运行下列命令。将示例路径换成自己的项目路径，末级目录名会成为作品 ID。工具拒绝覆盖已有目录。

```bash
node scripts/author.js init "/path/to/my-tool" 2
node scripts/author.js init "/path/to/my-theme" theme
```

手动文本工具可从 2 级起步。若还需要读取宿主版本，可用 4 级模板并参考 [Node 示例](node-plugins.md)。Wasm 项目按[独立制作与验证](workflow.md)构建。主题使用独立的 `kind: "theme"`，不声明数字等级。

## 清单和处理器示例

下方用 4 级 Node 展示清单和处理器的对应关系。只有字符计数需求时使用 2 级即可。

```json
{
  "format": "whale-plugin/1",
  "level": 4,
  "id": "my-tool",
  "name": "我的工具",
  "author": "你的署名",
  "version": "1.0.0",
  "minAppVersion": "4.3.0",
  "description": "手动统计输入字符数",
  "entry": "plugin.js",
  "runtime": "node-full",
  "provides": {
    "tool.run@1": { "mode": "tool", "scope": "manual" }
  },
  "calls": []
}
```

对应的 `plugin.js`：

```js
'use strict';
exports.providers = {
  'tool.run@1': async input => ({ chars: [...String(input.text || '')].length }),
};
```

`exports.providers` 的键要与清单逐字匹配。需要宿主能力时，把实际使用的名称加入 `calls`，再使用 `host.call(名称, 输入对象)`；参数和返回值按注册表 schema 校验，见 [4 级 Node 创作](node-plugins.md)。

## 扩展点怎么选

| 用户行为 | provides | mode / scope | 等级 |
| --- | --- | --- | --- |
| 卡片手动运行 | `tool.run@1` | `tool` / `manual` | 1–4 |
| 消息观察 | `chat.received@1` | `observe` / `all` | 3–4 |
| 回复前判断 | `chat.pre_reply@1` | `gate` / `all` | 3–4 |
| 增强系统提示词 | `chat.prompt@1` | `enhance` / `all` | 3–4 |
| 草稿处理 | `chat.reply@1` | `observe`、`enhance` 或 `replace` / `all` | 3–4 |
| 发送前处理文本 | `chat.before_send@1` | `enhance` / `all` | 3–4 |
| 替换生成或接管回复 | `chat.generate@1`、`chat.handle@1` | `replace` / `all` | 4 |
| 替换或增强检索 | `chat.search@1` | `replace` 或 `enhance` / `all` | 4 |
| 定时运行 | `task.tick@1` | `schedule` / `all`，另填 `intervalSeconds` | 4 |
| 启停与提交结果观察 | `app.start@1`、`app.stop@1`、`chat.dispatched@1` | `observe` / `all` | 4 |
| Agent 查询工具 | `agent.tool@1` | `tool` / `agent` | 2、4 |

生成支持 `replace` / `route`，检索支持 `replace` / `enhance` / `route`；需要多个插件按条件接力时使用 route 和严格 `{ "action": "pass" }`，优先级规则见 [当前能力](host-capabilities.md)。

完整输入输出见 `registry.schemas`，表格只用于选型。声明一个扩展点不会自动补出其实现或额外权限。`observe` 的返回值不能用来修改宿主；`chat.dispatched@1` 也不是微信送达证明。

### 2 级只读与 4 级联网 Agent 工具

2 级受限 Wasm 与 4 级 Node 插件可以让聊天模型调用查询工具：`provides` 声明 `agent.tool@1`（`mode: "tool"`、`scope: "agent"`），清单再写 `agentTools`：

```json
"agentTools": {
  "word": {
    "description": "查询词条",
    "parameters": {
      "type": "object",
      "additionalProperties": false,
      "properties": {"term": {"type": "string", "maxLength": 64}},
      "required": ["term"]
    }
  }
}
```

- 每个插件最多 4 个工具，键名须匹配 `^[a-z][a-z0-9_]{0,23}$`（完整 `plugin_<id>_<key>` 最长 64 字符）；`description` 非空、最多 480 字节。
- `parameters` 是宿主校验的参数 schema：最多 8 个参数，参数名 `^[a-zA-Z][a-zA-Z0-9_]{0,31}$`，类型只用 `string` / `integer` / `number` / `boolean`，不能嵌套对象或数组；字符串参数必须写 `maxLength`（≤512），`enum` 最多 8 项。
- 声明 `agentTools` 时等级必须是 2 或 4，不能声明 `compat`。2 级的 `calls` 必须为空，不得声明 `dataAccess`；4 级可按授权声明 `calls`，也可组合合法聊天 provider 并申请 `dataAccess`，但不向 Agent 调用注入聊天上下文。2 级保持按插件 ID 单独同意；4 级须在 settingsSchema 提供布尔字段 `allowAgentQueries`（缺省关闭），保存为 true 且宿主联网、聊天工具均开启才公布工具。4 级仍需完整权限确认，并非只读沙箱。工具只接收校验后的参数；Node 上下文另提供自己的 settings（可含 Key），不得回显给模型。2 级超时 3 秒，4 级 10 秒，输出统一最多 4096 字节。

## 设置与用户说明

所有配置、预览、运行和结果统一放在「插件市场 → 已安装 → 插件卡片 → 设置」。用 `settingsSchema` 描述表单：根必须为 object，支持的关键字见 `registry.settingsSchema.supportedKeywords`。不要加入该白名单没有的 `default` 等关键字；默认值由实现处理并写进 README。

- 控件形态：`string` 可用 `format` 选 `text`（默认）、`multiline`（多行）、`secret`（密码框 + 显示切换）、`color`（色块 + 调色窗）、`file` / `directory`（本机选择）、`time` / `ranges`（24 小时制时间 / 时段）、`notice`（宿主渲染的只读提示条，不是输入项）。
- 数字：`minimum` + `maximum` 会渲染成滑块加输入框；`step` 指定滑块刻度，没写时按范围自动取。
- 枚举：`enum` 不超过 4 项时用单选按钮，多了是下拉。
- 列表：`type: "array"` + 标量 `items`，支持 `minItems` / `maxItems`；列表项不接受 `format`。
- 表格：`items` 写成一层对象（`properties` + `required` + `additionalProperties: false`）时渲染成表格，单元格只收标量且不带 `format`；不支持嵌套表格。
- 保存时宿主会归一化取值（`9:00` → `09:00`、`#a1b2c3` → `#A1B2C3`），插件按归一化后的写法读取。

代码必须消费用户保存的设置，并测试缺项、非法值和改变设置后的行为。需要系统提示词或历史时显式申请 `dataAccess` 中的 `model.prompt` / `chat.history`；不要用文件访问绕过宿主数据授权。插件 README 应包含用途、最低版本、等级、provides/calls、设置表、可复制 JSON、故障处理及未实现能力。

## HTML 完整主题（Schema 1）

完整主题和轻量外观共用 `schema: 1`。主题不是分级插件，`plugin.json` 使用 `kind: "theme"`、`runtime: "theme-runtime"`、`entry: "theme.json"`，省略 `level`、`provides`、`calls`、`settingsSchema` 和 `dataAccess`。完整 HTML 主题要求支持该运行时的客户端（本轮开发目标 4.9.0；未发布能力不能当作旧客户端已有能力）。

```json
{
  "schema": 1,
  "id": "my-html-theme",
  "name": "我的工作台",
  "type": "full",
  "compatibility": {"sdk": "^1.0.0", "platforms": ["windows", "linux", "macos"]},
  "permissions": ["storage"],
  "settings": [{"key": "compact", "type": "boolean", "label": "紧凑视图", "default": false}],
  "preview": "ui/preview.png",
  "ui": {
    "layout": "full", "engine": "html", "entry": "ui/index.html",
    "script": "ui/app.js", "fallback": "native",
    "assets": ["ui/style.css", "ui/preview.png"]
  }
}
```

入口和清单脚本由宿主加载，HTML 不要重复引用 `ui.script`。CSS、图片、字体及其他脚本逐一列入 `ui.assets`（最多 50 项），使用包内相对路径；预览图必须同时列入资源清单。资源只放在 `ui/` 或 `background/`，未声明文件、重复资源、不安全路径和不支持的类型都会被拒绝。主题业务接口使用宿主注入的 `window.whale`，不用直接请求内核地址；初始化完成调用 `whale.theme.ready()`。候选预加载期间只能读取初始化信息，业务写入应在激活后由用户触发并交给宿主确认。

`settings` 最多 50 项，支持 `boolean` 和 `number`；数值设置必须同时给出有限的 `min/default/max`。主题元数据权限与插件清单权限是不同入口，实际 SDK 和最低版本以对应客户端文档为准。制作后按下文的 `test`、`market-check`、`pack` 检查，打出的 ZIP 再做 `test`。打包成功仅证明静态资源闭环，仍需客户端安装、权限拒绝、应用、升级与回滚验收。

本轮 4.9.0 宿主开发快照还提供以下固定业务接口；本地协议快照与校验通过不代表这些能力已经随正式客户端发布。先查询 `whale.capabilities.get()`，再调用已授权接口。候选预加载期间不开放这些业务读取与写入。

| 主题权限 | JavaScript 接口与范围 |
| --- | --- |
| `stickers.read` | `whale.stickers.getStatus()` 返回分类计数，`whale.stickers.list({limit, category})` 返回逻辑标识、分类与标签；列表最多 100 项，不提供图片正文或本地路径。 |
| `stickers.write` | `whale.stickers.rescan()` 请求宿主确认后重新扫描图库；声明权限不代表可以静默执行。 |
| `diagnostics.read` | `whale.diagnostics.summary()` 读取固定运行状态、桥接状态与脱敏计数，不读取日志正文、账号、凭据或本地路径。 |
| `plugins.read` | `whale.plugins.list({limit})` 最多返回 100 项，仅含 `id/name/version/kind/enabled`；不返回完整清单、插件配置或安装路径。 |

## 主题 chrome

独立主题可在 `theme.json` 的 `ui.chrome` 中声明启动器外观 token。字段均可选；未知字段、非法枚举、类型错误或越界数字会被市场静态校验拒绝。轻量与局部页面主题的 `minAppVersion` 不得低于 `protocol.json` 的 `registry.themes.minAppVersion`（当前 4.5.0）；`ui.layout: "full"` 完整 HTML 主题不得低于 `registry.themes.packageSchema.fullLayout.minAppVersion`（当前 4.9.0）。两者统一使用 `schema: 1`，布局能力决定客户端最低要求。市场 ZIP 校验与作者 `market-check` 都会拒绝完整布局低报最低版本的包。

| 字段 | 类型与范围 |
| --- | --- |
| `navigation.layout` | `sidebar` / `rail` / `bottom` |
| `navigation.itemStyle` | `pill` / `tile` / `underline` |
| `navigation.showLabels` | boolean |
| `navigation.width` | number，56–280 |
| `navigation.labels` | object；键为 `status` / `persona` / `stickers` / `voice` / `moments` / `reminders` / `bridge` / `diagnostics` / `plugins` / `settings`，值为 1–24 字符字符串 |
| `navigation.icons` | object；键同上；值为 `dashboard` / `person` / `stickers` / `voice` / `moments` / `reminders` / `bridge` / `diagnostics` / `plugins` / `settings` |
| `navigation.groupLabels` | object；仅允许 `workspace` / `connection` / `system` 键，值为字符串 |
| `topBar.style` | `solid` / `transparent` / `floating` |
| `topBar.height` | number，40–100 |
| `topBar.brandTitle` | 字符串，0–30 字符 |
| `topBar.brandIcon` | `wave` / `water` / `star` / `heart` / `sparkle` / `leaf` / `whale` |
| `topBar.showVersion` / `topBar.showStatus` | boolean |
| `topBar.actions` | 唯一数组，项仅 `announcement` / `theme` / `settings` / `restart` / `power`；省略时使用宿主默认顺序，空数组合法 |
| `typography.<role>.size` | `role` 为 `navigation` / `title` / `body` / `control` / `input` / `caption` / `label` / `value` / `dialog` / `code` / `table` / `menu` / `tooltip` / `brand` / `navigationGroup` / `icon`；number，9–40 |
| `typography.<role>.weight` | 100–900 的百位整数 |
| `typography.<role>.lineHeight` | number，0.8–2.2 |
| `typography.<role>.letterSpacing` | number，-2–8 |
| `controls.button.style` | `filled` / `outline` / `ghost` / `text` |
| `controls.input.style` | `filled` / `outline` / `underline` |
| `controls.button.radius` / `controls.input.radius` | number，0–28 |
| `controls.button.height` | number，28–72 |
| `controls.input.height` | number，28–72；严格固定所有单行输入框高度。多行输入框不使用该高度，继续按内容自适应 |
| `controls.checkbox.size` / `controls.checkbox.radius` / `controls.checkbox.gap` | number；分别为 12–28 / 0–12 / 2–20 |
| `controls.dropdown.height` / `controls.dropdown.radius` / `controls.dropdown.padding` | number；分别为 28–72 / 0–28 / 4–24 |
| `controls.slider.trackHeight` / `controls.slider.thumbRadius` | number；分别为 2–12 / 6–18 |
| `controls.chip.height` / `controls.chip.radius` | number；分别为 24–48 / 0–24 |
| `controls.switch.padding` | number，0–16 |
| `controls.switch.tapTarget` | `shrink` / `padded` |
| `controls.progress.thickness` / `controls.progress.radius` | number；分别为 1–12 / 0–12 |

完整示例见 `assets/templates/theme/theme.json`。导航布局与控件样式不会移除宿主的危险操作确认。

## 自测与交付

1. 为实际行为写测试：正常输入、空输入、范围边界、禁用和依赖不可用；修改设置后结果应符合预期。
2. 按[独立制作与验证](workflow.md)构建和打包。使用随 Skill 的 `node <skill>/scripts/author.js validate <绝对目录>`、`test <绝对目录>`、`market-check <绝对目录>` 和 `trial <绝对目录>`；这些都是静态检查，trial 不会试运行。另跑作者行为测试，不能把静态通过当作行为通过。
3. 在目标客户端验证安装、授权拒绝与允许、设置、运行、停用、更新和卸载。没有客户端时，如实写「未完成客户端试装」。
4. 默认交付独立源码和固定版本 ZIP。用户明确要求投稿后，按[投稿指南](submission.md)进行市场自检。宿主接口有缺口时交付草稿和缺口说明，不能伪造等价实现。

复制主题示例并修改插件 ID 时，`theme.json` 的 `id` 也必须与 `plugin.json` 同步，否则包校验会拒绝。
