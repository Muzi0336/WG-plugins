# 接话窗口（followup-window）

> 暂未在插件市场提供：当前构建尚未迁移到市场接受的原生 Wasm 接口。完成重建和验证后再上架。

- 等级：**3 级 · 受限 Wasm**
- 入口：`plugin.wasm`
- provides：`chat.pre_reply@1`（gate / all）、`chat.reply@1`（enhance / all）
- calls：无
- 数据访问：无（不读历史、不改 system）
- 最低客户端：4.3.0

## 行为

- 普通回复后开启 3 次接话机会。插件唤醒产生的回复保留剩余次数，第 4 次追问交回宿主判断。
- 回复前：判断当前消息是否来自刚回的那个人；不是同一人、超时、纯捧场、在叫别人、额度用完都不接；命中追问线索时返回 `wake`，其余返回 `pass`。

## state、wake 与接话闭环

- `state`：需在原生接口迁移完成后重新验证跨轮状态保存行为。
- `wake`：宿主已实现真正的唤醒：gate 在宿主基础闸之后、`wake` 早退之前询问；返回 `wake` 可以让本来不会回复的消息开口（reason `plugin_wake`），`skip` 压制已触发的消息，`pass` 保持原判定；提供者异常按 `pass`（fail-open）。

## 与迁移前的差异

- 旧版的两个独立钩子对应新协议两个 provider；调用时机与输入裁剪由新宿主统一链决定，gate 只处理 `skip`/`wake`/`pass`。
- 无 calls、无数据访问；失败时宿主按 gate fail-open / enhance 退化处理，不影响正常回复。
