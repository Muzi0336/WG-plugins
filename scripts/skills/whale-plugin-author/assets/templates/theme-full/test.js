'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const theme = require('./theme.json');
const ui = theme.ui;
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

// 只在本地测试自己检查过的脚本。模拟对象不进入安装包。
test('首屏就绪后可打开各原生页面，订阅内核状态变化', async () => {
  assert.equal(theme.id, require('./plugin.json').id);
  const state = {}, notice = {};
  const nodes = { '#state': state, '#notice': notice, '#version': {} };
  const html = read(ui.entry);
  for (const key of Object.keys(nodes)) assert.ok(html.includes('id="' + key.slice(1) + '"'));
  assert.ok(html.includes('href="style.css"') && ui.assets.includes('ui/style.css'));
  const pages = [...html.matchAll(/data-page="([^"]+)"/g)].map(match => match[1]);
  assert.ok(pages.includes('settings') && pages.includes('themes'));
  const buttons = pages.map(page => ({disabled: true, dataset: {page}}));
  let update;
  const calls = [];
  const whale = {
    ready: async () => { calls.push('ready'); return {version: '4.9.0'}; },
    runtime: { getStatus: async () => ({running: false}) },
    events: { on(name, handler) { if (name === 'runtime.changed') update = handler; } },
    theme: { ready: async () => {
      assert.ok(buttons.every(button => button.disabled));
      assert.equal(state.textContent, '内核已停止');
      calls.push('theme.ready');
    } },
    navigation: { openNative: async page => { calls.push(page); } },
  };
  const document = { querySelector: key => nodes[key], querySelectorAll: () => buttons };
  await vm.runInNewContext(read(ui.script), {window: {whale}, document});
  assert.ok(buttons.every(button => !button.disabled));
  update({running: true, ready: true});
  assert.equal(state.textContent, '内核已就绪');
  for (const button of buttons) await button.onclick();
  assert.deepEqual(calls, ['ready', 'theme.ready', ...pages]);
  whale.navigation.openNative = async () => { throw new Error('THEME_INACTIVE'); };
  await buttons[0].onclick();
  assert.ok(notice.textContent);
});

test('首屏读取失败时不确认激活', async () => {
  const state = {}, notice = {};
  const document = { querySelector: key => key === '#state' ? state : notice, querySelectorAll: () => [] };
  let activated = false;
  const whale = {
    ready: async () => ({version: '4.9.0'}),
    runtime: { getStatus: async () => { throw new Error('THEME_INACTIVE'); } },
    theme: { ready: async () => { activated = true; } },
  };
  await vm.runInNewContext(read(ui.script), {window: {whale}, document});
  assert.equal(activated, false);
  assert.match(state.textContent, /失败/);
});
