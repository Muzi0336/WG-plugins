---
name: whale-plugin-author
description: 制作、测试、打包和投稿鲸鲸插件、主题包（壁纸、局部页、完整 HTML 工作台和 SDK 1.1 业务编辑区）及表情资源包。支持从图片和逐图标注离线生成语义向量、校验 whale-sticker-pack/1 ZIP。功能插件优先选择最低充分等级。
metadata:
  version: 1.9.1
---

# 鲸鲸插件作者

插件、主题和表情资源包的制作说明、模板和工具统一由本 Skill 提供。默认在独立项目中制作，不需要市场或宿主仓库。只有用户明确要求投稿时才进入市场投稿流程。先分析必要/可选功能、触发、输入输出、数据、外部服务和设置，不先选语言。

## 先区分主题、表情资源和功能插件

只改配色时选 `theme-color`。安装包只需要 `plugin.json` 和 `theme.json`，无需创建占位图片或 HTML。

用户要制作鲸鲸主题包、皮肤、壁纸、局部页面或 HTML 工作台时，直接读[主题包制作与验收](references/theme-packs.md)。壁纸与外观用 `theme`，局部页用 `theme-partial`，普通 HTML 工作台用 `theme-full`。需要重做全部页面并在主题内使用原生功能时，选 `theme-workspace`，读[功能区、命令与设置字段](references/theme-workspace.md)。主题都用 `kind: "theme"`，不分级。先说明目标客户端、保留的原生功能、所需主题权限与验收范围。核对目标市场与客户端是否支持相应布局和 SDK。

启动动画使用 `node scripts/author.js init <新目录> theme-startup`，只面向 Windows 4.10 配套版。支持 GIF、静音 MP4、WebM 和真实加载阶段。读[启动动画和首屏交接](references/theme-workspace.md#启动动画和首屏交接)，将启动页与主主题分别管理。不要加入固定播放时长或要求用户点击后才能进入。

涉及内置主题时，先看[内置与下载主题的分工](references/theme-workspace.md)。切换和恢复放在外观页，市场负责主题文件管理。

重做界面时，先分清自绘控件和原生功能区。动效由每个主题设计。需要原生表单同步运动时，读[自定义动效与原生表单](references/theme-workspace.md#自定义动效与原生表单)，检测 `features.prepare`、`profile` 支持情况。不要逐帧往返调用宿主，也不要强制套用内置主题的动效。

本 Skill 已包含启动器的主题开发工具。用 `node scripts/author.js init <新目录> theme-workspace` 创建独立项目，`node scripts/author.js theme list <关键词>` 查功能、命令和字段，`node scripts/author.js theme serve <目录> 4173` 本地预览。工程内的 `.whale-dev` 可独立使用。业务操作优先用 SDK 声明式绑定、`whale.features` 和字段接口，保留原有授权与确认。模拟预览和 Windows 客户端分开验收。

用户要分享图片、图意和向量，或投稿鲸鲸表情包时，直接读[表情资源包](references/sticker-packs.md)。用 `sticker-pack` 制作、`sticker-check` 校验。它是 `whale-sticker-pack/1` 纯数据 ZIP，不分级，不创建 `plugin.json`，不使用插件打包和投稿命令。默认本地处理，不上传原图。只在用户明确要求投稿时提交 `sticker-packs/<id>-<version>.zip`。

如果需求还包含聊天触发逻辑或主动发送行为，单独评估下列插件能力。资源包只为鲸鲸内置选图提供数据。

## 插件和主题的范围与等级

制作功能插件前，先用 `node scripts/author.js api` 查看当前宿主版本和各等级开放的接口。用 `node scripts/author.js api <接口名>` 查扩展点或宿主调用的声明、输入、输出及关联字段。对合成样例执行 `node scripts/author.js check-io <接口名> input.json [output.json]`，再验证实际授权和业务行为。规则与示例见[接口查询](references/host-capabilities.md)。

检查 **独立主题 → 1–3 → 4 → 源码调查**。选最低充分等级，不牺牲必要功能；Node 好写、缺编译器、模板方便或未来可能联网都不是升级理由。可选功能单独导致升级时说明取舍。

制作前输出简短约定：目标；建议等级及理由；必要能力；为什么更低等级不够；完整系统权限/源码调查是否需要；触发与输入输出；设置；宿主调用与数据申请；依赖；交付内容；不包含；验证方式。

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

1. 定范围和等级，主题按[主题包指南](references/theme-packs.md)选择模板；插件选择 `assets/templates/1` 至 `4`。2 级只读 Agent 工具用 `agent-tool`；需要联网的 4 级 Agent 工具用 `agent-tool-node`；额外 Node 示例为 host-tool、scheduled-task，不能作为低等级需求的默认模板。
2. 用 `scripts/author.js init <新目录> <theme|theme-partial|theme-full|theme-workspace|等级|agent-tool|agent-tool-node>` 初始化独立作者目录，修改清单、入口、设置和 README。功能插件按主要用途选择分类，用 `author.js categories` 查看取值，并用 `--category <id>` 写入 `market.json`。详见 [展示元数据](references/market.md#展示元数据)。
3. 用项目 build/test 验证真实行为，另跑 author 的 test、market-check、pack、trial。后四者均为静态，不安装、不授权、不执行插件；Wasm 编译检查不实例化。4 级遇到 `node_entry_memory` 预警时按[入口体积与内存](references/node-plugins.md#入口体积与内存)复核并说明风险。
4. 插件 ZIP 只有清单和插件等级入口；主题 ZIP 含清单、`theme.json` 与其声明的 UI/壁纸资源；源码、测试、README、`market.json` 与展示图片留在作者项目。需要展示图片时把文件放进插件目录并列入 `market.json.images`，README 引用本地图片时也必须先列入；作者提供合法爱发电主页时才写 `donation.afdian`，只接受 `https://afdian.com/a/<名称>`，不要填占位链接。`plugin.json.description` 的市场卡片只展示前 30 个 Unicode 文本元素，超过时显示前 29 字加省略号，核心用途必须放在前 30 字。
5. 需要聊天模型按需查插件自带数据时用 `agent-tool` / 2 级 `agent.tool@1`；需要联网查询时用 `agent-tool-node` / 4 级 `agent.tool@1`。不要把手动 `tool.run@1` 误当成 Agent 接口。
6. 交付等级或主题布局、声明用途、数据/系统权限、构建命令、ZIP SHA-256、测试证据和未验证项。queued/submitted/confirmed:false 不是微信送达。需要路由组合时优先核对 route/pass，不把多个 replace 当成可串联。

默认不安装启用插件、不真实发送、不投稿、不推送、不修改宿主。要求制作不等于授权这些行为。行为测试只运行已检查的本地作者代码，用合成数据和假 host.call；第三方插件测试先确认风险，不能把 Node vm 当沙箱。

## 插件和主题的 PR 投稿

只有用户明确要求投稿、推送或开 PR 时才操作远端。目标固定为 [Muzi0336/WG-plugins](https://github.com/Muzi0336/WG-plugins) 的 `main` 分支，投稿 PR 只包含 `plugins/<id>/` 的源码与展示资料，以及 `packages/<id>-<version>.zip`。不要提交 `index*.json`、`provenance`、作者签名、检查器、工作流或市场通用文档；这些维护改动必须另开维护 PR。

提交前运行 `node scripts/submit.js plugins/<id>`，检查 `git status` 和 `git diff --check`，确认只包含预期的插件目录与新版本 ZIP。同 ID 更新必须提高 `version`、保持 `author` 不变，并同步修改清单、入口、README 和测试；已发布的同版本包不能覆盖。PR 描述写清范围、最低客户端、构建与测试命令、实际结果和未验证项。功能插件列出等级、provides/calls 和 dataAccess，主题列出布局、覆盖页面和主题权限。CI 未通过时继续在同一 PR 修复，`skipped`、`action_required` 或只有静态检查都不能当作通过。详细清单和模板见 [投稿指南](references/submission.md)。

## 4 级仍不足时

先列公开契约缺口与调查问题；只读查看官方 `Banan1cee/whale_girl`，固定提交，按注册表→协议/相关测试→最小实现片段调查。使用远程查看或独立缓存，不将源码放入插件包。报告纯插件能做/不能做、所需最小宿主接口、安全兼容影响、替代方案与先后关系。

调查不授权修改。需要宿主/启动器扩展时先确认范围，未经明确授权停在草稿与缺口报告。不得用 Node 权限读取宿主私有数据、改配置/安装文件或绕过 host.call。公开契约足够时不读宿主实现。
