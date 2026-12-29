'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const theme = require('./theme.json');
const ui = theme.ui.surfaces[0];
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');

// 只在本地测试自己检查过的脚本。模拟对象不进入安装包。
test('首屏就绪后可打开原生状态页，订阅内核状态变化', async () => {
  assert.equal(theme.id, require('./plugin.json').id);
  const state = {}, notice = {}, native = { disabled: true };
  const nodes = { '#state': state, '#notice': notice, '#native': native };
  const html = read(ui.entry);
  for (const key of Object.keys(nodes)) assert.ok(html.includes('id="' + key.slice(1) + '"'));
  let update;
  const calls = [];
  const whale = {
    ready: async () => { calls.push('ready'); return {version: '4.9.0'}; },
    runtime: { getStatus: async () => ({running: false}) },
    events: { on(name, handler) { if (name === 'runtime.changed') update = handler; } },
    theme: { ready: async () => {
      assert.equal(native.disabled, true);
      assert.equal(state.textContent, '内核已停止');
      calls.push('theme.ready');
    } },
    navigation: { openNative: async page => { calls.push(page); } },
  };
  const document = { querySelector: key => nodes[key] };
  await vm.runInNewContext(read(ui.script), {window: {whale}, document});
  assert.equal(native.disabled, false);
  update({running: true, ready: true});
  assert.equal(state.textContent, '内核运行中');
  await native.onclick();
  assert.deepEqual(calls, ['ready', 'theme.ready', 'status']);
  whale.navigation.openNative = async () => { throw new Error('THEME_INACTIVE'); };
  await native.onclick();
  assert.ok(notice.textContent);
});
