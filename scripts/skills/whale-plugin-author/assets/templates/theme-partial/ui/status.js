'use strict';
(async () => {
  const state = document.querySelector('#state');
  const native = document.querySelector('#native');
  const notice = document.querySelector('#notice');
  const render = status => { state.textContent = status.running ? '内核运行中' : '内核已停止'; };
  try {
    const sdk = window.whale;
    await sdk.ready();
    render(await sdk.runtime.getStatus());
    sdk.events.on('runtime.changed', render);
    native.onclick = async () => {
      try { await sdk.navigation.openNative('status'); }
      catch { notice.textContent = '打开失败，可重试或从侧栏切换页面。'; }
    };
    await sdk.theme.ready();
    native.disabled = false;
  } catch {
    state.textContent = '暂时无法读取状态，请从侧栏切回内置外观。';
  }
})();
