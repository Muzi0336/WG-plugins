# 鲸鲸主题包制作与验收

先确定完整主题、局部页面或配色，以及要保留的业务操作、目标平台和用户素材授权。重画界面时可自定信息结构，在主题里用正式接口调用业务能力。主题独立分发，无数字等级，不需要安装 npm 运行时。

## 选择模板

查看 `source.json` 的 `themeSdk.commit` 确认配套源码。`themeSdk.preview` 为 true 时使用的是分支上的作者工具。相同的客户端版本号可能对应不同提交。请在目标启动器实测，尤其注意可选启动状态和点击反馈。已有主题可以保留原目录结构。

| 用户需求 | init 参数 | 模板行为 | 版本 |
| --- | --- | --- | --- |
| 只定制全局弹窗 | [`theme-dialog`](../assets/theme-dev/templates/dialog-theme/theme.json) | 夜航。保留内置页面，分别配置窗口、文字、输入框、菜单与按钮 | 4.10.0 配套版 |
| 只修改配色 | [`theme-color`](../assets/theme-dev/templates/color-theme/theme.json) | 使用颜色令牌，无需背景文件、页面或脚本 | 4.5.0 |
| 配色、字体、导航、控件、静态或动态壁纸 | [`theme`](../assets/templates/theme/theme.json) | 渐变壁纸搭配 `ui.chrome`，全部原生页面可用 | 市场下限 4.5.0 |
| 只重做一个或几个页面 | [`theme-partial`](../assets/templates/theme-partial/theme.json) | 仅替换 `status`，显示实时状态并提供原生状态页入口 | 局部布局下限 4.5.0，示例使用 SDK，保守声明 4.9.0 |
| 自定义工作台、完整 HTML 内容区 | [`theme-full`](../assets/templates/theme-full/theme.json) | 一个 HTML 文档、独立 CSS 和脚本，可打开原生页面 | 完整布局下限 4.9.0 |
| 自绘全部分区 | [`theme-selfdraw`](../assets/theme-dev/templates/html-selfdraw-theme/theme.json) | 自定布局和输入控件，使用页面事务及受保护的操作 | Windows 4.10.0 配套版 |
| 液态玻璃与人物完整参考 | [`theme-whalehaus`](../assets/theme-dev/templates/whalehaus/theme.json) | 独立素材与动效、表单、命令和业务列表 | Windows 4.10.0 配套版 |
| 独立开屏 | [`theme-startup`](../assets/theme-dev/templates/html-startup-theme/theme.json) | 真实加载阶段、静音视频和 GIF | Windows 4.10.0 配套版 |
| 重排所有页面，在主题内编辑、管理插件和操作图库 | [`theme-workspace`](../assets/theme-dev/templates/html-workspace-theme/theme.json) | 自绘导航、功能区、操作菜单、字段搜索和系统工具栏 | Windows 4.10.0，SDK 1.1 |

下限来自 [protocol.json](../protocol.json) 的 `registry.themes.minAppVersion` 和 `registry.themes.packageSchema.fullLayout.minAppVersion`。布局下限不能证明某个 SDK 方法已在该客户端发布。投稿前核对目标市场 **base** 的注册表和校验器。功能区权限使用与启动器同步的 [SDK 目录](../assets/theme-dev/catalog.json)，其固定源码提交见 `source.json` 的 `themeSdk`。旧市场可能只接收基本外观及局部页面字段，缺少 `packageSchema.fullLayout` 时不要投稿完整主题。若不支持 `type`、`permissions` 等新增元数据，保留受支持的轻量功能，明确缺少的能力，避免虚报版本或删权限强行通过。

## 先定位一个页面

要做独立布局，从 `theme-selfdraw` 开始。要改内置主题的一个分区，可以在独立目录运行以下命令。

```sh
node scripts/author.js init my-glass theme-whalehaus
node scripts/author.js theme list 自检
node scripts/author.js theme locate my-glass diagnostics.checks
```

在新工程的 `README.md` 中查看常用命令。`edit` 指向 `ui/pages/diagnostics.js`，`shared` 指向状态展示和样式。切换主题只需要查 `themes.installed`，管理市场主题文件查 `plugins.themes`。没有工程时，用 `node scripts/author.js theme inspect diagnostics.checks` 直接查询 SDK。离开 Skill 后，在工程目录中仍可运行 `node .whale-dev/theme-dev.js locate . diagnostics.checks`。

精简模板中，改内容看 `ui/app.js`，改样式看 `ui/style.css`。完整示例里，每个页面按需声明 `sections`、`load` 和 `render`。仅需改一个页面时，先检查该文件和共用组件，不必复制导航、草稿或请求取消逻辑。参见[制作和预览启动反馈](theme-self-draw.md#展示启动进度)。

## 只定制弹窗

从 Skill 根目录创建工程，选择确认、输入、提示、删除或多选项窗口预览。改 `theme.json` 后刷新。目录里的 `.whale-dev/` 可独立运行。

```sh
node scripts/author.js init my-dialog theme-dialog
node scripts/author.js theme dialogs routes
node scripts/author.js theme dialogs button
node scripts/author.js theme serve my-dialog 4173
```

`theme-dialog` 只需要两个 JSON 文件。声明 `minAppVersion` 为 `4.10.0`，保留内置页面、背景与明暗开关。已有完整或局部主题可直接合并 `theme.json.dialog`。主题选择位一次只能启用一个完整、局部或配色主题，独立启动动画另选。交付时提供 `plugin.json` 和 `theme.json` 打成的 ZIP。本地也能导入独立样式的 `theme.json`。

- 先设通用 `button`、`title`、`body`，再用 `confirm`、`cancel`、`danger` 区分动作。单个按钮按原始名称或选项 ID 写入 `actions`，可改文字、图标及位置、尺寸、边框、悬停、按下和禁用状态。业务回调按原始动作执行。
- `dark` 覆盖暗色字段，`variants` 按窗口标识单独配置，`byTitle` 按窗口打开时的原标题细调。用 `node scripts/author.js theme dialogs` 查完整字段与范围，见[全局弹窗示例和优先级](theme-self-draw.md#全局弹窗)。
- 编辑器在激活后按需读取 `await whale.dialogs.catalog()`，利用字段表生成控件。拖动滑杆时用 `whale.dialogs.resolve({dark, style}, variant, title)` 在本地合成草稿，保存时再调 `configure`。请先检测方法是否存在。随包的[编辑器实例](../assets/theme-dev/templates/whalehaus/ui/dialog-studio.js)演示了二十组控件、按原标题和原按钮名局部修改、还原单个字段与整个窗口。
- 交互页按 `capabilities.get()` 返回的 `dialogStyle` 和 `dialogs` 能力使用 `whale.dialogs.get/configure`、`alert/confirm/prompt/choice`。自绘 HTML 可调用 `decorate` 保留自己的事件与布局。系统文件选择器、托盘原生菜单等由操作系统负责。
- 在 4.10 配套版中，用户启用主题后直接使用清单声明的能力。样式和页面操作无需额外主题授权。写入或执行命令时，从可见页面的点击或按键直接调用，每次输入对应一次请求。保留原版的风险提示、未保存内容处理、目标选择和取消路径。不要将 SDK 调用绑定到加载、轮询或定时器。
- 交付前检查默认、覆盖和恢复三种状态，分别测试明暗、窄窗、长文、多按钮、键盘取消、返回值及禁用按钮。检查风险提示仍可阅读，主题切换后不残留上一个主题的样式。

## 制作能直接编辑的完整主题

Skill 自带新版开发工具，无需克隆主仓库、安装 Flutter 或执行 npm install。在 Skill 根目录运行下面的命令，建议使用 Node.js 22 或更高版本。

```powershell
node scripts/author.js init ../my-desk theme-selfdraw
node scripts/author.js theme list 图库
node scripts/author.js theme inspect settings.api.chat
node scripts/author.js theme serve ../my-desk 4173
```

浏览器打开 http://127.0.0.1:4173 ，修改 `ui/` 后查看预览。离开 Skill 目录后，项目内可直接运行 `node .whale-dev/theme-dev.js serve . 4173` 或 `node .whale-dev/theme-dev.js list importLocal`。按 Ctrl+C 停止服务。再用 Skill 的 `test`、`market-check`、`pack` 和 `trial` 校验作品。预览使用模拟数据，客户端另测交互、状态、保存和恢复。

自绘页面先看[页面生命周期与命令](theme-self-draw.md)。用 `node scripts/author.js theme inspect <分区ID>` 核对权限、字段与操作。启动动画单独管理，读[启动页与媒体](theme-startup.md)。

使用 `theme-workspace` 时先看[功能区制作指南](theme-workspace.md)和[模板入口](../assets/theme-dev/templates/html-workspace-theme/ui/app.js)。在绑定 `whale.features.bind(document)` 的页面上可添加 `<button data-whale-run="stickers.packs#importLocal">导入表情包</button>`，也能调用 `whale.features.run('plugins.plugins','settings')` 选择插件并打开设置。运行期间由用户直接触发操作，密钥和人员选择留在宿主。直接读取或更新布尔和数字字段时另查 `fields` 列表的 `direct` 与授权。

开发工具脚本 `scripts/theme-dev.js` 也可单独使用。运行 `node scripts/theme-dev.js init ../my-desk workspace` 可选 `selfdraw`、`whalehaus`、`startup`、`dialog`、`workspace`、`full`、`light`、`minimal`、`partial`、`color`。其中 `light` 是简洁的 HTML 工作台，`color` 才是纯配色。项目内含 `.whale-dev/whale.d.ts`、预览脚本和命令目录。不要把 `.whale-dev` 提交为投稿源码或打进主题 ZIP。

面向 4.10.0 配套启动器开发。SDK 1.1 的自绘能力需在激活后检查 `pageModels`。新模板不适配 4.9 系列，不降低版本声明以绕过市场检查。

## 从项目到 ZIP

使用 Node.js 18+ 和 Python 3.10+。从独立工作目录运行，以下 PowerShell 示例以全局安装的 Skill 为例。其它位置只需改第一行。新项目的末级目录名是 ID，以小写字母开头，最多 48 个小写字母、数字或短横线。选一种模板，目标目录和输出 ZIP 都应是新路径。

```powershell
$cli = "$HOME/.agents/skills/whale-plugin-author/scripts/author.js"
node $cli init mist-desk theme-full
# 编辑源码、清单、README 和行为测试后逐条执行，失败先修正
node mist-desk/test.js
node $cli test mist-desk
node $cli market-check mist-desk
node $cli pack mist-desk --out mist-desk-1.0.0.zip
node $cli test mist-desk-1.0.0.zip
node $cli trial mist-desk-1.0.0.zip
```

- `plugin.json` 使用 `format: "whale-plugin/1"`、`kind: "theme"`、`runtime: "theme-runtime"`、`entry: "theme.json"`。不写 `level`、`provides`、`calls`、`settingsSchema`、`dataAccess` 或插件执行字段。主题不用 `--category`。
- `theme.json` 使用数字 `schema: 1`。两个 JSON 的 `id` 与目录名一致，同步修改名称、作者和版本。替换示例署名，保留真实作者，同 ID 更新须升版本。名称与主题作者各不超过 40 字符。`type` 是可选描述，实际加载方式由 `ui` 决定。
- 纯配色主题允许只声明有效的颜色令牌，省略 UI、背景、设置和权限。其余主题至少声明一个壁纸或页面资源。`background/` 和 `ui/` 只放已声明的文件，删除不用的模板资源。路径从包根开始，使用正斜线，避免绝对路径、`..`、符号链接和大小写差异。Flutter 要求包内路径仅含 ASCII 字母、数字、点、短横线、下划线和 `/`。请将用户原图复制到项目内再改成如 `background/sea.webp` 的文件名，不改原文件。文本用 UTF-8。
- 市场上限为 `plugin.json` 32 KiB、`theme.json` 64 KiB、一般资源每项 2 MiB、`background.image` 5 MiB、全部资源 62 项、ZIP 16 MiB。还需核对目标客户端的条目数量限制。ZIP 根直接放两个 JSON 和声明资源，不套项目目录。
- `theme.json` 的 `preview` 可选，填写时必须引用已声明的包内图片，例如 `background.image` 或完整布局的 `ui.assets` 中的 PNG。市场截图另放在资源目录之外并列入 `market.json.images`。README、市场资料、测试和源码工程不打入 ZIP，实际运行的 HTML、CSS、JS 必须入包。

## 轻量外观和壁纸

改 [薄荷主题](../assets/templates/theme/theme.json) 的 `colors`（`accent/background/surface/text/muted/border/field`，推荐 `#RRGGBB`）、`font`、`metrics`、`dialog` 和下方的 `ui.chrome`。正文与背景、卡片和弹窗底色的对比度都要 ≥ 4.5，强调色与背景 ≥ 3。补齐文字与底色，在深浅两套原生底色上检查继承效果。`font.family` 选 Microsoft YaHei UI、Microsoft YaHei、Segoe UI 或 SimSun，`font.scale` 和 `metrics.spacing` 为 0.85–1.15，圆角为 0–24 的整数。

换为用户图片时，保留有效的 `ui.chrome`，删除 `background/mint.html`，放入 `background/sea.webp` 并将 `background` 改成下面的对象。

```json
{"image":"background/sea.webp","fit":"cover","blur":0,"opacity":0.85}
```

图片支持 PNG、JPEG、WebP、GIF。`fit` 可取 `cover/contain/fill/stretch/none`，`blur` 为 0–40，`opacity` 为 0–1。`image` 和 `html` 二选一。HTML 壁纸可配 `background.script`，内联样式，不依赖点击或主题 SDK。完整布局在 HTML 内绘制自己的背景。

## 局部页面

从 [状态页](../assets/templates/theme-partial/ui/status.html) 和 [脚本](../assets/templates/theme-partial/ui/status.js) 开始。局部页通过 `ui.surfaces` 配置，省略 `ui.layout`。4.10 可由 `ui.assets` 声明多个页面共享的样式、字体和脚本。入口脚本由各项的 `script` 声明。同一文件不能同时作为入口和附加资源。

- `surfaces` 有 1–12 项，每项使用 `page` 或 `pages`，目标不能重复。支持 `status/persona/stickers/voice/moments/reminders/bridge/diagnostics/plugins/settings`。`themes` 只能导航打开。
- `mode: "replace"` 接管目标页主体，保留可用内容和原生入口。`overlay` 会叠在原生页面上，需检查点击和滚动。`pages: ["*"]` 会覆盖全部可替换页面，不能再列其他目标。仅换皮时直接去掉 `surfaces`，勿用空 HTML 覆盖。
- HTML 入口一般使用 `html`。声明 `webview2` 会将目标限制到 Windows 4.10。`startup` 只能独占一个无权限的替换页，不能附加壁纸或系统控件。非 HTML 入口还要核对目标端引擎和文档格式，宿主 widget 文档上限 512 KiB。

## 完整 HTML 与主题 SDK

[完整示例](../assets/templates/theme-full/ui/index.html) 的 `ui` 只接受以下字段。`layout/engine/entry/fallback` 必填。完整布局不混入 `surfaces`。声明 `features.embed` 后可使用宿主支持的 `chrome`。

```json
{"layout":"full","engine":"html","entry":"ui/index.html","script":"ui/app.js","fallback":"native","assets":["ui/style.css"]}
```

入口用 `.html`，主脚本用 `.js`。`assets` 最多声明 50 个额外资源，包括 CSS、JS、PNG、JPEG、GIF、WebP、SVG、WOFF、WOFF2 和 TTF。逐项列出并去重。

4.10 支持以 `.htm` 作为完整主题入口，还可添加 MJS、OTF、ICO 和 AVIF。附加的 HTML、HTM、JSON 与 TXT 文件须为 UTF-8，单个上限 256 KiB。用 `whale.assets.readText(path)` 与 `readJson(path)` 读取。MP4 和 WebM 只允许放在独立启动页内。这些扩展、非完整布局中的外部资源和 `webview2` 需要 `minAppVersion` 至少为 `4.10.0`。

HTML 按入口所在目录写 `href="style.css"`，清单按包根写 `ui/style.css`。主脚本由宿主在页面加载后执行一次，不再写 `<script src="app.js">`，也不要只监听可能已触发的 `DOMContentLoaded`。WebView 禁止联网，避免 CDN、远程字体、直接访问内核、动态求值和内嵌外站。

按 [工作台脚本](../assets/templates/theme-full/ui/app.js) 的顺序处理启动和恢复。

1. 使用宿主注入的 `window.whale`，等待 `await whale.ready()`。候选预加载只读初始化信息，如 `runtime.getStatus()`、`navigation.getCurrent()` 和 `capabilities.get()`。不要等待用户输入、业务查询或写操作。
2. 渲染首屏，注册必要事件，再 `await whale.theme.ready()`。初始化失败时显示恢复提示，不上报成功。完整布局候选超时或加载失败应保留旧主题。不要把模拟 SDK 装进 ZIP。
3. 激活后再查询所需能力并开放操作。`navigation.openNative('themes')` 打开原生主题页。`navigation.navigate(page)` 保持主题呈现，完整布局需订阅 `navigation.changed` 自行切换面板。组件重复装载时用 `events.on` 返回的函数取消前一次订阅。
4. `theme.json.permissions` 只声明实际用到的权限，基本权限查 `registry.themes.packageSchema.permissions`，功能区和字段权限查 [SDK 目录](../assets/theme-dev/catalog.json) 的 `permissions`。示例只读运行状态并导航。业务写入由用户触发，等原版操作完成后再更新状态。取消、过期或失败时保留草稿。语音、人设、朋友圈、提醒和桥接等见[宿主能力](host-capabilities.md)。
5. 可选 `theme.json.settings` 最多 50 项，`key` 唯一，匹配 `^[a-zA-Z][a-zA-Z0-9_]{0,47}$`，`label` 1–80 字符。`boolean` 只给布尔默认值，`number` 给有限的 `min ≤ default ≤ max`。例如 `{"key":"compact","type":"boolean","label":"紧凑视图","default":false}`。用 `storage` 权限和 `whale.storage.get/set` 读写主题偏好，首次读取提供默认值。`settings.read/write` 用于宿主外观设置。

| 主题权限 | JavaScript 接口与范围 |
| --- | --- |
| `features.embed` | 读取自绘目录和分区，或在 Windows 完整 HTML 主题内挂载编辑区、系统工具栏和定位设置字段。 |
| `features.invoke` | 请求可见功能区的操作，依赖 `features.embed` 和用户操作。 |
| `settings.fields.read`、`settings.fields.write` | 读取和申请更新公开字段，业务分区需附加对应的读写权限。 |
| `stickers.preview` | 配合 `stickers.read` 接收可见条目的小尺寸预览，每批至多 8 张。 |
| `stickers.read` | `whale.stickers.getStatus()` 返回分类计数，`whale.stickers.list({limit, category})` 返回逻辑标识、分类与标签；列表最多 100 项，不提供图片正文或本地路径。 |
| `stickers.write` | `whale.stickers.rescan()` 从用户点击或按键直接触发重新扫描。后台调用会被拒绝。 |
| `diagnostics.read` | `whale.diagnostics.summary()` 读取固定运行状态、桥接状态与脱敏计数，不读取日志正文、账号、凭据或本地路径。 |
| `plugins.read` | `whale.plugins.list({limit})` 最多返回 100 项，仅含 `id/name/version/kind/enabled`；不返回完整清单、插件配置或安装路径。 |

## 顶栏与原生样式

支持 HTML 顶栏的客户端会解析入口 `body` 内的静态模板，局部主题取声明顺序中第一个含模板的 HTML 页面。Flutter 绘制固定位置的系统控件。只读取直接子元素的 `data-slot`、支持的文字与行内样式，外部 CSS、事件和元素顺序不能接管窗口操作。

```html
<template id="whale-topbar" style="background:#0b2536;color:#edf9ff">
  <span data-slot="brand">潮汐工作台</span>
  <button data-slot="power" style="background:#94e3db;color:#0b2536;border-radius:12px">启动</button>
</template>
```

常用槽位有 `logo/brand/version/status/announcement/settings/restart/power/stop`。`power` 和 `stop` 共用位置。颜色用六位十六进制，圆角 0–18px。`brand/restart/power/stop` 可填最多 30 个 UTF-16 码元的纯文字。支持这一固定顶栏的宿主仍校验旧 `topBar.style/height/showStatus/showVersion/actions`，这些字段不再决定布局。

轻量或局部的 `ui.chrome` 可省略不需要的字段。下表是市场可接受的值，实际显示需按客户端版本检查。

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
| `controls.checkbox.style` | `box` 或 `switch` |
| `controls.checkbox.size` / `controls.checkbox.radius` / `controls.checkbox.gap` | number；分别为 12–28 / 0–12 / 2–20 |
| `controls.dropdown.height` / `controls.dropdown.radius` / `controls.dropdown.padding` | number；分别为 28–72 / 0–28 / 4–24 |
| `controls.slider.trackHeight` / `controls.slider.thumbRadius` | number；分别为 2–12 / 6–18 |
| `controls.chip.height` / `controls.chip.radius` | number；分别为 24–48 / 0–24 |
| `controls.switch.padding` | number，0–16 |
| `controls.switch.tapTarget` | `shrink` / `padded` |
| `controls.progress.thickness` / `controls.progress.radius` | number；分别为 1–12 / 0–12 |

## 维护者同步开发工具

维护市场 Skill 时，先审核启动器差异。在市场根目录依次对同一固定提交执行下面的命令。

~~~sh
node scripts/sync-plugin-protocol.js <启动器源码目录> <提交>
node scripts/sync-theme-sdk.js <启动器源码目录> <提交>
node scripts/check-host-contract.js <匹配该提交的启动器工作树>
node scripts/skills/whale-plugin-author/scripts/verify-sources.js .
node scripts/test.js
~~~

`contentHashes` 以 LF 换行核对文本，`binaryHashes` 逐字节核对图片、字体和视频。新增接口时核对目录、权限、模拟 SDK、类型声明、示例和测试。保留每个主题独立选择布局及动效的能力。普通作者可直接使用独立的 Skill。

## 窗口点击验收

在隔离配置中打开要交付的客户端和主题，记下版本、平台、窗口大小、缩放比例和初始页面。逐项记录点了什么、期望看到什么、实际看到什么。只把真实窗口中完成的路径写为已验收。

1. 先从原生「外观与主题」单击主题卡。等首屏可操作后，把鼠标从窗口外移到侧栏并立即单击「设置」。核对页面标题、选中项和设置字段。第一下无效、必须悬停或再次点击才生效都算失败。
2. 分别在展开、收起和窄窗口布局中切换分区。确认按钮可见、可用，没有被透明层、装饰、上一个页面或启动画面挡住。快速换页后，选中项应与最终页面一致。
3. 用可撤销的设置做一次保存和读回。打开主题弹窗，分开检查取消、确认和关闭后的第一次点击。检查一次单击只执行一次，操作被拒绝时保留输入并显示原因。
4. 从主题自己的外观入口恢复原生。以「玻璃构成」为例，依次单击「外观与主题 → 切换主题 → 恢复原生外观」。检查原生卡显示「正在使用」，重开仍是原生，再切回主题。另测原生恢复菜单，单独记录应急路径的结果。

自动化回归要定位当前可见控件，检查窗口和网页两层命中，再通过窗口的鼠标按下与松开触发。禁止强制点击、调用 `onclick()`、`element.click()`、`dispatchEvent()` 或直接调用 SDK 来代替这一步。不要自动重试点击来掩盖第一下丢失。无法启动目标客户端时，列出未验收的路径。

## 验收与投稿

- 先读自己准备执行的项目测试。HTML 模板的 `node test.js` 只检查初始化、状态订阅和就绪时序。`author.js test/trial` 只做结构检查，不执行主题。`market-check` 另用 Python 校验清单、布局下限、资源和展示资料。单独 `pack` 成功不能代替它。
- 经授权在客户端安装后，到「外观与主题」应用。检查窄窗口、滚动和键盘焦点、原生页退路、权限拒绝、重启重载、更新与恢复。壁纸不能遮挡交互。局部页逐一确认未覆盖页面仍能使用，完整页检查脚本失败能否恢复。仅有静态检查时写明未验证客户端渲染。
- 交付源码、版本与最低客户端、声明权限及原因、固定版本 ZIP 和 `pack` 输出的 SHA-256。用户明确要求投稿时，按[投稿指南](submission.md)运行 `node scripts/submit.js plugins/<id>`。它会自行打包并校验真实 ZIP、源码字节一致性和禁用 API。此前独立制作的 ZIP 保留在市场 `packages/` 之外。
