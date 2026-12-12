'use strict';

// WHALE_APP_ROOT 指向 4.3 宿主源码。只调用 Wasm 加载器，不打开微信或修改授权。
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
if (!process.env.WHALE_APP_ROOT) throw Error('请先设置 WHALE_APP_ROOT');
const { compileRestricted, executeRestricted } = require(path.resolve(process.env.WHALE_APP_ROOT, 'src/services/unifiedWasm.js'));
const bytes = fs.readFileSync(path.join(__dirname, '../plugin.wasm'));
assert.deepEqual(bytes, require('../src/wasm').build());
const wasm = compileRestricted(bytes, 3);
const pre = 'chat.pre_reply@1', reply = 'chat.reply@1';
let state = {};
function turn(capability, over = {}) {
  const message = { platform: 'wechat', chatId: 'g1', chatType: 'group', senderId: 'u1',
    text: '然后呢', atMe: false, mentionedNames: [], ...over };
  const result = executeRestricted(wasm, 3, capability, {
    message, text: '好', now: 20000, lastBot: { targetId: 'u1', at: 10000, text: '好' },
  }, {}, 'api3', state);
  state = result.state || state;
  if (capability === reply) assert.equal(result.text, '好');
  return result.action;
}
turn(reply);
for (const text of ['他说："为啥"', '"为什么"', '再来']) {
  assert.equal(turn(pre, { text }), 'wake');
  turn(reply);
}
assert.equal(turn(pre), 'pass');
assert.equal(turn(pre, { atMe: true }), 'pass');
turn(reply);
assert.equal(state.left, 3);
assert.equal(turn(pre, { text: '好的' }), 'pass');
assert.equal(turn(pre, { senderId: 'u2' }), 'pass');
assert.equal(turn(pre), 'pass');
console.log('4.3 Wasm 宿主通过引号、连续接话、重开、捧场和插话测试');
