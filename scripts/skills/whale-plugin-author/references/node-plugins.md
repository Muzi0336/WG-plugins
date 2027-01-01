# 4 级 Node 插件创作与适配

面向鲸鲸 4.3 的 `whale-plugin/1`：清单使用 `level: 4`、`runtime: "node-full"`、`entry: "plugin.js"`、`minAppVersion: "4.3.0"`。用户启用前确认完整系统权限。`calls` 限制宿主 SDK 能力，不限制 Node 自身的系统访问；不要把它称为沙箱。

## 入口体积与内存

`author.js` 的 validate、test、market-check、pack、trial 会检查实际入口。源码达到 1 MiB，或疑似 Base64 的连续长片段（每段至少 4 KiB）累计达到 256 KiB，就在 JSON 的 `warnings` 中返回 `node_entry_memory`。市场自检 `submit.js` 对 ZIP 内的入口给出同样提示。这是静态估计，可能包含普通长字符串，也可能漏掉拆分存储的资源。预警不阻止投稿，协议大小上限仍然生效。

先核对 `entryBytes`（源码字节数）、`segments`（长片段数）和 `base64Bytes`（疑似编码文本字节数）。加载和编译会产生额外开销，无法从 ZIP 大小推算实际内存峰值。只用于展示的图片可放在 `market.json.images`，运行必需的图片应压缩并去重。保留原有功能，勿在插件 ZIP 中增加未声明文件。优化后重新打包、检查实际 ZIP，在隔离环境验证各处理器并记录结果。退出码 137 单独不足以证明内存耗尽，需结合容器的 `OOMKilled` 状态判断。

## 调用契约

插件用 UTF-8 CommonJS，按清单的 provides 导出处理器：

```js
'use strict';
exports.providers = {
  'tool.run@1': async (input, { host }) => {
    const status = await host.call('status.read@1', {});
    return { chars: [...String(input.text || '')].length, appVersion: status.version };
  },
};
```

对应清单需要声明 `tool.run@1: { "mode": "tool", "scope": "manual" }` 和 `calls: ["status.read@1"]`。完整示例见 [host-tool](../assets/templates/host-tool/)。每个 handler 的输入、输出和上下文以注册表及固定运行时为准，不能沿用其他协议的字段。

在 `protocol.json` 中先看 `registry.calls[能力]` 的 `inputSchema` / `outputSchema`，再查 `registry.schemas` 对应定义。`host.call` 的第二参数是该 schema 要求的对象。多字段、缺字段、未声明调用、被禁用能力或超时都可能失败，代码应处理错误并返回合法输出。

## Agent 查询工具

需要让聊天模型按需调用联网查询时，使用 4 级 `agent.tool@1`，不要把 `tool.run@1` 当成 Agent 接口。4 级 Node 可以按需声明 `calls` 和 `dataAccess`，保留兼容字段 `allowAgentQueries`，不要实现额外自动查询开关，不得声明 `compat`；每次宿主调用仍须逐项授权并在调用时复核。Agent provider 本身只收到模型填写并校验后的参数和自己的设置，`dataAccess` 只影响同一插件的聊天 provider。2 级 Wasm Agent 工具仍必须 `calls: []` 且不得声明 `dataAccess`。

- 模型：`model.complete@1`；提示词与聊天历史仍需各自的数据授权。
- 搜索：`search.query@1`；结果展示按当前 schema，不承诺额外渠道元数据。
- 发送：`message.send@1`；`queued` / `confirmed: false` 表示进入队列，不能写成已送达。
- 翻唱原音频：`message.sendCover@1` 传不透明 `coverId`，信任根由宿主显式配置；不能传任意本机路径替代。
- 通用原音频使用 `message.sendAudio@1`，Windows 4.10.0 开发版要求单独勾选。传 `{chatId, file}` 或 `{chatId, url}`，支持的 WAV 规格见[当前宿主能力](host-capabilities.md)。
- `message.submit@1` 已弃用，迁移到 `message.send@1` 后重新授权。
- 定时：声明 `task.tick@1`、`mode: "schedule"`、`scope: "all"` 和 1–86400 的 `intervalSeconds`；处理器应消费注册表规定的输入。

## 系统访问和授权

外部 CLI、文件和网络依赖要写清用途、安装方式及失败处理；不要自行监听端口、调用宿主 `/api/*` 或直接读取宿主配置来代替声明能力；需要转发服务时使用已声明的 relay.* 受管能力，边界见 [当前宿主能力](host-capabilities.md)。不要在包中放 API Key、聊天记录、Cookie 或用户目录。需要第三方代码时构建成单个入口；宿主不会替插件执行 npm 安装脚本。

设置、提示词、历史与写入能力分别声明并测试。不要在停用、撤权或取消后继续发送、重试或重放请求。启停回调不能代替故障恢复设计，进程异常退出时不保证收到正常 stop。

## 打包与验收

ZIP 根目录只有 `plugin.json` 与 `plugin.js`。清单最多 32768 字节、入口最多 8 MiB、包最多 16 MiB；以当前 `protocol.json` 限额为准。README、图片、测试和源代码目录不进包。

按[独立制作与验证](workflow.md)完成行为测试、静态校验和打包，记录实际试装范围。用户授权投稿后，按[投稿指南](submission.md)进行市场自检。市场 CI 只用合成输入和模拟能力检查兼容性，不会验证真实模型、外部 CLI 或微信送达。
