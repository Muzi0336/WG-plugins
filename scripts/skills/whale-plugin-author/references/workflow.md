# 独立制作与验证

新建常见插件优先使用[作者工程指南](project-guide.md)的 `create` 和 `verify`。下文保留自定义工程、低层模板和分步静态检查。

表情包只需[离线制包和预检](sticker-packs.md)，跳过下列插件初始化、编译、试跑流程。

以下 `<skill>` 为安装后的 skill 绝对目录；命令可在任意工作目录执行。Node ≥18，零 npm 运行时依赖。market-check 额外需要 Python ≥3.10（仅标准库；PYTHON 可指定解释器）。

```text
node <skill>/scripts/author.js doctor
node <skill>/scripts/author.js api
node <skill>/scripts/author.js api <接口名>
node <skill>/scripts/author.js check-io <接口名> <输入.json> [输出.json]
node <skill>/scripts/author.js init <新目录/my-plugin> <1..4>
node <skill>/scripts/author.js init <新目录/my-theme> <theme|theme-color|theme-partial|theme-full|theme-workspace>
node <skill>/scripts/author.js init <新目录/my-agent-tool> agent-tool
node <skill>/scripts/author.js init <新目录/my-agent-tool-node> agent-tool-node
node <项目>/build.js             # 仅 1–3 级
node <项目>/test.js              # 执行自己检查过的源码，非静态检查
node <skill>/scripts/author.js validate <项目或ZIP>
node <skill>/scripts/author.js test <项目或ZIP>
node <skill>/scripts/author.js market-check <项目>
node <skill>/scripts/author.js pack <项目> --out <新ZIP>
node <skill>/scripts/author.js trial <ZIP>
```

`agent-tool` 初始化 2 级受限 Wasm `agent.tool@1` 样例；`agent-tool-node` 初始化 4 级 Node 联网查询样例。两者都不是手动 `tool.run@1`；查看 `references/agent-tools.md` 后按真实数据需求改造。init 的目录末级名称须为合法插件 ID，不覆盖已有目录；中文/空格可出现在父目录。pack 不覆盖已有 ZIP。doctor 报告 C 工具链是否存在；缺失不会改变等级。

## Wasm 源码构建

1–3 级模板默认用 Node 的 build.js + wasm-builder.js 从可编辑指令源码生成标准 Wasm，不需要下载编译器，没有复制预编译入口。分别实现 UTF-8 字节数、原字节回显、最小 pass gate。它们是起点，不是通用业务实现或完整 JSON 解析器。

数字模板 1 至 3 默认只生成 JS 构建链。编辑 build.js 后运行 node build.js。要用 C，在创建时执行 `node <skill>/scripts/author.js init <新目录/my-plugin> 2 --source c`，按所需等级替换 2。编辑 plugin.c 后运行 node build-c.js。需要支持 wasm32 的 clang 和 wasm-ld，CLANG 可指定完整路径。缺失时报告环境问题，保持原等级。两种路线都要运行 node test.js 和最终入口的行为测试。旧项目若有两份源码，先确认采用哪一份，两个命令写入同名 plugin.wasm，不能交替覆盖。当前验证情况见 verification.json。

新增 JSON 处理必须正确处理转义、Unicode、字段缺失及长度边界，不用脆弱的字符串替换伪装完整解析器。3 级输入是 capability/input/settings/state 信封，输出字段查询对应 schema；gate 使用 action 而不是 decision。扩展 builder 时修改源码并补行为测试，不手改二进制。

## Node 与设置

4 级 exports.providers 与 provides 键逐字相同。host.call 按 calls/schema 声明；不能访问 /api/* 作为 SDK。host-tool、scheduled-task 示例可手动复制到新项目并改 ID，其测试使用假 host，无真实网络/调度。普通字符串工具优先 2 级，不因 Node 示例容易改就用 4 级。

设置 schema 不支持 default，在实现中用缺省值并写进 README；测试缺省、有效修改和非法输入。需要 system/history 才申请 model.prompt/chat.history，以快照和校验器实际约束为准。

## 检查证据与限制

validate/test/trial/pack 不运行插件。test 检查 Node 语法，Wasm 只编译验证；不证明 provider 导出真的存在或行为正确。必须单独运行项目测试。trial 返回 executed:false、installed:false 和授权预览。

market-check 复用固定市场校验器，检查本地清单、入口、主题 token/对比度及展示资料，不检查远端版本历史/包不可变性、不执行正式隔离检测、不等于审核通过。缺 Python 必须失败。

遇到字段不明先查 protocol.json → 相关 schema → 校验错误。未知能力报告不支持；只有 4 级公开契约不足才进入 SKILL.md 的源码调查流程。

README 写目标与等级理由、最低版本、provides/calls/dataAccess 用途、设置表与可复制 JSON、源码构建、真实测试结果、安装包摘要、权限、限制。`market.json` 声明主要用途、README、实际存在的展示图片和作者提供的可选爱发电主页。分类字段详见 [展示元数据](market.md#展示元数据)。分开报告静态验证、行为测试、客户端试装和市场审核的结果。

## 维护

source.json 记录 host 固定提交与市场来源；scripts/verify-sources.js 验证随包文件摘要；维护 CI 再传市场仓库目录检查 owning protocol/validator 漂移。维护者先 fetch 宿主 main 并核对待合并 PR，再在市场仓库运行 `node scripts/sync-plugin-protocol.js <宿主绝对目录> origin/main`；脚本从固定 Git 提交读取注册表、清单校验和 Wasm 模块，忽略宿主未提交文件，更新全部发布文件的 LF 摘要。表情包模块单独按 `source.json` 的 `stickerHost.commit` 同步，升级算法时先核对该提交与市场格式。人工对照当前宿主和市场更新文档及 verification.json 后重跑同步、完整性和回归测试。宿主已删除旧 CLI/协议文档，不重建它们；source.upstream 的历史文档与 CLI 条目各自保留原 commit。不要普通制作时自动更新协议。工具包版本独立于宿主版本，不改宿主 EXE 或版本号。

## 可执行等级预检

`node <skill>/scripts/author.js select <requirements.json>`。这是结构化辅助，不代替对自然语言需求的分析。

```json
{"kind":"text-tool","optional":{"systemNeeds":["network"]}}
```

kind 为 theme/integer-tool/text-tool/chat；providers/calls 是精确能力名数组；systemNeeds 只允许 network/files/process；unsupportedNeeds 记录已经核实的公开契约缺口。chat 必须写实际 providers。optional 中的能力需求单独计算，若导致升级必须让用户取舍。编译器状态不是输入。无可行等级返回 needsSourceInvestigation:true，不表示授权改宿主。mode/scope、数据访问仍由清单校验器检查。
