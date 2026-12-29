# 当前可信投稿门禁

适用于鲸鲸 4.3 `whale-plugin/1` 市场与 `whale-sticker-pack/1` 纯数据表情包。作者操作见 [投稿指南](../docs/submission.md)，表情包规则见 [表情包指南](../docs/sticker-packs.md)，检测摘要见 [README](README.md)。本页只记录正在使用的架构与边界。

## 信任与任务拆分

| 任务 | 信任来源与权限 | 产物 |
| --- | --- | --- |
| 静态 | PR 只 checkout base SHA；只读 contents 和 PR 文件列表权限；候选通过 API 作为数据下载 | 静态报告、校验后的 ZIP、可信隔离与签署工具副本 |
| 隔离 | 无 token/secret、不 checkout 候选；由可信报告与固定运行时调用候选 ZIP | 与包、清单、provider 和运行时摘要绑定的隔离报告 |
| 签署 | 仅 main push 或 main 手动复检；独立 OIDC 权限，不执行候选 | 只对报告列出的 ZIP 创建 artifact attestation |

不得从候选导入检查器、工作流、构建脚本或插件自带测试。候选索引不可信：可信 `build-index.js` 从源码清单、插件包和 `sticker-packs/` 派生 `index-v5.json` 与 `index-stickers.json`，再用可信校验器检查。投稿包含插件数据时必须派生出实际条目。纯数据表情包投稿必须派生出真实条目、保留全部已发布 ZIP 字节，并核对作者与版本；它不进入隔离执行或签名任务。

市场维护与插件数据分别提交；混合 PR 被范围检查拒绝。检查器和策略更新需要维护者审核，CI 不会批准自己的信任根。维护任务不签插件，不应把维护检查通过解释成某个插件已完成隔离。

## 固定运行时与镜像

<!-- runtime-pin-status:start -->
`plugin-runtime.json` 固定宿主提交 `a72a6a3087400cdf9a4f784f94543a26b85f65a1`、依赖文件哈希、适配器 SHA-256 及容器镜像摘要。当前 `harness.state` 为 `pending`。固定镜像全部重跑通过前不能标记 `verified`；旧验证记录见[2026-12-09-runtime-75e0b39.json](verification/2026-12-09-runtime-75e0b39.json)，只属于旧提交，不能复用。
<!-- runtime-pin-status:end -->

维护者在 Actions 手动运行 `runtime-verify`。验证 job 只消费可信输入且无仓库 token；记录 job 不执行插件，只在验证成功后更新 pin、证据与状态说明。自动路径触发只验证，不提交。

镜像由隔离任务按可信 pin 的 digest 预拉取；随后 `docker run --pull=never`，运行时不联网。容器采用非 root、只读根、只读包与宿主挂载、受限 tmpfs、CPU/内存/进程数限制及超时清理。pin 无效、镜像不可用或任务失败时 fail closed。0 级静态主题不依赖可执行运行时 pin。

隔离容器退出 137 时，清理前只读取 Docker 的 OOMKilled、退出码和内存上限。报告的 `error.container` 保留 pin 指定的上限、Docker 返回的上限字节数及终止状态。只有 Docker 确认 `oom_killed: true` 才标为 `isolation_oom`。读取失败时该值为 `null`，保留退出码并阻止通过。运行时复检报告沿用 `runtime_verification_failed`，具体原因见 `error.isolation_code`。无论执行结果如何都尝试强制清理容器，清理失败也会阻止通过。

## 验证内容

- 清单字段、等级、runtime/entry、provides/calls、settingsSchema、展示文件和大小白名单。
- ZIP 只能包含清单和等级入口，拒绝符号链接、重复条目、加密条目、重复 JSON 键及哈希差异。
- 已发布版本不可替换、版本不倒退；候选与基线分别从指定仓库和提交取数据。
- 表情包全部历史 ZIP 逐字节保留，同一 ID 保持作者并只允许发布更高三段版本；ZIP 白名单、store/deflate、重复路径、链接、大小、语义、向量与 SHA-256 均做静态校验。
- 可信协议先写入临时快照，再生成目录并验证。没有候选 Git 元数据时省略不可核实的更新时间，不允许伪造。
- PR 变更列表经 base 仓库 PR files API 分页取得，避免依赖跨 fork compare。
- 合成 grant 下调用每个声明 provider；`agent.tool@1` 遍历每个工具，以合法合成参数、显式合成同意和 Runtime 直调执行，验证输出 schema、取消、超时、授权撤销、状态与任务授权桥接。
- 隔离结果认证绑定包与清单哈希、provider 集合、运行时摘要及输出；重复 marker、尾随文本、超限或签名不符均拒绝。

输入为合成数据，宿主能力返回按 schema 模拟，不连接真实微信、模型或第三方服务。候选和适配器在容器内同 UID，认证输出用于绑定和防止调包，不能宣称候选无法窥探适配器或获得完整敌对进程隔离。4 级在用户机器上有完整系统权限；检测不是杀毒、现实实名或真实送达证明。

## 签署与复检

main push 使用变更前提交为基线，签署本次通过检测的包集合。静态任务打包可信工具副本；隔离报告下载到 `gate/isolated`；签署阶段重算 ZIP 哈希，并验证隔离结果中的包和清单绑定，只将明确列表内的 ZIP 交给 attestation action。

维护 main push 明确跳过包签署。已合并插件需要补签时，在 main 手动运行工作流，传原投稿提交 `audit_commit` 和原基线 `audit_base`。工具来自当前可信 main，目标提交仍只作数据，范围和完整检测重新执行；分支手动运行不签署。

报告 artifact 默认保留 90 天。签署说明来源和执行流程，不保证代码无害；客户端自动验签尚未接入。验证命令见本目录 README。

仅更新插件 README、图片或展示元数据、没有 ZIP 变更时，main 投稿模式重新检测全部派生包并生成明确包清单，不把空集合视作通过；每个选中包仍须完整静态与隔离检查后才能签署。
