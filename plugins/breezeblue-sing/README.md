# Breezeblue 翻唱

适用于 WhaleGirl 4.3.0 及以上版本。支持聊天点歌、查询和取消订单、重唱已完成作品，以及在空闲时向指定会话自动发送翻唱。市场版通过微信发送语音，默认副歌 54 秒。遇到已完成的长音频时，生成约 54 秒的语音预览，保留原文件。

## 安装

1. 首次配置时，按 [Breezeblue 翻唱安装器](https://github.com/RacOrange/breezeblue-sing-installer/releases/latest) 的说明安装翻唱运行时，包括 Seed-VC、音频处理工具和本地点歌 CLI。已有可用运行时可跳过此步。
2. 在鲸鲸插件市场安装或更新 **Breezeblue 翻唱**（`breezeblue-sing`），确认本机授权。安装器 v1.0.18 自带旧版插件，先完成运行时安装，再从市场安装本版。更新已有市场版本时，只需要更新插件。
3. 在插件设置里填写本机的 `coverCli` 和 `dataDir`。把宿主配置中的 `cover.dataRoot` 也设为同一个翻唱数据目录，由宿主核验和解析音频文件。
4. 同时运行的同类插件只保留一个。如果已装 `breeze-sing`，请停用它再启用本插件。如果仍装有独立的旧版 `breeze-proactive`，请先卸载它，避免两套闲时任务同时运行。

更新同 ID 时，先复核本机路径、已有闲时状态和权限，再按客户端提示重新授权，保留已有订单与曲库。市场版沿用现有闲时状态和去重记录；请保留这些状态文件，避免重复投递。

## 点歌

- 群聊里在鲸鲸本来会回复的场景输入 **点歌 歌名 - 歌手**。可省略歌手。使用 **点歌单** 查看队列，使用 **取消点歌 歌名** 撤单。
- 输入 **唱 歌名** 播放当前会话已有的翻唱。私聊默认只响应唱歌指令，关闭 `onlyGroup` 后也可在私聊点歌。
- 渲染使用 Seed-VC。已有的 RVC 订单不进入这个版本的自动渲染队列。

## 闲时翻唱

闲时翻唱默认关闭。打开后，任务先核对微信桥接、UIA、绑定账号和目标，再根据最近活动、静默时段、冷却和当天额度决定是否选曲。私聊只接受宿主已绑定且在插件中明确勾选的主人账号。群聊必须同时在插件名单与宿主白名单内。与目标同名的联系人会阻止自动发送。

首次使用建议先开启 `proactiveDryRun`。此模式会评估目标和选曲条件，跳过渲染和外发。指定一个受控会话，确认已有可播放订单且最近有过聊天记录后，再关闭演练做一次送达测试。队列显示 `queued` 代表宿主已接单。微信中实际收到语音后才算送达。发送结果不确定时，插件保留额度和去重记录，防止自动重发同一首。

## 设置示例

下面的 Windows 路径和收件人 ID 均为示例。换成本机运行时路径和已绑定的收件人 ID，切勿将真实账号、Cookie 或配置提交到市场。

```json
{
  "coverCli": "C:\\WhaleCover\\tools\\cover.mjs",
  "dataDir": "C:\\WhaleCover\\data",
  "engine": "seedvc",
  "maxSeconds": 54,
  "onlyGroup": true,
  "autoRender": true,
  "proactiveEnabled": true,
  "proactiveDryRun": true,
  "proactivePrivateEnabled": true,
  "proactiveRecipientIds": ["example-owner-id"],
  "proactiveGroupIds": [],
  "proactiveIdleMinutes": 120,
  "proactiveDailyMax": 2,
  "proactiveCooldownMinutes": 360,
  "proactiveQuietStart": "22:30",
  "proactiveQuietEnd": "09:00",
  "proactiveFollowup": false
}
```

| 设置 | 用途 |
|---|---|
| `coverCli`、`dataDir` | 本地 CLI 文件和包含订单、作品的数据目录。建议显式填写绝对路径。 |
| `python`、`ffmpeg` | Python 可执行文件、FFmpeg 所在目录。留空使用运行时的默认路径或自动探测。 |
| `engine`、`maxSeconds` | 引擎和副歌时长，默认 `seedvc`、54 秒。 |
| `onlyGroup`、`autoRender` | 默认均开启。控制群聊点歌限制及定时渲染。关闭定时渲染也会停止闲时翻唱。 |
| `proactiveEnabled`、`proactiveDryRun` | 闲时开关、仅演练。自动发送需要显式开启闲时开关。 |
| `proactivePrivateEnabled`、`proactiveRecipientIds`、`proactiveGroupIds` | 私聊开关、主人账号列表和群 ID 列表。两份名单默认均为空。 |
| `proactiveIdleMinutes`、`proactiveDailyMax`、`proactiveCooldownMinutes` | 最少空闲时间、每日最多尝试次数、两次尝试间隔。每日设 0 可暂停。 |
| `proactiveQuietStart`、`proactiveQuietEnd` | 按宿主时区使用 24 小时制。默认 22:30 至次日 09:00。 |
| `proactiveFollowup` | 确认送达后追加一条文字，需显式开启。 |
| `proactiveLibrary`、`synthLibraryDir` | 可选本地成品曲库。提供绝对目录，并将授权范围限制到需要的目录。 |
| `proactiveLiked`、`neteaseCookies` | 可选从网易云收藏选曲。需要自行配置本机 Cookie 文件，默认关闭。 |

需要把 FFmpeg、运行时或宿主目录迁到新位置时，请重新确认实际路径。自动任务依赖微信桥接、UIA 与账号核验；账号在线时，微信前台窗口也仍需能被宿主准确选中。

## 权限和验证

本插件是 4 级 Node 插件。它需要访问本机翻唱目录，启动 Python、FFmpeg 和渲染工具，使用宿主发送能力并检查回执。点歌渲染需要外部音源，网易云收藏为可选功能。插件没有额外声明 `dataAccess`。闲时判断通过宿主记忆接口取目标会话最近一条记录，只使用时间字段。

- 扩展点为 `chat.pre_reply@1`（处理点歌命令）、`task.tick@1`（定时任务）和 `tool.run@1`（手动管理工具）。
- 发送能力为 `message.send@1`、`message.sendCover@1`、`message.status@1`。时间、身份、白名单和冲突检查使用 `persona.read@1`、`memory.recent@1`、`care.context@1`、`wechat.status@1`、`contacts.list@1`、`plugins.status@1`。
- 源码为 `plugin.js`，无需编译。使用 `node test.js <原版4.3.0源码目录> <FFmpeg所在目录>` 运行离线行为测试。该测试使用合成订单、模拟发送和真实 FFmpeg，覆盖权限名单、演练、手动重唱、自动选曲、语音预览与投递去重。客户端安装和真实微信送达需另行验证。
- 安装包含 `plugin.json` 与 `plugin.js`。市场生成目录时会记录版本包的 SHA-256。
