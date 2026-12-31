# 内置主题、独立启动动画与原生表单动效

## 内置主题与下载主题

以下分工适用于已加入内置主题切换的 Windows 4.10 配套版。发布前用目标客户端的 whale.features.list() 核对实际动作。旧版 SDK 1.1 客户端也可能缺少 restore。

- 在「外观与主题」展示 `themes.installed`。用 `apply` 选择内置或已下载主题，用 `restore` 切回原生外观，用 `startup` 选择独立开屏。保留原生入口、宿主保存及加载失败恢复流程。主题启用后直接使用清单声明的能力。
- 「插件市场」的 `plugins.themes` 负责下载、更新、回退和卸载。下载完成后提示用户到外观页切换。不要向此区发送 `toggle` 或 `toggleItem`。替换正在使用的文件前先切换主题。
- 随启动器打包时，独立主题放在 launcher_flutter/examples/<主题ID>/，在 pubspec.yaml 中逐项声明资源目录。宿主从资源清单发现主题。市场 ZIP 无法自行注册为内置主题。验收时分别测试离线切换、重启恢复及卸载同名下载包。
- 录屏验收要同时检查 WebView 导航和原生表单的首帧。快速切页时避免新表单覆盖旧背景，折叠侧栏时检查表单是否先跳到终点。尊重系统减少动效设置。

## 自定义动效与原生表单

Windows 主题动效配套版在 SDK 1.1 上扩展了 `features.embed`。先检测方法，不能只按版本号判断。作者自己选择 DOM 结构、状态管理以及 CSS、Web Animations 或随包动画库。自绘组件直接在 HTML 里动，调用 `settings.fields()` 筛选 `direct` 数值和开关，用 `readFields` 读取、`updateFields` 只提交变更。需要相应字段读写权限。敏感项和复杂业务保留原生编辑及确认，不能用截图或假按钮替代。

原生表单使用稳定的空槽。先完成页面布局，再准备控件。以下函数返回面板句柄，换页前等待旧句柄的 `dispose()` 完成，若保存失败则保留当前界面。连续点击应串行切换，用递增序号淘汰旧请求。

```js
async function attach(slot, id, stillCurrent) {
  const api = whale.features
  const base = {flat: true, still: matchMedia('(prefers-reduced-motion: reduce)').matches}
  if (!api.prepare) return api.mount(slot, id, base)
  const progress = [0, 0.58, 0.86, 0.98, 1]
  const motion = {
    ms: 280,
    frames: progress.map(t => [0, .06 * (1-t), 1, t]),
    reflow: progress
  }
  const pending = await api.prepare(slot, id, {...base, motion})
  return pending.commit(stillCurrent)
}
```

- `prepare` 先布局，期间不可交互。用一次 `commit(() => ticket === latest)` 或 `cancel()` 结束。提交前让出两次网页绘制机会，后台或超时会降级，这不保证显示器已经刷新。过期请求返回 `FEATURE_CANCELLED`，不用显示故障提示。
- 轨迹只发一次。时长为 0–1500 的整数毫秒，2–32 个等间距样本依次为横移、纵移、缩放、透明度。位移相对面板宽高，范围各为 −1 到 1，缩放 0.5–1.5，透明度 0–1。末帧必须为 `[0,0,1,1]`。静态主题传 `still:true`。工具栏不接受轨迹。
- 侧栏收展一次性设置最终布局。可选 `reflow` 与样本等长，值域 0–1，首尾为 0、1。宿主按该进度插值两次布局。装饰在旁边单独做变换，避免每帧修改槽位或祖先几何。
- 可见面板可短时 `await panel.freeze?.()`，在 `finally` 里 `await panel.resume?.()`。宿主尽可能缓存画面，暂停交互，不向网页返回像素。避免跨交互弹窗或长时间冻结。
- 验收时在切页前启动 `const sample = whale.features.profile?.(2000)`，操作完成后再等待结果。250–3000 毫秒内只允许一个采样。对照网页帧间隔、Flutter 构建和光栅耗时的 P95 及样本数。没有样本不能判定流畅。浏览器预览返回 `mock:true`，只可用于调试时序，实际交付还要测配套客户端的连续点击、弹窗、输入、缩放、减少动态效果和恢复原生。

## 启动动画和首屏交接

Windows 4.10 配套版支持独立的启动动画。进入「外观与主题 → 启动动画」选择，下次启动生效。市场只管理文件。只加载已选中且摘要匹配的本地包。包更新后需要重新选择，卸载、校验失败及安全模式均回退。初始化先完成时不等待插件，也不设置最短播放时长。

使用 `type: "partial"`，权限数组为空，`ui.surfaces` 只包含一项 `{"page":"startup","engine":"html","entry":"ui/index.html","mode":"replace"}`。页面不可混用其他页面、壁纸和 chrome。启动期间没有业务桥接权限，不依赖点击、联网、读配置或业务加载回调。用本地 HTML、CSS 动画和随包脚本，尊重减少动态效果。宿主决定何时移除页面。用时间驱动动画，即使被任意截断也应完整可读。

完整主题可将权限激活与首屏绘制分开。先初始化背景与布局，再执行以下流程。没有等待原生控件的主题仍可直接使用 `whale.theme.ready()`。

```js
const deferred = typeof whale.theme.presented === 'function'
await whale.theme.ready(deferred ? {deferPresentation:true} : {})
await renderFirstPage() // 作者自己的初始化逻辑，勿等待后台轮询
if (deferred) await whale.theme.presented()
```

切换时宿主尽可能保留上一帧，等新界面可见再淡出。信号迟到有超时保护，不能用来无限期遮挡用户界面。

自绘脚本可调用 `const cancel = whale.features.animate?.(t => draw(t), {ms:360, fps:120})`。进度范围 0–1。整数目标帧率 30–480，默认上限 480。取消时调用 `cancel?.()`。支持系统减少动态效果和 `still:true`。按浏览器时钟抽样，落后时跳过旧样本，不能承诺设备最低帧率。CSS、Web Animations 和原生合成仍由各自的显示时钟调度。

创建独立示例用 `node scripts/author.js init glass-orbit theme-startup`。

### 启动页媒体

示例使用本地静音 MP4，解码失败时换用 GIF，最后保留矢量标识。将图片、GIF、MP4 或 WebM 列入 `ui.assets`，例如 `["ui/orbit.mp4","ui/orbit.gif"]`。单个资源不超过 2 MiB。相对路径以 HTML 所在目录为起点，使用 `<video muted autoplay loop playsinline src="orbit.mp4"></video>` 或 `<img src="orbit.gif" alt="">`。减少动态效果时禁用媒体。只允许离线包内资源，视频播放取决于系统解码器，不等待播放结束。

启动页可监听 `window` 的 `whale:startup` 事件，读取 `window.whaleStartupStep`。阶段 0、1、2、3 分别为准备工作台、加载主题、连接本地服务、绘制工作台。先读取当前阶段再监听变更。阶段编号不代表精确的剩余时长。
