# 当前宿主能力与作者边界

以随包 protocol.json 的 registry 为准；source.json 固定来源提交、宿主版本和复制日期。快照来自宿主 main 开发契约，不证明旧正式客户端已经具备这些能力。不得因本地校验通过而降低 minAppVersion 或声称已上架。

## 查真实字段，不猜名称

在 Skill 目录中先列出可用接口，再按名称查询。列表按扩展点和宿主调用分组，数字表示允许声明它的插件等级。

```bash
node scripts/author.js api
node scripts/author.js api chat.generate@1
node scripts/author.js api contacts.list@1
node scripts/author.js check-io contacts.list@1 input.json output.json
```

单项结果的 `spec` 包含模式、范围或副作用等声明，`schemas` 包含输入、输出、可选的 `passSchema` 和引用的定义。核对 `required`、`additionalProperties`、长度、数值范围和枚举。清单字段由 `registry.manifest.allowed` 限定。接口清单只列出等级允许且已开放的能力。宿主内部的 `stickers.retry@1` 不能声明，`message.submit@1` 已弃用。旧清单仍可读取，请改用 `message.send@1` 并重新获得授权。

用本地 UTF-8 JSON 文件提供合成样例。省略输出文件时只检查输入。比如 `contacts.list@1` 的输入可用 `{"q":"示例","limit":10}`，输出可用 `{"ok":true,"account":"","updatedAt":0,"total":0,"items":[]}`。`q` 最多 40 个 Unicode 码点。精确会话 ID 应按实际接口的 ID 字段处理，不要截断后模糊匹配。工具按主线校验器检查结构和严格的 `pass` 返回值，不运行插件或宿主处理器。真实调用还需要权限、正确的状态和业务条件。

当前快照的普通调用和已声明的额外数据默认勾选。发图、发送翻唱音频需要单独勾选。三级插件只按实际选中的聊天扩展点确认聊天访问。四级插件还需完整系统权限确认。保存、重启、取消和重新授权都要测试。

## 多插件生成与搜索

- chat.generate@1：replace 或 route；chat.search@1：replace、enhance 或 route。
- priority 只允许 route，整数 -1000 到 1000；默认 0，高者先执行，相同则按插件 ID。一个 route 命中返回合法结果后停止继续路由。
- 未命中只返回 `{ "action": "pass" }`，不能夹带 text/state 等字段。所有 route 都 pass 才交给唯一 replace 或内置实现；replace 本身在该能力允许时也可严格 pass 回内置。
- 空文本、异常、超时和非法输出不是 pass，不要自动重试掩盖费用和副作用；若某 schema 允许空文本，它仍是已处理结果，不触发后续路由。多个 replace 仍冲突；用户可以在插件设置撤销不需要的 provider，只保留工具等其他能力，不必修改别人的插件。

## 图片、语音与发送回执

- message.send@1 提交文本或文本合成语音；message.sendCover@1 使用宿主信任根下的不透明 coverId，不接受任意本机音频路径。
- `message.sendImage@1` 支持本机图片文件或公网 HTTPS 直链。远程图片限 PNG、JPEG、GIF、WebP，最多 1 MiB，宽高各不超过 500 像素。
- `message.sendAudio@1` 对应 Windows 4.10.0 开发版的原音频投递。要求语音发送已开启，录音设备可用，且符合会话策略、提醒开关和额度。WAV 限 16 位 PCM、单声道或双声道、8–48 kHz、1–55 秒、最大 12 MiB。Linux 桥接不投递此类任务。
- 发图、翻唱、通用原音频分别申请，默认不授予。发图与通用音频从 `{chatId, file, name?}`、`{chatId, url, name?}` 选一种。开发版允许绝对路径或插件数据目录内的相对路径。公网 HTTPS 仅接受标准端口，允许签名查询参数，不跟随重定向。不要将私有文件或本机接口用作素材，不记录签名链接。
- `message.status@1` 仅返回本插件同一授权代次的任务。过期未发返回 `canceled`，`unconfirmed` 时避免自动重发。遇到 `host_capability_not_declared` 时同时核对清单声明与实际授权。`stickers_disabled` 表示表情包开关未开启，`image_file_unavailable` 表示本机文件不可读，`image_cache_invalid` 表示受管副本不可用。
- 上述能力独立声明、逐项授权。queued / submitted / confirmed:false 是排队或提交，不等于微信送达。需要查询时再声明 message.status@1；区分 done、failed、canceled、unconfirmed、unknown，不盲目重发。
- 3 级可在 chat.before_send@1 的合法输出的 voice 对象中选择本轮 delivery:text/voice（例如 `{text:"你好",voice:{delivery:"voice"}}`）；不能读取全局语音 Key 或上传自己的录音。4 级读取可公开语音设置用 voice.settings@1。
- chat.dispatched@1 的 sent 仅表示宿主提交结果，不是微信已读或送达回执。

## 数据和写入

- 4 级可按授权使用 memory.recent@1 / memory.recall@1 / memory.write@1，以及 persona.read@1 / persona.write@1、settings.read@1 / settings.write@1。具体可写范围、输入和结果按 schema 与宿主校验；不是任意配置文件读写接口。
- dataAccess 的 chat.history / model.prompt 是聊天 provider 输入投影授权，与 host.call 的逐项 call 授权不同；不能用其中一种替代另一种。
- 4 级 agent.tool@1 可组合其他 provider 并声明 calls；dataAccess 仍需配套合法聊天 provider。Agent 调用本身不注入聊天、历史和提示词。2 级 Agent 仍不能声明 calls/dataAccess。
- care.context@1 提供已开放的主动搭话上下文；contacts、moments、reminders 等按实际 schema 与账号闸调用，不直接读宿主数据库。设置变更不轮换 epoch 或扩大批准列表，但 grant 字节摘要变化会拒收旧运行快照结果。

## 受管进程与转发

process.start@1 / process.status@1 / process.cancel@1 管理宿主登记的任务；relay.start@1 / relay.status@1 / relay.stop@1 管理受控转发服务。声明并获得逐项授权，处理幂等键、超时、取消与撤权；不要借 Node 的文件/网络/进程权限绕过宿主私有接口或直接绑定宿主端口。

开发版的 `process.start@1` 接受绝对路径，或以插件数据目录为基准的 `./bin/tool` 等路径。`cwd` 的相对路径也从该目录解析。`logFile` 只写到此目录下，可自动创建日志子目录。不要依赖 shell 或搜索 PATH。中继可连接本机 IPv4 和 IPv6 回环地址的宿主 API。

外部 CLI/服务需说明依赖和失败处理。受管接口不是“任意命令或任意上游都会被接受”的承诺；执行条件、路径、目标和结果范围以实际客户端校验为准。未知任务/不确认结果不自动重试。

## 设置控件

只用 registry.settingsSchema：基础 object/string/integer/number/boolean 及 array，最大深度 8，不支持 default。

- 字符串 format：text、multiline、secret、color、file、directory、time、ranges、notice；format 不能套在数字、布尔或数组上。
- 数字 minimum/maximum 可显示滑块；step 是正数刻度提示，不要求值是它的整数倍。
- array 必须声明 items，可用 minItems/maxItems；items 只允许标量或一层标量字段的 object 表格，不支持嵌套容器及单元格 format。
- 安装初始设置是空对象；代码提供安全缺省值，README 给可复制的设置示例，测试保存不同值确实改变行为。不要用 required 卡住初始空设置。
- 控件、权限、预览、手动运行和结果都留在「插件市场 → 已安装 → 设置」，不自行加启动器入口。secret 只是遮挡显示，不表示加密存储；日志不输出 Key、聊天或记忆正文。


## HTML 主题完整业务编辑

Windows 工作区主题从主线 4.10.0 开始使用 SDK 1.1。先声明 `features.embed`，按需添加 `features.invoke`、`settings.fields.read` 和 `settings.fields.write`。用 `node scripts/author.js theme list` 查看功能区、命令和字段。详见[功能区开发](theme-workspace.md)。

以下是开发快照中的权限分组，实际支持情况需核对目标客户端。完整布局最低宿主为 4.9.0。候选预加载期间不开放这些业务，先等待主题激活。完整权限名以 `registry.themes.packageSchema.permissions` 为准，例如下方 `voice.read/write` 代表 `voice.read` 和 `voice.write` 两项，按需分别声明。布局、资源与初始化顺序见[主题包指南](theme-packs.md)。

- `voice.read/write`：语音有限状态和白名单设置，不返回密钥或本地路径；驱动安装和真实播放仍有独立原生操作边界。
- `moments.read/write`：朋友圈有限设置读取及修改；`moments.content.read` 单独授权内容读取，不因读取设置而开放帖子正文。实际发表、评论和点赞不得被设置写入替代。
- `persona.content.read/write`：固定人设正文字段的读取与编辑，与预设名称的 `persona.read` 分开。写入需预期来源标识和宿主人设串行队列，来源变化时返回冲突。
- `persona.presets.read/write`：读取名称及来源、把当前人设另存、重命名和删除；不接受任意导入导出路径。另存会改变当前来源，成功后宿主淘汰旧草稿。
- `bridge.read/control`：固定桥接状态与经确认重启，不返回账号、窗口标题、路径或错误正文。
- `reminders.settings.read/write`：只允许 enabled、maxPerDay、quietAfterMinutes 三个规则字段，不开放任意配置。

所有写操作先由原生宿主确认，再验证活动主题、权限和期限。权限不足、主题失效、排队到期或业务失败不能包装成成功。源码权限快照不代表三端 WebView 或真实业务已经验收。
