'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { test } = require('node:test');
const { main } = require('../scripts/skills/whale-plugin-author/scripts/author');
const { registry } = require('../protocol.json');

test('the author CLI describes every public provider and enabled call, with levels and complete schemas', () => {
  const api = main(['api']);
  for (const kind of ['providers', 'calls']) {
    const expected = Object.entries(registry[kind]).filter(([name, spec]) =>
      spec.enabled !== false && Object.values(registry.levels).some(level => level[kind].includes(name)));
    assert.deepEqual(Object.keys(api[kind]).sort(), expected.map(([name]) => name).sort());
    for (const [name, spec] of expected) {
      const levels = Object.keys(registry.levels).filter(id => registry.levels[id][kind].includes(name)).map(Number);
      assert.deepEqual(api[kind][name], levels, name);
      const detail = main(['api', name]);
      assert.equal(detail.kind, kind);
      assert.deepEqual(detail.spec, spec);
      assert.deepEqual(detail.levels, levels);
      for (const schema of [spec.inputSchema, spec.outputSchema, spec.passSchema].filter(Boolean)) {
        assert.ok(Object.hasOwn(detail.schemas, schema), name + ' ' + schema);
        assert.deepEqual(detail.schemas[schema], registry.schemas[schema]);
      }
      for (const match of JSON.stringify(detail.schemas).matchAll(/"\$ref":"([^"]+)"/g)) {
        const key = match[1].replace(/^#\/schemas\//, '');
        assert.deepEqual(detail.schemas[key], registry.schemas[key]);
        assert.ok(Object.hasOwn(detail.schemas, key));
      }
    }
  }
  for (const name of ['message.submit@1', 'stickers.retry@1', 'unknown@1', 'constructor', '__proto__']) {
    assert.throws(() => main(['api', name]), /unavailable/, name);
    assert.throws(() => main(['check-io', name, 'unopened.json']), /unavailable/, name);
  }
});

test('independent media calls are opt-in, and the retired submit call points to its replacement', t => {
  const independent = Object.entries(registry.calls)
    .filter(([, spec]) => spec.independentApproval).map(([name]) => name).sort();
  assert.deepEqual(independent, ['message.sendAudio@1', 'message.sendCover@1', 'message.sendImage@1']);
  for (const name of independent) assert.deepEqual(main(['api', name]).levels, [4]);
  const api = main(['api']);
  assert.ok(!Object.hasOwn(api.calls, 'message.submit@1'));
  assert.throws(() => main(['api', 'message.submit@1']), /deprecated.*message\.send@1/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-wave-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'input.json');
  for (const source of [{ file: 'media/voice.wav' }, { url: 'https://example.invalid/voice.wav' }]) {
    fs.writeFileSync(file, JSON.stringify({ chatId: 'demo', ...source }));
    assert.equal(main(['check-io', 'message.sendAudio@1', file]).ok, true);
  }
  fs.writeFileSync(file, JSON.stringify({ chatId: 'demo', coverId: 'order' }));
  assert.throws(() => main(['check-io', 'message.sendAudio@1', file]), /invalid_input/);
});

test('offline samples use the host input, output and strict pass contracts without loading a plugin', t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-io-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  function sample(name, value) {
    const filename = path.join(root, name + '.json');
    fs.writeFileSync(filename, typeof value === 'string' ? value : JSON.stringify(value));
    return filename;
  }
  const input = sample('input', { q: '鲸'.repeat(40), limit: 2000 });
  const query = (...files) => main(['check-io', 'contacts.list@1', ...files]);
  assert.deepEqual(query(input).checked, ['input']);
  for (const value of [{ q: '鲸'.repeat(41) }, { limit: 2001 }, { limit: null }, { extra: true }]) {
    assert.throws(() => query(sample('bad', value)), /invalid_input/);
  }
  assert.throws(() => query(sample('bad', '{"q":"a","q":"b"}')), /duplicate_key/);
  assert.throws(() => query(input, sample('output', [])), /invalid_output/);
  const generation = (...args) => main(['check-io', 'chat.generate@1', ...args]);
  const message = sample('message', {
    message: { platform: 'wechat', chatType: 'private', chatId: 'example', text: '示例' },
    system: '示例', turns: [],
  });
  const pass = sample('result', { action: 'pass' });
  assert.deepEqual(generation(message, pass).checked, ['input', 'pass']);
  assert.throws(() => generation(message, sample('result', { action: 'pass', text: 'x' })), /invalid_output/);
  assert.deepEqual(generation(message, sample('result', { text: '示例' })).checked, ['input', 'output']);
  assert.throws(() => main(['check-io', 'contacts.list@1']), /check-io/);
});
