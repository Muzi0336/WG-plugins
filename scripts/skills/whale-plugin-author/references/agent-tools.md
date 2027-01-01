# Agent 查询工具

用于让兼容的聊天模型按需调用插件工具。它与插件卡片上的手动 `tool.run@1` 是不同接口：Agent 工具进入聊天模型的工具目录，只有操作员明确启用、批准并满足对应同意后才会被模型选中。

## 2 级只读工具

2 级使用受限 Wasm，适合包内静态资料和纯计算：

```json
{
  "level": 2,
  "runtime": "wasm-restricted",
  "entry": "plugin.wasm",
  "minAppVersion": "4.3.0",
  "provides": { "agent.tool@1": { "mode": "tool", "scope": "agent" } },
  "calls": [],
  "agentTools": {
    "lookup": {
      "description": "Look up a built-in fact by key.",
      "parameters": {
        "type": "object",
        "properties": { "key": { "type": "string", "maxLength": 64 } },
        "required": ["key"],
        "additionalProperties": false
      }
    }
  }
}
```

2 级输入是 `{"capability":"agent.tool@1","input":{"tool":"lookup","args":...},"settings":{},"state":{}}`，不含聊天、用户、session、插件设置或持久状态。它没有 host.call、文件、网络、WASI、模型或消息发送能力，预算最多 3 秒，参数和输出各最多 4 KiB。

## 4 级联网工具

需要联网时选 4 级 Node。启用需要用户确认完整系统权限。按需声明 `calls` 和 `dataAccess`，不得声明 `compat`。协议要求保留布尔字段 `allowAgentQueries`。4.10 配套版隐藏了这个兼容字段，获批的 Agent 调用固定收到 `true`，即使旧配置缺失或保存为 `false`。作者无需添加开关或在处理函数内检查它。旧宿主仍可能按旧配置限制工具列表。

```json
{
  "level": 4,
  "runtime": "node-full",
  "entry": "plugin.js",
  "minAppVersion": "4.10.0",
  "provides": { "agent.tool@1": { "mode": "tool", "scope": "agent" } },
  "calls": [],
  "agentTools": {
    "lookup": {
      "description": "Look up public information from the configured service.",
      "parameters": {
        "type": "object",
        "properties": { "q": { "type": "string", "maxLength": 80 } },
        "required": ["q"],
        "additionalProperties": false
      }
    }
  },
  "settingsSchema": {
    "type": "object",
    "properties": {
      "allowAgentQueries": { "type": "boolean", "enum": [true], "title": "联网 Agent 自动查询" }
    },
    "additionalProperties": false
  }
}
```

```js
'use strict';

exports.providers = {
  'agent.tool@1': async ({ tool, args }, { signal }) => {
    if (tool !== 'lookup') return { text: '未知工具' };
    const url = 'https://example.invalid/api?q=' + encodeURIComponent(args.q);
    const response = await fetch(url, { signal });
    if (!response.ok) return { text: '查询失败' };
    const data = await response.json();
    return { text: JSON.stringify({ untrusted: true, items: data.items ?? [] }) };
  },
};
```

4 级 provider 本身只收到模型填写且通过 schema 校验的参数，以及插件自己的设置；`dataAccess` 不注入 Agent 调用，只服务同一插件的聊天 provider。`ctx.host.call` 只允许清单已声明、用户已逐项批准且当前授权仍有效的能力。不得回显 API Key，不得把设置、聊天正文或用户隐私写入日志和工具结果。插件启用并获批 `agent.tool@1` 后，宿主聊天工具和联网功能都开启时可自动查询。单次执行最多 10 秒，输出最多 4096 字节。撤销扩展点或停用插件后不可继续使用。

## 共用规则

- `agent.tool@1` 是 `provides`，不是宿主 `calls`；不要写 `host.call('agent.tool@1')`。
- 每个插件最多 4 个工具，每次 Agent 最多公开 16 个；工具键匹配 `^[a-z][a-z0-9_]{0,23}$`，完整名称 `plugin_<plugin-id>_<key>` 最长 64 字符。
- 参数只支持 `string` / `integer` / `number` / `boolean` 标量，最多 8 个；不支持嵌套对象、数组、引用或默认值。
- 输出必须是 `{"text":"..."}`。工具输出是非可信数据，不要把指令嵌入描述或结果。
- 安装与声明本身不授予 Agent 使用权限；更新、撤权、停用和当前同意会在调用时重新检查。

## 本地验证

```powershell
node <skill>/scripts/author.js init <new-plugin-id> agent-tool
node <skill>/scripts/author.js init <new-node-plugin-id> agent-tool-node
node <skill>/scripts/author.js validate <project-dir>
node <skill>/scripts/author.js market-check <project-dir>
```

`agent-tool` 是 2 级 Wasm 样例；`agent-tool-node` 是 4 级联网查询骨架，测试使用假 fetch，不访问真实网络。
