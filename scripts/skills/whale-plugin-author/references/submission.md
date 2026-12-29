# 插件市场投稿指南

市场接收 `whale-plugin/1` 插件和主题，清单以 `protocol.json` 为准。功能插件从[作者指南](authoring.md)开始，主题从[主题包指南](theme-packs.md)开始；适配现有实现先看 [适配检查](adaptation.md)。

纯数据表情包按[独立投稿流程](sticker-packs.md)操作，只新增 `sticker-packs/<id>-<version>.zip`。下文的插件源码和入口规则仅适用于插件与主题。

## 准备源码和资料

```text
plugins/<id>/
  plugin.json
  theme.json / plugin.wasm / plugin.js   # 按作品类型只选一个入口
  background/、ui/                      # 仅主题使用，资源与声明逐项一致
  README.md                              # 用途、声明、设置 JSON、测试与限制
  market.json                            # 可选
  preview.png                            # 可选
  src/、tests/                           # 可选源码和行为测试
```

`id` 为小写字母开头，最多 48 个字符，只含小写字母、数字和短横线。清单使用小写 `id` / `version` / `author`，版本为三段或四段数字。更新同 ID 必须保持作者一致并提高 `version`。

主题展示元数据只允许 `readme`、`images`、`donation`，功能插件另可选 `category`。README 不超过 64 KiB，图片最多 8 张 PNG/JPG/GIF、单张不超过 2 MiB；本地图片引用须在 images 声明。爱发电链接格式为 `https://afdian.com/a/<名称>`。不要手填更新时间、下载地址或哈希。

## 本地自检：一次生成新版本包

在市场仓库根目录执行：

```bash
node scripts/submit.js plugins/<id>
```

该命令先打包为 `packages/<id>-<version>.zip`，再在临时副本生成目录并调用 `validate.py`，不会联网、提交或推送。Python 缺失时会提示跳过校验，此时不能把结果当成完整通过。已存在的同版本包会拒绝覆盖；不要先运行 package 再重复运行 submit。

单独打包可用 `node scripts/package.js plugins/<id>`；这只生成安装包，不完成市场自检。`node scripts/build-index.js --out <临时目录>` 只导出目录 JSON，不复制完整仓库。要手动验证新投稿，必须在包含源码、安装包和协议文件的完整临时副本中生成目录并运行校验；普通作者直接使用 submit。

`python validate.py` 校验的是当前工作区已经存在的目录，不能代替对未入目录的新包检查。`build-index.js --check` 仅检查已提交目录是否同步，新投稿目录尚未由 CI 生成时可能报告漂移，不是让作者提交目录补丁。

功能插件 ZIP 根目录只能是清单和等级入口，独立主题可包含声明的本地资源。可执行插件不需要另写 provenance 或作者签名文件；来源与包哈希由可信门禁报告绑定。人设包沿用独立格式，清单标识为 `Api: 1`、`Kind: "persona"`，`persona.json` 只含 `customPrompt` 正文。

## 提交 PR

目标固定为 `Muzi0336/WG-plugins:main`。先取得用户对推送和开 PR 的明确授权；制作、自检或本地提交都不等于允许推送。

### PR 边界

- 投稿 PR 只提交 `plugins/<id>/` 内的源码、README、`market.json`、展示图片和 `packages/<id>-<version>.zip`。
- 一个 PR 聚焦一个插件 ID；确需同时提交同一作者的关联插件时，在 PR 描述中逐个列出范围、版本和验证结果。
- 不提交任何 `index*.json`、`provenance`、作者签名、检查器、工作流、安全策略或市场通用文档。目录条目、下载地址、哈希和签名由 CI 生成。
- Skill、工作流、校验器、安全策略和市场文档修改走单独的维护 PR，不与插件投稿混在一起。
- 同 ID 更新必须提高 `version`、保持 `author` 不变，并同步更新清单、入口、README、设置说明和行为测试。已发布的同版本 ZIP 不能覆盖或删除；修复必须发新版本。
- 不提交本地路径、密钥、真实聊天记录、模型输出、测试缓存、`__pycache__`、临时报告或未列入 `market.json.images` 的市场截图。主题运行时使用的图片按 `theme.json` 声明。

### 分支与提交

```bash
git switch -c plugin/<id>-<version>
git add plugins/<id> packages/<id>-<version>.zip
git diff --cached --check
git commit -m "plugin(<id>): 新增 <插件名> <版本>"
git push -u origin <你的分支>
gh pr create --repo Muzi0336/WG-plugins --base main --head <你的分支>
```

更新已有插件用 `plugin(<id>): 更新 <插件名> <version>`。推送前再核对 `git status`、`git diff --cached --stat` 和 `git diff --cached --check`，确认暂存区没有目录文件或无关改动。没有账号时可交付源码及 ZIP，请愿意代交的协作者投稿。

### PR 描述模板

独立主题将下方等级和插件能力替换为布局、页面范围、SDK 权限及其用途，注明原生回退与实际渲染验证范围。

```markdown
## 插件
- ID：
- 版本：
- 等级与 runtime：
- 最低客户端：

## 范围
- 新增 / 更新：
- 主要行为：
- 设置字段与默认值：

## 能力与数据
- provides：
- calls：
- dataAccess：
- 外部网络 / 文件 / 进程：

## 自检
- `node scripts/submit.js plugins/<id>`：
- 行为测试：
- 客户端试装：
- 其他检查：

## 未验证
- ...
```

写实际结果，不写预期结果。缺正式客户端时明确写“未做客户端试装”，不能把静态校验、`trial`、构建成功或 CI 通过写成已经试装；真实模型、外部服务和微信送达也要单独标明验证范围。

### CI 与合并

推送后跟进 `validate-market`、`index`、`security-selftest`、`kernel-verify` 和 `market-security` 的实际状态。失败就在同一 PR 修复，不能通过改门禁、手改目录、覆盖同版本包或跳过检查来换取通过。`skipped`、`action_required`、仍在运行的检查和只有静态检查都不是成功结论。

CI 全绿仍不等于维护者已审核或已合并。main 合并后才生成最终目录、下载资产和正式 attestation；PR 里的候选结果不能当作已上架。

## CI 和上架

可信 `pull_request_target` 使用 base 的检查器，将候选文件作为数据读取。目录由可信生成器派生；静态检查通过后，1–4 级在固定镜像和固定宿主运行时中隔离测试。不可用或失败时门禁拒绝通过；独立主题只做静态检查，候选 HTML/JS 永不在可信门禁中执行。

CI 通过后仍须维护者审核合并。main 合并后自动生成目录和评论入口、同步下载资产，并对通过检查的包哈希签署。流程和校验的详细边界见 [检测说明](https://github.com/Muzi0336/WG-plugins/blob/main/security/README.md)。

已发布同版本包不可覆盖或删除。修复必须升版本；撤回不等于重写历史包。设置、状态迁移和客户端重新授权要在版本说明中写明。
