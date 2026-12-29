'use strict';
const assert = require('node:assert/strict');
const m = require('./plugin.json');
const t = require('./theme.json');

assert.equal(m.kind, 'theme');
assert.equal(m.entry, 'theme.json');
assert.equal(m.runtime, 'theme-runtime');
for (const key of ['level', 'provides', 'calls', 'dataAccess', 'settingsSchema']) {
  assert.ok(!Object.hasOwn(m, key), key);
}
assert.equal(t.schema, 1);
assert.equal(t.id, m.id);
assert.equal(t.ui?.surfaces, undefined, '壁纸主题保留所有原生页面');
assert.notEqual(t.ui?.layout, 'full');
assert.ok(t.background?.image || t.background?.html);
console.log('轻量主题保留原生页面，壁纸声明存在');
