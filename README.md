# 鲸鲸插件市场

本仓库维护鲸鲸启动器的插件目录与安装包：人设包走 `index-personas.json`，`whale-plugin/1` 插件走 `index-v5.json`，纯数据表情包走 `index-stickers.json`。目录条目、下载地址和 SHA-256 由 CI 从 `plugins/`、`packages/` 与 `sticker-packs/` 生成，投稿只提交源码及固定版本 ZIP，或一份纯数据表情包 ZIP。

当前插件市场仓库：[Muzi0336/WG-plugins](https://github.com/Muzi0336/WG-plugins)。插件目录和安装包仅提供 `whale-plugin/1`；人设包与表情包仍作为独立纯数据类型提供。

## 制作入口

插件、主题和表情资源包的制作与适配统一使用 [whale-plugin-author](scripts/skills/whale-plugin-author/SKILL.md)。模板、开发说明和本地工具随 Skill 一起提供。请查看[安装方式](scripts/skills/whale-plugin-author/references/market.md)。

已有作品请看[投稿指南](docs/submission.md)或[表情包投稿规则](docs/sticker-packs.md)。

## 1. 仓库里有什么

| 文件                                                                 | 内容                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------- |
| `index-personas.json`                                              | 人设包（`plugin.json` + `persona.json`，纯数据，不执行代码）           |
| `index-v5.json`                                                    | `whale-plugin/1` 插件目录，包含独立主题与功能插件              |
| `index-stickers.json`                                              | `whale-sticker-pack/1` 纯数据表情包目录                             |
| `packages/<id>-<version>.zip`                                      | 安装包，按版本不可覆盖                                             |
| `sticker-packs/<id>-<version>.zip`                                 | 纯数据表情包，按版本不可覆盖                                          |
| `plugins/<id>/`                                                    | 作者源码与展示资料（`plugin.json`、入口、README、可选 `market.json` 与图片） |
| `protocol.json`                                                    | 宿主注册表副本，`_source` 记录来源仓库、提交与 sha256                     |
| `validate.py`                                                      | 目录与安装包的静态校验器，`index-v5.json` 也在校验范围内                    |
| `security/`                                                        | 分级检测、隔离运行与溯源工具                                          |

`index-v5.json` 由 `scripts/build-index.js` 从 `plugins/` 和 `packages/` 生成，`index-stickers.json` 从 `sticker-packs/` 生成，任何人都不手改目录文件。

## 2. 投稿范围

| 类型 | 投稿内容 |
| --- | --- |
| 功能插件、主题 | `plugins/<id>/` 下的源码和展示资料，以及 `packages/<id>-<version>.zip` |
| 表情资源包 | 仅 `sticker-packs/<id>-<version>.zip` |

请按[投稿指南](docs/submission.md)完成本地自检。合并后由 CI 生成目录和下载信息，投稿人无需提交目录补丁。

## 3. 市场规则

- 同一 ID 更新必须提高 `version`、保持作者一致；已发布的同版本 ZIP 不可覆盖，撤回只移除目录条目。
- 纯数据表情包同样按 ID 保持作者一致并提高三段版本。已发布 `sticker-packs/<id>-<version>.zip` 不可改写或删除；目录按 ID 选择最高版本，旧 ZIP 保留追溯。
- 展示元数据 `plugins/<id>/market.json` 接受 `readme`、`images`、`donation` 和功能插件的可选 `category`。`readme` 默认 `README.md`（≤64 KiB），`images` 最多 8 张（PNG/JPG/GIF，单张 ≤2 MiB），`donation` 只接受爱发电个人主页链接。
- 更新时间由生成器从 Git 提交时间推导，作者不能手写。
- 目录条目的 `manifest`、`package.sha256`、`display` 由 CI 生成；`manifestSha256` 绑定清单原始字节。

### 市场分类

启动器按功能插件、启动器主题、人设包和表情包浏览。功能插件还有主要用途标签，卡片上的 1–4 级标识继续说明运行权限。

| 功能分类 | `category` | 常见用途 |
| --- | --- | --- |
| 聊天与群聊 | `chat` | 接话、回复规则、群聊管理 |
| 模型与检索 | `models` | 模型接入、路由、搜索与 Agent 查询 |
| 记忆与记录 | `memory` | 上下文、跨会话记忆、笔记 |
| 语音与娱乐 | `media` | 语音语气、点歌、翻唱 |
| 自动化 | `automation` | 定时任务、主动搭话、自动投递 |
| 实用工具 | `utilities` | 文本处理、日报整理等手动工具 |

投稿功能插件时，可在 `plugins/<id>/market.json` 填写一个主要用途，例如 `{"category":"memory"}`。生成器按作者填写的分类、[已有插件分类表](scripts/market-categories.json)、清单能力的顺序确定 `index-v5.json` 的 `display.category`。启动器用该字段显示标签和筛选。未发布到目录的本地安装插件会根据清单能力分类。

## 4. 安装安全

安装前请核对来源、版本和申请的权限。获得完整系统权限的插件能以当前用户身份运行。市场检测有明确的[覆盖范围和限制](security/README.md)，请只启用可信作品。

## 5. 当前插件目录

插件市场只展示并提供 `whale-plugin/1` 安装包。人设包和表情包按各自纯数据格式提供。

历史功能验收资料：[插件迁移验收记录](docs/plugin-parity.md)。

<a id="人设包"></a>

### 人设包（纯数据，当前仍在使用）

人设包仅包含人设文本和清单，不运行代码。启动器通过 `index-personas.json` 获取目录，也支持从本地安装。

## 6. 市场维护

- [仓库开发与验证](docs/development.md)
- [投稿范围与审核流程](docs/submission.md)
- [表情包验收与目录规则](docs/sticker-packs.md)
- [检测、隔离与溯源](security/README.md)
- [仓库协作规范](AGENTS.md)

发现问题请提交 Issue，注明插件 ID、版本与复现步骤；不要公开密钥或聊天记录。

## 7. 第三方插件免责声明

社区插件由各自作者开发和维护。市场收录、源码公开、哈希校验、扫描或审核不构成官方安全担保，不能保证无病毒、无恶意行为、无漏洞或始终兼容。分享或导入的 ZIP 需自行确认来源可信。

插件可能造成隐私泄露、数据损坏、程序崩溃、异常发言、账号风险或第三方服务费用。安装、更新和启用前请核对来源、版本及权限，备份重要数据并在可控环境测试。发现异常立即停用或卸载，并向作者和市场维护者反馈插件 ID、版本及问题；不要公开密钥或聊天记录。卸载不能撤销已发送的消息、已披露的数据或已产生的费用。

在适用法律允许的范围内，第三方插件按现状提供，鲸鲸项目及插件市场维护者不就其作额外保证，亦不承担超出法定或另行明确约定范围的责任。插件作者应对自己发布的内容和行为承担相应责任。本说明不排除依法不得免除的责任，也不剥夺用户法定权利，不能替代安全控制和必要审核。

[完整免责声明](https://github.com/Muzi0336/whale_girl/blob/main/docs/插件免责声明.md)也可在含此说明的新版客户端「插件市场 → 免责声明」离线阅读。

## 插件评论

每个插件 ID 沿用同一个 GitHub 讨论帖。上架后市场 CI 自动补齐评论入口，无需投稿人创建 Issue 或填写编号。
