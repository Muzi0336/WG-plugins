'use strict';

// WHALE_APP_ROOT 指向 4.6.1（或接口相同的 4.3+）宿主源码。只调用 Wasm 加载器，不打开微信或修改授权。
// 原生 whale_plugin/1：导入 whale_plugin、信封 {capability,input,settings,state}，不声明 compat:api3。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
if (!process.env.WHALE_APP_ROOT) throw Error('请先设置 WHALE_APP_ROOT');
const { compileRestricted, executeRestricted } = require(path.resolve(process.env.WHALE_APP_ROOT, 'src/services/unifiedWasm.js'));
const bytes = fs.readFileSync(path.join(__dirname, '../plugin.wasm'));
assert.deepEqual(bytes, require('../src/wasm').build());
const wasm = compileRestricted(bytes, 3);
const PRE = 'chat.pre_reply@1', REPLY = 'chat.reply@1';
const lastBot = { targetId: 'u1', at: 10000, text: '好' };
let state = {};

function turn(capability, over = {}) {
  const message = { platform: 'wechat', chatId: 'g1', chatType: 'group', senderId: 'u1',
    text: '然后呢', atMe: false, mentionedNames: [], ...over };
  const input = { message, now: 20000, lastBot };
  if (capability === REPLY) input.text = '好';
  // 第 6 个参数是 compat：原生插件不声明，必须传 undefined，否则走 api3 旧信封。
  const result = executeRestricted(wasm, 3, capability, input, {}, undefined, state);
  state = result.state || state;
  if (capability === REPLY) assert.equal(result.text, '好');
  return result.action;
}
turn(REPLY);
for (const text of ['他说："为啥"', '"为什么"', '再来']) {
  assert.equal(turn(PRE, { text }), 'wake');
  turn(REPLY);
}
assert.equal(turn(PRE), 'pass');
assert.equal(turn(PRE, { atMe: true }), 'pass');
turn(REPLY);
assert.equal(state.left, 3);
assert.equal(turn(PRE, { text: '好的' }), 'pass');
assert.equal(turn(PRE, { senderId: 'u2' }), 'pass');
assert.equal(turn(PRE), 'pass');
for (const text of ['引号"和换行\n第二行\\ 😼', 'a'.repeat(16000), '鲸'.repeat(16000)]) {
  const message = { chatType: 'group', senderId: 'u1', text: '包含 "text":"假值" 的原消息' };
  const result = executeRestricted(wasm, 3, REPLY, { message, text, now: 20000, lastBot }, {}, undefined, {});
  assert.equal(result.text, text);
}
console.log('4.6.1 原生 whale_plugin/1 Wasm 宿主通过引号、连续接话、重开、捧场和插话测试');