# 鲸鲸主题包制作与验收

先确定哪些原生页面需要保留、目标客户端和平台、用户提供的图片与可用授权。展示用途优先保留原生业务页。只在需要接管内容区时选择完整布局。主题独立分发，无数字等级，不需要 Wasm、Node 运行时或插件授权。

## 选择模板

| 用户需求 | init 参数 | 模板行为 | 版本 |
| --- | --- | --- | --- |
| 只修改配色 | [`theme-color`](../assets/theme-dev/templates/color-theme/theme.json) | 使用颜色令牌，无需背景文件、页面或脚本 | 4.5.0 |
| 配色、字体、导航、控件、静态或动态壁纸 | [`theme`](../assets/templates/theme/theme.json) | 渐变壁纸搭配 `ui.chrome`，全部原生页面可用 | 市场下限 4.5.0 |
| 只重做一个或几个页面 | [`theme-partial`](../assets/templates/theme-partial/theme.json) | 仅替换 `status`，显示实时状态并提供原生状态页入口 | 局部布局下限 4.5.0，示例使用 SDK，保守声明 4.9.0 |
| 自定义工作台、完整 HTML 内容区 | [`theme-full`](../assets/templates/theme-full/theme.json) | 一个 HTML 文档、独立 CSS 和脚本，可打开原生页面 | 完整布局下限 4.9.0 |
| 重排所有页面，在主题内编辑、管理插件和操作图库 | [`theme-workspace`](../assets/theme-dev/templates/html-workspace-theme/theme.json) | 自绘导航、功能区、操作菜单、字段搜索和系统工具栏 | Windows 4.10.0，SDK 1.1 |

下限来自 [protocol.json](../protocol.json) 的 `registry.themes.minAppVersion` 和 `registry.themes.packageSchema.fullLayout.minAppVersion`。布局下限不能证明某个 SDK 方法已在该客户端发布。投稿前核对目标市场 **base** 的注册表和校验器。功能区权限使用与启动器同步的 [SDK 目录](../assets/theme-dev/catalog.json)，其固定源码提交见 `source.json` 的 `themeSdk`。旧市场可能只接收基本外观及局部页面字段，缺少 `packageSchema.fullLayout` 时不要投稿完整主题。若不支持 `type`、`permissions` 等新增元数据，保留受支持的轻量功能，明确缺少的能力，避免虚报版本或删权限强行通过。

## 制作能直接编辑的完整主题

Skill 自带新版开发工具，无需克隆主仓库、安装 Flutter 或执行 npm install。在 Skill 根目录运行下面的命令，建议使用 Node.js 22 或更高版本。

```powershell
node scripts/author.js init ../my-desk theme-workspace
node scripts/author.js theme list 图库
node scripts/author.js theme list settings.api.chat
node scripts/author.js theme serve ../my-desk 4173
```

浏览器打开 http://127.0.0.1:4173 ，修改 `ui/` 后查看预览。离开 Skill 目录后，项目内可直接运行 `node .whale-dev/theme-dev.js serve . 4173` 或 `node .whale-dev/theme-dev.js list importLocal`。按 Ctrl+C 停止服务。再用 Skill 的 `test`、`market-check`、`pack` 和 `trial` 校验作品。预览使用模拟数据，客户端另测授权、状态、保存和恢复。

先看[功能区制作指南](theme-workspace.md)和[模板入口](../assets/theme-dev/templates/html-workspace-theme/ui/app.js)。在绑定 `whale.features.bind(document)` 的页面上可添加 `<button data-whale-run="stickers.packs#importLocal">导入表情包</button>`，也能调用 `whale.features.run('plugins.plugins','settings')` 选择插件并打开设置。运行期间由用户在宿主确认操作，密钥和人员选择留在宿主。直接读取或更新布尔和数字字段时另查 `fields` 列表的 `direct` 与授权。

开发工具脚本 `scripts/theme-dev.js` 也可单独使用。运行 `node scripts/theme-dev.js init ../my-desk workspace` 可选 `workspace`、`full`、`light`、`minimal`、`partial`、`color`。其中 `light` 是简洁的 HTML 工作台，`color` 才是纯配色。项目内含 `.whale-dev/whale.d.ts`、预览脚本和命令目录。不要把 `.whale-dev` 提交为投稿源码或打进主题 ZIP。

普通 4.9.3 使用 SDK 1.0。仅面向已将 SDK 1.1 移植到 4.9.3 的配套启动器时，可在独立工程中声明 `minAppVersion: "4.9.3"` 并本地验证、打包、安装。公开市场的功能区主题从 4.10.0 开始，`market-check` 会检查这一要求。客户端尚未提供 SDK 1.1 时不要声称该功能已正式发布。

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

从 [状态页](../assets/templates/theme-partial/ui/status.html) 和 [脚本](../assets/templates/theme-partial/ui/status.js) 开始。`ui` 只放 `surfaces` 和可选 `chrome`，不要填 `layout: "partial"` 或 `assets`。局部 HTML 把 CSS 写在入口内，脚本用每项的 `script` 声明，避免引用 WebView 无法加载的独立文件。

- `surfaces` 有 1–10 项，每项使用 `page` 或 `pages`，目标不能重复。支持 `status/persona/stickers/voice/moments/reminders/bridge/diagnostics/plugins/settings`。`themes` 只能导航打开。
- `mode: "replace"` 接管目标页主体，保留可用内容和原生入口。`overlay` 会叠在原生页面上，需检查点击和滚动。`pages: ["*"]` 会覆盖全部可替换页面，不能再列其他目标。仅换皮时直接去掉 `surfaces`，勿用空 HTML 覆盖。
- `engine` 可为 `html`、`widget` 或 `dart`。HTML 明写 `engine: "html"`。非 HTML 入口还要核对目标端引擎和文档格式，宿主 widget 文档上限 512 KiB。

## 完整 HTML 与主题 SDK

[完整示例](../assets/templates/theme-full/ui/index.html) 的 `ui` 只接受以下字段。`layout/engine/entry/fallback` 必填。不能混入 `chrome` 或 `surfaces`。

```json
{"layout":"full","engine":"html","entry":"ui/index.html","script":"ui/app.js","fallback":"native","assets":["ui/style.css"]}
```

入口用 `.html`，主脚本用 `.js`。`assets` 最多 50 个额外资源，可含 CSS、JS、PNG、JPEG、GIF、WebP、SVG、WOFF、WOFF2、TTF。逐项列出并去重。HTML 按入口所在目录写 `href="style.css"`，清单按包根写 `ui/style.css`。主脚本由宿主在页面加载后执行一次，不再写 `<script src="app.js">`，也不要只监听可能已触发的 `DOMContentLoaded`。WebView 禁止联网，避免 CDN、远程字体、直接访问内核、动态求值和内嵌外站。

按 [工作台脚本](../assets/templates/theme-full/ui/app.js) 的顺序处理启动和恢复。

1. 使用宿主注入的 `window.whale`，等待 `await whale.ready()`。候选预加载只读初始化信息，如 `runtime.getStatus()`、`navigation.getCurrent()` 和 `capabilities.get()`。不要等待用户输入、业务查询或写操作。
2. 渲染首屏，注册必要事件，再 `await whale.theme.ready()`。初始化失败时显示恢复提示，不上报成功。完整布局候选超时或加载失败应保留旧主题。不要把模拟 SDK 装进 ZIP。
3. 激活后再查询所需能力并开放操作。`navigation.openNative('themes')` 打开原生主题页。`navigation.navigate(page)` 保持主题呈现，完整布局需订阅 `navigation.changed` 自行切换面板。组件重复装载时用 `events.on` 返回的函数取消前一次订阅。
4. `theme.json.permissions` 只声明实际用到的权限，基本权限查 `registry.themes.packageSchema.permissions`，功能区和字段权限查 [SDK 目录](../assets/theme-dev/catalog.json) 的 `permissions`。示例只读运行状态并导航。业务写入由用户触发，等待原生确认和结果，拒绝、过期或失败时保留草稿。语音、人设、朋友圈、提醒和桥接等见[宿主能力](host-capabilities.md)。
5. 可选 `theme.json.settings` 最多 50 项，`key` 唯一，匹配 `^[a-zA-Z][a-zA-Z0-9_]{0,47}$`，`label` 1–80 字符。`boolean` 只给布尔默认值，`number` 给有限的 `min ≤ default ≤ max`。例如 `{"key":"compact","type":"boolean","label":"紧凑视图","default":false}`。用 `storage` 权限和 `whale.storage.get/set` 读写主题偏好，首次读取提供默认值。`settings.read/write` 用于宿主外观设置。

| 主题权限 | JavaScript 接口与范围 |
| --- | --- |
| `features.embed` | 在 Windows 完整 HTML 主题内挂载编辑区、系统工具栏、定位设置字段。 |
| `features.invoke` | 请求可见功能区的操作，依赖 `features.embed` 和用户确认。 |
| `settings.fields.read`、`settings.fields.write` | 读取和申请更新公开的数值与布尔字段，依赖 `features.embed`。 |
| `stickers.read` | `whale.stickers.getStatus()` 返回分类计数，`whale.stickers.list({limit, category})` 返回逻辑标识、分类与标签；列表最多 100 项，不提供图片正文或本地路径。 |
| `stickers.write` | `whale.stickers.rescan()` 请求宿主确认后重新扫描图库；声明权限不代表可以静默执行。 |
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
| `controls.checkbox.size` / `controls.checkbox.radius` / `controls.checkbox.gap` | number；分别为 12–28 / 0–12 / 2–20 |
| `controls.dropdown.height` / `controls.dropdown.radius` / `controls.dropdown.padding` | number；分别为 28–72 / 0–28 / 4–24 |
| `controls.slider.trackHeight` / `controls.slider.thumbRadius` | number；分别为 2–12 / 6–18 |
| `controls.chip.height` / `controls.chip.radius` | number；分别为 24–48 / 0–24 |
| `controls.switch.padding` | number，0–16 |
| `controls.switch.tapTarget` | `shrink` / `padded` |
| `controls.progress.thickness` / `controls.progress.radius` | number；分别为 1–12 / 0–12 |

## 维护者同步开发工具

仅在维护市场 Skill 时，从市场仓库根目录运行 `node scripts/sync-theme-sdk.js <启动器源码目录> <已确认的提交>`。它复用启动器作者工具、示例、类型、预览 SDK 和文档，同时复制本仓库的校验器并刷新 `source.json`。检查变更范围后运行 `node scripts/skills/whale-plugin-author/scripts/verify-sources.js .` 和 `node --test tests/theme-html.test.js`。普通作者使用安装后的 Skill 即可。

## 验收与投稿

- 先读自己准备执行的项目测试。HTML 模板的 `node test.js` 用模拟 SDK 验证状态更新、就绪和跳转，改页面时一并更新测试。`author.js test/trial` 只做结构检查，不执行主题。`market-check` 另用 Python 校验清单、布局下限、资源和展示资料。单独 `pack` 成功不能代替它。
- 经授权在客户端安装后，到「外观与主题」应用。检查窄窗口、滚动和键盘焦点、原生页退路、权限拒绝、重启重载、更新与恢复。壁纸不能遮挡交互，局部页逐一确认未覆盖页面仍能使用，完整页检查脚本失败能否恢复。仅有静态检查时写明未验证客户端渲染。
- 交付源码、版本与最低客户端、声明权限及原因、固定版本 ZIP 和 `pack` 输出的 SHA-256。用户明确要求投稿时，按[投稿指南](submission.md)运行 `node scripts/submit.js plugins/<id>`。它会自行打包并校验真实 ZIP、源码字节一致性和禁用 API。此前独立制作的 ZIP 保留在市场 `packages/` 之外。
