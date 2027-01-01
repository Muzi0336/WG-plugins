# 仓库开发与验证

本文面向维护市场仓库代码的工程师。投稿制作步骤见 [投稿指南](submission.md)，插件、主题和表情包开发规范见 [作者 Skill](../scripts/skills/whale-plugin-author/SKILL.md)。

## 代码地图

| 需要了解的内容 | 入口 |
| --- | --- |
| 从源码、安装包和表情包 ZIP 生成目录 | `scripts/build-index.js` |
| `whale-plugin/1` 清单、主题资源与插件目录规则 | `scripts/plugin-market.js` |
| 表情包 ZIP 与纯数据目录规则 | `scripts/sticker-packs.js` |
| 市场目录和安装包静态校验 | `validate.py` |
| 投稿前打包并在临时副本完整校验 | `scripts/submit.js` 或 `scripts/submit-sticker-pack.js` |
| 投稿可信静态门禁与隔离执行 | `.github/workflows/security.yml`、`security/gate.py`、`security/isolated.py` |

启动器读取 `index-v5.json` 作为唯一插件目录；文件名需要保持。内部的 `plugin-market.js` 按 `whale-plugin/1` 格式命名。

安全门禁分成静态检查和隔离执行。静态任务只处理候选数据，并使用可信 base 中的检查代码。隔离任务不持有 GitHub 凭据，也不检出候选仓库。调整门禁时需同时检查工作流、检查器及对应测试，不能把候选代码执行到可信任务中。

## 本地验证

在仓库根目录运行：

```bash
node scripts/test.js
```

此命令运行 `tests/`、`scripts/` 下的 Node.js 测试，以及根目录、`security/` 和 `tests/` 下的 Python 单元测试。Python 可执行文件默认使用 `python`，也可通过 `PYTHON` 环境变量指定。

有鲸鲸主仓库工作区时，可运行宿主集成测试：

```powershell
$env:WHALE_HOST_ROOT = 'C:\path\to\whale_gril'
node --test tests/gate-wasm-host-runtime.integration.test.js
```

测试默认查找同级的 `whale_gril` 工作区。没有宿主工作区时，这两项集成测试会显示为跳过。设置了 `WHALE_HOST_ROOT` 但运行时文件不存在时，测试仍会失败，以便发现路径配置错误。

## 核对主线接口

在市场根目录执行下列命令。第二条读取所指工作区的当前文件，适合用干净的主线检出复核。第三条验证接口和字段变化能被检出。

```powershell
$env:WHALE_CONTRACT_HOST = 'C:\path\to\whale_gril'
node scripts/check-host-contract.js
node --test tests/host-contract.test.js tests/author-interfaces.test.js tests/author-project.test.js tests/author-runtime.integration.test.js
node scripts/skills/whale-plugin-author/scripts/verify-sources.js .
```

`security-selftest` 在只读、无密钥的作业中比对版本与代次、插件注册表、清单与字段校验器、受限 Wasm 实现和主题 SDK。无关提交不会触发刷新。接口检查只读文件。作者工程回归会用 `WHALE_CONTRACT_HOST` 的运行时执行生成的 ZIP 和两个固定摘要的旧包，使用临时授权、合成输入和离线响应。没有指定该目录时，运行时用例会跳过。原有 Wasm 运行时回归仍使用独立的固定提交。可信投稿门禁和签署流程保持独立。

需要更新快照时，先审核宿主差异。用 `node scripts/sync-plugin-protocol.js <宿主目录> <固定提交>` 同步协议和市场校验器，用 `node scripts/sync-theme-sdk.js <宿主目录> <固定提交>` 同步主题工具及示例。复核 Skill 说明、来源摘要和目标版本后，重新执行以上检查与 `node scripts/test.js`。

两个仓库同时评审时，用同一个宿主提交同步协议和主题工具，给 `sync-theme-sdk.js` 追加 `--preview`。先把当前 Skill 与配套宿主逐文件核对，再对照鲸鲸主线。本轮主题差异限于启动按钮定位脚本、自绘说明和一处 Agent 设置提示。插件协议同步了图片、翻唱、WAV 的独立授权和已弃用的发送接口。`scripts/check-theme-pair.js` 固定三份主线主题文件和两端完整注册表的摘要。其余 SDK 文件与协议校验器仍须一致，混用两版文件会导致检查失败。

本地复核时将 `WHALE_MAIN_HOST` 指向鲸鲸 main，`WHALE_CONTRACT_HOST` 指向配套提交，再运行 `node scripts/check-theme-pair.js`。宿主合入后两份 SDK 必须一致。准备合入市场前，从已合入的宿主提交不带 `--preview` 重新同步。市场 main 始终严格核对鲸鲸 main。

投稿功能插件或主题时，使用 `node scripts/submit.js plugins/<id>`。投稿表情包时，使用 `node scripts/submit-sticker-pack.js <zip>`。这两个命令会在临时副本里重建目录并调用 Python 校验器，不会提交或推送。
