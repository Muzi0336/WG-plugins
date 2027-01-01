---
name: whale-plugin-author
description: 用于制作、修改、排错、验收、打包和投稿鲸鲸插件、主题或表情资源包。按用途选择最低充分等级，定位需修改的文件并用合成样例验证 ZIP。支持聊天拦截、提示词和回复处理、Agent 查询、定时任务、主题配色、全局弹窗、开屏动画、自绘页面、完整工作台和表情语义向量。
metadata:
  version: 1.14.0
---

# 鲸鲸插件作者

插件、主题和表情资源包的制作说明、模板和工具统一由本 Skill 提供。默认在独立项目中制作，不需要市场或宿主仓库。只有用户明确要求投稿时才进入市场投稿流程。先分析必要/可选功能、触发、输入输出、数据、外部服务和设置，不先选语言。

## 先找到要改的文件

从本 Skill 目录调用 `node scripts/author.js`，或使用该脚本的绝对路径。把作者项目放在独立目录，最后一层用小写英文插件 ID。确认调用的是这份 Skill，旧副本可能没有下列命令。

| 需求 | 第一步 | 下一步 |
| --- | --- | --- |
| 新建功能插件 | `node scripts/author.js templates` 选用途 | 按[作者工程指南](references/project-guide.md)使用 `create`，修改业务和样例，通过 `verify` 交付 |
| 修改已有插件 | `node scripts/author.js inspect <项目>` | 用 `locate <项目> settings`、`locate <项目> 接口名` 或 `locate <项目> main` 定位，不覆盖原工程 |
| 改一页主题 | `node scripts/author.js theme list 中文关键词` | 用 `locate <主题目录> diagnostics.checks` 等真实编号查页面、命令和字段 |
| 改工作台的启动按钮 | `node scripts/author.js theme list 启动鲸鲸` | 用 `locate <主题目录> status.overview`。首页按钮看 `homeButton`，运行概览看 `edit` 和 `shared`，调用与权限看 `start` |
| 制作表情资源包 | `node scripts/author.js create <项目> sticker-pack` | 补齐已授权原图与 `project.json`，运行 `verify` |
| 排查报错或收到陌生 ZIP | `node scripts/author.js diagnose <目录或ZIP>` | 按返回的文件和建议修正，保持静态检查，不运行陌生项目的脚本 |

例如要让包含“免回复”的消息跳过回复，可以先在作者自己的工作区创建 3 级受限插件。

```sh
node scripts/author.js create my-gate reply-gate
node scripts/author.js locate my-gate settings.keywords
```

编辑 `my-gate/src/main.json` 和 `my-gate/tests/cases.json`，补充清单、说明和市场资料。进入该项目，执行 `node dev.js verify --out my-gate-1.0.0.zip`。验证会重新生成 Wasm 并执行 ZIP 中的入口。4 级项目执行前审查代码和权限，受信任时才加 `--trusted`。浏览或排错陌生工程请从本 Skill 运行静态命令，不能直接运行对方的 `dev.js`。

## 主题、表情资源和功能插件

只改配色时选 `theme-color`。安装包只需要 `plugin.json` 和 `theme.json`，无需创建占位图片或 HTML。

制作鲸鲸主题、皮肤、壁纸、启动页或 HTML 工作台时，先读[主题包制作与验收](references/theme-packs.md)。主题使用 `kind: "theme"`，不分插件等级。明确目标客户端、要保留的业务功能、权限和验收范围。4.10 的主题按能力检测，避免从版本号推断可用接口。

- 只改弹窗时，运行 `node scripts/author.js init my-dialog theme-dialog`，读[弹窗模板](references/theme-packs.md#只定制弹窗)和[全局弹窗接口](references/theme-self-draw.md#全局弹窗)。已有主题直接合并 `theme.json.dialog`。用 `node scripts/author.js theme dialogs button` 查按钮样式和文案，`dialogs routes` 查窗口标识。验证确认、取消、明暗模式和小窗口。
- 4.10 配套版沿用原版操作。按需声明清单权限，启用后无需额外的主题授权。写入和命令从可见页面的用户操作直接发起。保留原有风险提示、校验和取消流程。
- 要重做全部页面并保留业务能力，先读[自绘指南](references/theme-self-draw.md)，选 `theme-selfdraw`。自选页面结构、视觉、控件和动效库。用 `pages.describe` 读取当前分区，按 `editor` 选择普通命令或受保护的编辑步骤，写入由用户触发。完整参考工程可选 `theme-whalehaus`。其玻璃材质、人物和动效只在示例中使用。
- 要复用原生表单，选 `theme-workspace`，读[功能区、命令与字段](references/theme-workspace.md)。可混合自绘与编辑器，切换时先处理草稿和释放旧句柄。
- 壁纸与外观用 `theme`，局部页用 `theme-partial`，普通 HTML 工作台用 `theme-full`。
启动动画使用 `node scripts/author.js init <新目录> theme-startup`，只面向 Windows 4.10 配套版。支持 GIF、静音 MP4、WebM 和真实加载阶段。读[启动动画和首屏交接](references/theme-startup.md#启动动画和首屏交接)，将启动页与主主题分别管理。不要加入固定播放时长或要求用户点击后才能进入。

涉及内置主题时，先看[内置与下载主题的分工](references/theme-startup.md#内置主题与下载主题)。切换和恢复放在外观页，市场负责主题文件管理。

验收交互时，在目标客户端从可见入口单击，核对画面、操作结果及重启后的选择。按[窗口点击验收](references/theme-packs.md#窗口点击验收)记录实测路径。直接调用回调、桥接方法、脚本点击或原生恢复菜单，都不能证明主题里的按钮能用。

界面切换用 `pages.prepare`、`render.createStage` 和 `theme.presented` 协调数据、布局与首屏。需要同步原生表单时，读[自定义动效与原生表单](references/theme-startup.md#自定义动效与原生表单)。性能采样可用 `performance.getMetrics`。避免每帧跨桥往返。按实际能力和减少动态效果偏好降级。

第一次改主题时，从一个具体页面开始。下面的命令在 Skill 根目录运行。

```sh
node scripts/author.js init my-desk theme-selfdraw
node scripts/author.js theme list 自检
node scripts/author.js theme locate my-desk diagnostics.checks
node scripts/author.js theme serve my-desk 4173
```

打开 `locate` 返回的 `edit` 文件。精简模板只需从 `ui/app.js` 的 `render` 和 `status` 开始，握手和切页已在 `ui/host.js` 处理。要参考内置主题，可用 `theme-whalehaus` 新建另一份工程。它按页面分文件，运行诊断在 `ui/pages/diagnostics.js`。共用文件看 `shared`，命令、权限和字段随结果一同列出。作者可以更换目录和渲染框架。

每项操作给一个清楚的入口，不要自动为每页添加重复菜单。区分尚未检测、正在处理、已连接和启动受阻。按[启动反馈示例](references/theme-self-draw.md#展示启动进度)处理可选字段，展示下一步能做什么。交付时分别说明哪些是浏览器预览、哪些已在真实客户端用鼠标操作。

缺少通用业务接口时记录目标分区、输入输出和授权边界。用户已授权修改宿主时，在启动器补齐能力、权限、类型、模拟数据和回归，按固定提交同步开发工具。只制作主题时说明缺口，保留可用入口。禁止读取私有文件、抓取原生控件、模拟点击、绕过校验或把示例专用动效强加给其他主题。

用户要分享图片、图意和向量，或投稿鲸鲸表情包时，直接读[表情资源包](references/sticker-packs.md)。用 `sticker-pack` 制作、`sticker-check` 校验。它是 `whale-sticker-pack/1` 纯数据 ZIP，不分级，不创建 `plugin.json`，不使用插件打包和投稿命令。默认本地处理，不上传原图。只在用户明确要求投稿时提交 `sticker-packs/<id>-<version>.zip`。

如果需求还包含聊天触发逻辑或主动发送行为，单独评估下列插件能力。资源包只为鲸鲸内置选图提供数据。

## 插件和主题的范围与等级

制作功能插件前，先用 `node scripts/author.js api` 查看当前宿主版本和各等级开放的接口。用 `node scripts/author.js api <接口名>` 查扩展点或宿主调用的声明、输入、输出及关联字段。对合成样例执行 `node scripts/author.js check-io <接口名> input.json [output.json]`，再验证实际授权和业务行为。规则与示例见[接口查询](references/host-capabilities.md)。

检查 **独立主题 → 1–3 → 4 → 源码调查**。选最低充分等级，不牺牲必要功能；Node 好写、缺编译器、模板方便或未来可能联网都不是升级理由。可选功能单独导致升级时说明取舍。

制作前简述触发条件、结果、最低充分等级、必要权限和验收办法。若需要联网、完整系统权限或宿主改动，先说明具体原因和数据去向。

- 1 级适合手动整数工具，2 级适合手动 UTF-8 文本工具或只读 Agent 工具。
- 3：协议允许的聊天观察、gate、提示词/草稿/发送前增强，或文本工具。无网络、文件、进程或 host.call。
- 4：确需公开的 Node 专属扩展点、宿主调用、网络/文件/进程，或需要联网的 Agent 查询工具。必须指出低等级的具体能力缺口；Node 不是沙箱。

## 按需读取

- [功能插件创作](references/authoring.md)及[4 级 Node](references/node-plugins.md)提供清单、处理器、设置和测试示例。迁移已有作品请看[适配检查](references/adaptation.md)。
- [协议参考](references/protocol.md)：ABI、清单、授权、生命周期；机器契约见 `protocol.json` 的 registry。插件机器契约与校验模块的来源见 source.json。
- [Agent 查询工具](references/agent-tools.md)：2 级受限 Wasm 与 4 级 Node 的 `agent.tool@1` 清单、授权边界和模板。
- [当前宿主能力与边界](references/host-capabilities.md)：route/pass、图片、记忆、人设、进程、转发及设置控件。
- [制作与测试](references/workflow.md)：独立命令、源码构建、字段查询、排错和交付。
- [市场与安装](references/market.md)：skill 安装、投稿、CI、审核、上架与更新。

先区分宿主 main 开发契约与正式客户端版本；快照里有能力不代表已发布的旧客户端可用，不降低 minAppVersion 来绕过。不要凭记忆写字段或固定能力数量。通过 `protocol.json` 查询 provider/call 对应的 schema；未登记就不支持。

## 插件和主题的制作步骤

1. 主题按[主题包指南](references/theme-packs.md)选模板。功能插件先从 `templates` 选择最接近需求且权限足够的用途，超出规则表达范围再用 `init` 自行实现同等级入口。保留已有工程架构。
2. 用 `create <新目录> <用途>` 初始化，按返回的 `edit`、`tests` 和 `guide` 修改。用 `categories` 查看市场分类，可通过 `--category <id>` 指定。详见[展示元数据](references/market.md#展示元数据)。
3. 用独立输入和预期验收插件。常规工程用 `verify`，主题另做可见窗口交互，表情包核对图意。普通 `test`、`market-check`、`pack`、`trial` 均为静态检查。4 级遇到 `node_entry_memory` 预警时按[入口体积与内存](references/node-plugins.md#入口体积与内存)复核并说明风险。
4. 插件 ZIP 只有清单和插件等级入口；主题 ZIP 含清单、`theme.json` 与其声明的 UI/壁纸资源；源码、测试、README、`market.json` 与展示图片留在作者项目。需要展示图片时把文件放进插件目录并列入 `market.json.images`，README 引用本地图片时也必须先列入；作者提供合法爱发电主页时才写 `donation.afdian`，只接受 `https://afdian.com/a/<名称>`，不要填占位链接。`plugin.json.description` 的市场卡片只展示前 30 个 Unicode 文本元素，超过时显示前 29 字加省略号，核心用途必须放在前 30 字。
5. 离线 Agent 选择 2 级 `agent-tool`，仍需批准插件 ID。联网 Agent 选 4 级 `agent-tool-node`。在 4.10 配套版中，批准 `agent.tool@1` 后，聊天工具和联网功能开启时自动可用。不要再加自动查询开关。手动工具 `tool.run@1` 只响应手动调用。
6. 交付等级或主题布局、声明用途、数据/系统权限、构建命令、ZIP SHA-256、测试证据和未验证项。queued/submitted/confirmed:false 不是微信送达。需要路由组合时优先核对 route/pass，不把多个 replace 当成可串联。

默认不安装启用插件、不真实发送、不投稿、不推送、不修改宿主。要求制作不等于授权这些行为。行为测试只运行已检查的本地作者代码，用合成数据和假 host.call；第三方插件测试先确认风险，不能把 Node vm 当沙箱。

## 插件和主题的 PR 投稿

只有用户明确要求投稿、推送或开 PR 时才操作远端。目标固定为 [Muzi0336/WG-plugins](https://github.com/Muzi0336/WG-plugins) 的 `main` 分支，投稿 PR 只包含 `plugins/<id>/` 的源码与展示资料，以及 `packages/<id>-<version>.zip`。不要提交 `index*.json`、`provenance`、作者签名、检查器、工作流或市场通用文档；这些维护改动必须另开维护 PR。

提交前运行 `node scripts/submit.js plugins/<id>`，检查 `git status` 和 `git diff --check`，确认只包含预期的插件目录与新版本 ZIP。同 ID 更新必须提高 `version`、保持 `author` 不变，并同步修改清单、入口、README 和测试；已发布的同版本包不能覆盖。PR 描述写清范围、最低客户端、构建与测试命令、实际结果和未验证项。功能插件列出等级、provides/calls 和 dataAccess，主题列出布局、覆盖页面和主题权限。CI 未通过时继续在同一 PR 修复，`skipped`、`action_required` 或只有静态检查都不能当作通过。详细清单和模板见 [投稿指南](references/submission.md)。

## 4 级仍不足时

先列公开契约缺口与调查问题；只读查看官方 `Banan1cee/whale_girl`，固定提交，按注册表→协议/相关测试→最小实现片段调查。使用远程查看或独立缓存，不将源码放入插件包。报告纯插件能做/不能做、所需最小宿主接口、安全兼容影响、替代方案与先后关系。

调查不授权修改。需要宿主/启动器扩展时先确认范围，未经明确授权停在草稿与缺口报告。不得用 Node 权限读取宿主私有数据、改配置/安装文件或绕过 host.call。公开契约足够时不读宿主实现。
