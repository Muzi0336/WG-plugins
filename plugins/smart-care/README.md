# 智能搭话（smart-care）

让鲸鲸主动找人聊天，被无视久了会生气；谁无视她，她生谁的气，不会波及其他会话。

- 版本：`2.2.3`
- 最低宿主：`4.3.0`
- 等级：`4`（`node-full` / `plugin.js`）
- provides：`task.tick@1`、`chat.pre_reply@1`、`chat.prompt@1`、`chat.search@1`
- calls：`care.decide@1`、`contacts.list@1`、`persona.read@1`、`model.complete@1`、`message.send@1`、`search.query@1`
- dataAccess：`model.prompt`

## 功能

- **点名搭话**：私聊发「去找 XX 聊聊」「找 XX 搭话」，插件生成一句话发给对方，回执发给你。
- **搜索增强**：聊天涉及兴趣话题时，自动检索最新资料补充到生成上下文。
- **定时主动搭话**：继承宿主 care 的目标、时段、频率与白名单，按兴趣话题主动找人聊；避开最近正在聊的会话。
- **被无视生气**：搭话长时间没人回，按时间三级发作——L1 有点不爽 → L2 真火大 → L3 心寒。按目标隔离，谁没回她她生谁的气。
- **兴趣词自动提取**：从完整人设（customPrompt / personality / background / interests）自动提取兴趣词，也可手动填 `interestWords` 补充。
- **发送去重**：与 care-plus 共用 `care-shared-ledger.json`，同一联系人或群 10 分钟内不重复发送；发送失败会回滚占用。

## 生气与消气

群成员在群内发言只影响该群的状态。对方回话会中断连续忽略计数，即使还没达到生气阈值。

| 等级 | 触发 | 表现 |
|---|---|---|
| L1 有点不爽 | 累计被无视达阈值，沉默超过触发延迟 | 语气带点刺 |
| L2 真火大 | 生气满一个升级间隔 | 明显不爽、带质问 |
| L3 心寒到懒得管 | 再满一个升级间隔 | 主动话只发一个字「嗯」/「哦」，被动回复也只回一个字 |

- **消气**：L1/L2 对方回话即消；L3 必须明确道歉（对不起/抱歉/sorry/我的错/别生气等）。
- **带一次刺再消**：消气那次回复仍带一次当前等级的语气，下次恢复正常。
- **无 pending 也能消气**：搭话早已超时被删时，对方回话或道歉仍然生效，不会永远冷着。
- 消气、生气状态都按目标（wxid / 群号）隔离；私聊要对方本人回话，群里任何人说话都算回话。
- 生气时 prompt 明确禁止颜文字/emoji/表情符号。

## 设置

```json
{
  "enabled": true,
  "minIntervalMinutes": 30,
  "maxPerHour": 4,
  "careInterestChance": 90,
  "autoCare": true,
  "angryEnabled": true,
  "ignoreThreshold": 2,
  "ignoreWindowMinutes": 20,
  "outboundGapMinutes": 10,
  "angryStartDelayMinutes": 30,
  "angryLevelUpMinutes": 60,
  "interestWords": ""
}
```

| 设置 | 默认 | 说明 |
|---|---|---|
| `enabled` | true | 总开关；关闭后点名、定时、搜索、生气全停 |
| `minIntervalMinutes` | 30 | 搜索增强最小间隔（分钟） |
| `maxPerHour` | 4 | 每小时搜索上限 |
| `careInterestChance` | 90 | 搭话带兴趣话题的概率(%) |
| `autoCare` | true | 用 `care.decide@1` 做定时主动搭话 |
| `angryEnabled` | true | 启用被无视生气 |
| `ignoreThreshold` | 2 | 连续几次没回算被无视 |
| `ignoreWindowMinutes` | 20 | 搭话后多久没回算被无视（分钟） |
| `outboundGapMinutes` | 10 | 搭话与生气之间的最小间隔（分钟） |
| `angryStartDelayMinutes` | 30 | 从第一次被无视算起，多久才发作（分钟） |
| `angryLevelUpMinutes` | 60 | 生气升级间隔（分钟） |
| `interestWords` | "" | 手动补充的兴趣词，逗号/空白分隔；会自动叠加人设里提取的 |

## 权限与边界

- 4 级 Node 插件启用时需要确认**完整系统权限**，不是沙箱。
- 授权勾选只约束宿主数据投影和 `host.call` 能到达的能力；插件自身的 Node 文件/网络能力不受授权限制。
- 本插件只读写自己的 `smart-care-state.json`、`care-shared-ledger.json` 和锁文件，不访问宿主私有数据、不改配置、不绕过 `host.call`。
- `message.send@1` 返回 `queued`/`submitted` 只代表进入宿主发送队列，**不代表微信已送达**。
- `persona.read@1` 在 4.3 里返回完整人设投影，用于兴趣词提取；不使用未声明的数据。

## 协议限制（当前做不到）

- **压住官方 care 的跨进程共享账本**：新协议没有共享账本能力，也没有"先判定、原子禁用再发送"的组合接口，因此无法保证与官方 proactive care 绝对不双发。
- **把插件主动发出的消息写入宿主「最近动态」**：没有对应宿主能力。
- 这两项需要宿主新增接口才能实现；详见官方文档对 `care.decide@1` 的能力边界说明。

## 验证

- skill 作者工具 `validate` / `test` / `trial` 静态检查通过。
- 隔离环境行为测试覆盖：按目标隔离、L1/L2 回话即消、L3 道歉才消、带一次刺再消、L3 单字、禁颜文字、无 pending 消气。
- 未在真实微信环境做端到端送达验证；`queued` 不等于送达。

## 来源

基于 `Banan1cee/whale-girl-plugins` 的 smart-care 2.1.1（作者 Jy-Levent）回补行为细节而来。
