'use strict';
(async () => {
  const sdk = window.whale;
  const state = document.querySelector('#state');
  const notice = document.querySelector('#notice');
  const buttons = document.querySelectorAll('[data-page]');
  function render(status) {
    state.textContent = !status.running ? '内核已停止' : status.ready ? '内核已就绪' : '内核尚未就绪';
  }
  try {
    const app = await sdk.ready();
    document.querySelector('#version').textContent = '鲸鲸 · ' + app.version;
    render(await sdk.runtime.getStatus());
    sdk.events.on('runtime.changed', render);
    for (const button of buttons) {
      button.onclick = async () => {
        notice.textContent = '';
        try { await sdk.navigation.openNative(button.dataset.page); }
        catch { notice.textContent = '页面暂时无法打开，可重试或使用顶栏设置。'; }
      };
    }
    // 候选主题只读首屏信息，宿主确认激活后再开放导航。
    await sdk.theme.ready();
    for (const button of buttons) button.disabled = false;
  } catch {
    state.textContent = '工作台初始化失败';
    notice.textContent = '请通过顶栏设置打开「外观与主题」。';
  }
})();
