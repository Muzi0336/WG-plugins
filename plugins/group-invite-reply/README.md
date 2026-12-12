# 群聊邀请接话（group-invite-reply）

- 等级：**3 级 · 受限 Wasm**
- 入口：`plugin.wasm`（导入模块 `whale_plugin`）
- 扩展点：`chat.pre_reply@1`（`gate`，`scope: all`）
- 调用：无（`calls: []`）；不联网、不读写文件、不监听端口、不调用 `/api/*`
- 最低客户端：鲸鲸 4.3.0
- 版本：1.1.2

## 行为

保留 `origin/main` 的 `group-invite-reply` 1.0.0 逻辑：

1. `settings.enabled === false`、非微信群或私聊：`pass`。
2. 群会话 ID 不在 `settings.groups` 名单：`pass`。
3. 明确 `atMe`、引用回复机器人，或 `mentionedNames` 非空：`pass`。
4. 消息正文先去首尾空白，再去掉句末连续的 `。！？!?`，然后与 `settings.phrases` 整句匹配；命中返回 `wake`，否则 `pass`。

`groups` 和 `phrases` 都按原逻辑用英文逗号、中文逗号、CR/LF 分隔，并去掉每项首尾空白。`enabled`、`groups`、`phrases` 都没有 schema 默认值：未设置 `enabled` 时按启用处理，未设置名单或短句时不会命中。

匹配前会在 JSON 转义层面识别首尾空白，因此消息正文中的制表符、垂直制表符、换行、回车和换页符转义与旧 JavaScript `trim()` 的结果一致。

## 三级迁移

- 清单使用 `whale-plugin/1` 三级 `wasm-restricted`，只保留 `chat.pre_reply@1` gate。
- 未声明 `compat`，Wasm 输入是新信封 `{capability,input,settings,state}`，导入模块名固定为 `whale_plugin`。
- `src/reference.js` 是可审查的同逻辑参考实现；`src/wasm.js` 用 Node 手写 Wasm 字节，`build.js` 生成 `plugin.wasm`。
- 打包只包含 `plugin.json` 与 `plugin.wasm`，不包含 README、源码或测试。

## 校验与打包

```powershell
node build.js
node scripts/package.js plugins/group-invite-reply
```
