# 按用途制作鲸鲸插件

从 Skill 目录执行 `node scripts/author.js`。在自己的工作区也可以把脚本换成绝对路径。工具只需要 Node.js 18 以上，市场校验还需要 Python 3.10 以上。没有 npm 运行时依赖。先运行 `doctor` 检查环境，使用 `templates` 列出可用用途、等级和完整系统权限。

看到 `wasmReady: true` 就能编译下表中的规则，无需安装 C 编译器。`verifyReady` 表示能否运行包含市场校验的完整验收。如果它是 `false`，请检查 Python 版本和 `PYTHON` 环境变量。未指定解释器时，工具依次尝试 `python` 和 `python3`。只有自己选了 `--source c` 才需要另备支持 wasm32 的 clang 和 wasm-ld。

## 选一个起点

| 用途 | 模板名 | 等级 | 主要改动位置 |
| --- | --- | --- | --- |
| 统计文本 | `integer-tool` | 1 | `src/main.json` 里的 `unit` 选 `codepoints` 或 `bytes` |
| 去除两端空白、加前后缀 | `text-tool` | 2 | `trim` 控制 ASCII 空白，`prefix`、`suffix` 拼接文字 |
| 模型查询离线词条 | `agent-tool` | 2 | `answers` 按完整词条精确匹配，`fallback` 处理未收录的词 |
| 按关键词跳过或唤醒 | `reply-gate` | 3 | `keywords` 匹配当前消息正文，`onMatch` 选 `skip` 或 `wake` |
| 补充系统提示词 | `prompt-enhancer` | 3 | 修改 `prefix`、`suffix`。需要本轮提示词授权 |
| 加工回复草稿 | `reply-enhancer` | 3 | 同上，只修改草稿文字 |
| 发送前调整文字 | `before-send` | 3 | 同上，只修改待发送文字 |
| 手动读取宿主状态 | `host-tool` | 4 | `plugin.js` 使用 `status.read@1` |
| 定时任务 | `scheduled-task` | 4 | `plugin.js` 处理一次触发，在清单中设定间隔 |
| 手动请求外部服务 | `http-tool` | 4 | `plugin.js` 中固定服务地址与返回值，`allowQueries` 只控制手动示例 |
| 模型按需联网查询 | `agent-tool-node` | 4 | `plugin.js` 实现 `lookup`，更新清单参数和请求样例 |

这些用途对应独立的示例工程。规则模板只支持表中列出的操作。手动工具接收文本或输入的 JSON 序列化结果，调用信封里没有可读设置。聊天增强的前后缀可以分别由用户设置覆盖，超出接口长度限制时保留原文。高级算法、其他能力或多入口组合按[独立制作与验证](workflow.md)使用相同等级的底层模板。不要为获得 JS 编辑体验而改成完整系统权限。

## 做一个可配置的关键词插件

假设作者要求包含“稍后回复”或“免回复”的消息不触发回答，其他消息正常处理。在 Skill 目录执行以下命令，每个新项目只需创建一次。

```sh
node scripts/author.js create quiet-words reply-gate
node scripts/author.js locate quiet-words settings.keywords
```

编辑 `quiet-words/src/main.json`。

```json
{
  "keywords": ["稍后回复", "免回复"],
  "onMatch": "skip"
}
```

只查 `input.message.text` 的字面子串，区分大小写，不匹配发送人或历史记录。列表最多 24 项，每项 1 至 64 字。用户设置的关键词会替换内置列表，空列表关闭匹配。未命中时返回 `pass`。

在 `tests/cases.json` 的数组里添加以下合成用例。保留其他有效场景。改变功能时独立写出新的预期，工具不会把实际输出自动写成正确答案。

```json
{
  "name": "稍后回复应跳过",
  "input": {
    "message": {
      "platform": "wechat",
      "chatType": "private",
      "chatId": "example",
      "senderId": "sender",
      "text": "请稍后回复"
    },
    "localWechat": false
  },
  "expected": { "action": "skip" }
}
```

在 `plugin.json` 填好作者、名称、说明和适用版本。不要在规则工程随意添加未实现的控件或权限。允许调整现有控件的标题、说明。更新 `market.json` 和 `README.md`，写清功能、权限、设置、外部数据和使用限制。开发工具集中在 `.whale-dev/` 中，日常无需编辑。目录整体可复制，开发工具、源码、用例和市场图片都不会进入运行 ZIP。

进入自己刚刚生成的工程。

```sh
cd quiet-words
node dev.js inspect
node dev.js verify --out quiet-words-1.0.0.zip
```

`verify` 重新构建规则，做本地市场检查，在内存中打包、读回并运行包内的真实入口。只在全部用例成功后写出指定 ZIP。省略 `--out` 仍然验收同一份打包结果，返回 SHA-256，不写 ZIP。已有文件不会覆盖。插件入口摘要为 `entrySha256`，整个包的摘要为 `sha256`。提交更新前先增大版本号，保留原作者。

## 在已有项目里找文件和排错

下面的短命令用在可信工程中。例如 `node dev.js locate settings`。也可从 Skill 执行 `node scripts/author.js locate <项目> settings`。收到外来的工程时始终使用可信 Skill 的绝对路径，在审查前不要运行对方的 `dev.js`、构建脚本或测试。

| 命令 | 解决的问题 |
| --- | --- |
| `inspect` | 声明了哪些能力、实际可编辑的设置和所需授权。未构建的目录也可读清单 |
| `locate main`、`locate build` | 业务文件、构建路径和样例在哪 |
| `locate settings`、`locate settings.keywords` | 控件声明、字段路径和读取位置 |
| `locate chat.pre_reply@1`、`locate status.read@1` | 在本项目声明的接口、输入输出约束和查询命令 |
| `locate agentTools.lookup` | Agent 参数声明及入口 |
| `locate tests`、`locate market`、`locate guide` | 用例、市场资料和说明 |
| `diagnose` | 静态检查清单、当前入口、构建一致性、样例结构和市场资料。出错时看 `issues` 中的文件和建议 |
| `build` | 从规则重新生成 Wasm。Node 项目只检查入口语法 |
| `simulate` | 运行当前入口和合成样例，不重新编译，不写 ZIP |
| `verify` | 构建、检查、执行并核对同一份最终包，每个已声明入口至少有一条实际执行用例 |
| `pack --out <新文件.zip>` | 静态打包，不执行代码，也不重建过期入口 |

遇到 `src/main.json` 和 `plugin.wasm` 不一致时先确认业务源文件，再执行 `verify`。如果工具提示入口被独立修改，先另存并移出该文件。自定义工程保留自己的构建流程。旧模板两种源码并存时，先确认采用哪一种。用 `verify <目录> --trusted --source js` 或 `--source c` 在临时目录从对应模板源码重新构建并比对已有入口。只支持模板文件，C 构建需要 clang 和 wasm-ld。若原工程没有 `tests/cases.json`，用 `--cases <合成用例文件>` 提供独立断言。

## 执行边界与验收证据

- 4 级插件和自定义入口要先审查源码。只对信任的代码使用 `--trusted`。Node 有完整系统权限。子进程、超时和模拟 fetch 不能隔离恶意代码。离线夹具支持单文件 `exports.providers`、`host.call`、`fetch`、`settings` 和 `signal`，不加载额外模块。其他依赖需要项目自己的行为测试。
- `tests/cases.json` 是 1 至 100 个对象组成的数组。每项包含 `input`，并提供 `expected` 或 `expectedError`。多个入口时填写 `provider`。可选 `settings`、`state`、`calls`、`http`。用 `invalid_input`、`invalid_settings`、`invalid_agent_args` 检查被拒绝的样例。它们在报告中标为 `executed: false`，不能代替成功执行。
- 宿主调用按顺序填写 `calls` 项的 `name`、`input`、`output`。网络用 `http` 项的 `url`、`status` 和 `body`，可选 `method`、`requestBody` 和响应头 `headers`。字符串按原文返回，对象、数组等按 JSON 编码。可以读响应头、调用 `json()` 或从 `body.getReader()` 读取字节流。请求必须与预期的地址、顺序和次数一致。
- 模板的 `.invalid` 域名只供演示。上线前替换成被授权的固定服务地址，同步更新样例并核对隐私、重定向、超时、大小限制和失败处理。
- 联网 Agent 在 4.10 配套版中由宿主统一控制。获批的 `agent.tool@1` 在聊天工具和联网功能开启时自动可用，无单独查询开关。旧布尔字段仅为协议兼容保留，见 [Agent 查询工具](agent-tools.md)。真实授权、模型选择和网络服务要另测。
- 已有 ZIP 用 `node scripts/author.js diagnose <ZIP>` 静态检查。确认可信后可用 `node scripts/author.js simulate <ZIP> --trusted --cases <用例.json>` 执行最终入口。没有项目目录时无法核对源文件、市场图片和 README。
- 主题与表情包共用 `create`、`inspect`、`locate`、`diagnose`、`verify`。主题要在可见窗口点真实控件并检查结果。表情资源包用 `<id>-<版本>.zip` 命名，保留经确认的原图与含义。两者都不执行功能插件用例。
- 报告区分离线样例、真实宿主、窗口操作、正式安装和市场审核。模拟成功不代表消息已经送达。
