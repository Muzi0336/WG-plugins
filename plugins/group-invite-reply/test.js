'use strict';

const assert = require('node:assert/strict');
const { run, build } = require('./src/wasm');
const { decide } = require('./src/reference');
const wasm = require('node:fs').readFileSync(require('node:path').join(__dirname, 'plugin.wasm'));
assert.deepEqual(wasm, build());
let count = 0;
function check(text, changes = {}, options = {}) {
  const message = { platform: 'wechat', chatType: 'group', chatId: 'g1', text, ...changes };
  const settings = { groups: 'g1', phrases: '在吗', ...options };
  const input = { message };
  assert.deepEqual(run(wasm, { capability: 'chat.pre_reply@1', input, settings, state: {} }), decide(input, settings), JSON.stringify(text));
  count++;
}
for (const ws of [' ', '\n', '\r', '\t', '\v', '\f', '\u3000', '\u00a0', '\ufeff']) {
  check(ws + '在吗');
  check('在吗' + ws);
  check(ws + '在吗？' + ws);
  check('在吗', {}, { phrases: ws + '在吗' + ws });
}
for (const overrides of [{chatId:'g2'}, {chatType:'private'}, {atMe:true}, {replyToBot:true}, {mentionedNames:['A']}]) check('在吗', overrides);
check('在吗', {}, {enabled:false});
check('真的在吗');
check('在吗\\u000b');
console.log(count + ' cases passed');
