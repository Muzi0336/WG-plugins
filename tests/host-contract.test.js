'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { check, checkout, registryDiff } = require('../scripts/check-host-contract');

const root = path.resolve(__dirname, '..');
test('the host contract checkout includes the theme author guides and types', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/security-selftest.yml'), 'utf8');
  const paths = workflow.split('path: host-contract')[1]?.split('sparse-checkout: |')[1]
    ?.split(/\r?\n\s*- name:/)[0].split(/\r?\n/).map(line => line.trim());
  for (const file of ['/docs/主题功能区.md', '/launcher_flutter/docs/theme-self-draw.md', '/launcher_flutter/docs/whale.d.ts']) {
    assert.ok(paths?.includes(file), 'Missing from host-contract checkout: ' + file);
  }
});

test('drift identifies added, removed and changed definitions without relying on counts', () => {
  const before = {calls: {a: {}, b: {}}, schemas: {query: {maxLength: 40}}, levels: {4: {calls: ['a', 'b']}}};
  const after = {schemas: {query: {maxLength: 41}}, calls: {b: {}, c: {}}, levels: {4: {calls: ['a', 'a']}}};
  assert.deepEqual(registryDiff(before, after).sort(), ['calls.a', 'calls.c', 'levels.4', 'schemas.query']);
  assert.deepEqual(registryDiff(before, {...before, calls: {b: {}, a: {}}}), []);
});

test('compare the same checkout after changing only version, schema, implementation or SDK data', t => {
  const configured = process.env.WHALE_CONTRACT_HOST;
  const host = configured || path.join(root, '..', 'whale_gril');
  if (!configured && !fs.existsSync(host)) return t.skip('Set WHALE_CONTRACT_HOST for host integration');
  const original = checkout(host);
  const run = read => check(root, { read, list: original.list });
  const expected = run(original.read);
  const replace = (file, transform) => run(name => name === file ? transform(original.read(name)) : original.read(name));
  const modify = edit => text => {
    const value = JSON.parse(text);
    edit(value);
    return JSON.stringify(value);
  };
  assert.deepEqual(replace('package.json', modify(pkg => { pkg.description = 'unrelated'; })), expected);
  assert.throws(() => replace('package.json', modify(pkg => { pkg.updateEpoch++; })), /host target/);
  assert.throws(() => replace('package.json', modify(pkg => { pkg.version = '999.0.0'; })), /host target/);
  assert.throws(() => replace('src/services/pluginProtocolRegistry.json', modify(registry => {
    registry.schemas[registry.calls['contacts.list@1'].inputSchema].properties.q.maxLength++;
  })), /schemas\.contacts\.list\.input@1/);
  assert.throws(() => replace('src/services/capabilitySchema.js', text => text + '\n// edit'), /capabilitySchema\.js/);
  assert.throws(() => replace('launcher_flutter/docs/theme-self-draw.md', text => text + '\nedit'), /theme-self-draw\.md/);
  assert.throws(() => replace('launcher_flutter/examples/theme-dev/catalog.json', modify(sdk => {
    sdk.fields.pop();
  })), /catalog\.json/);
  assert.throws(() => replace('launcher_flutter/examples/dialog-theme/theme.json', text => text + ' '), /dialog-theme/);
  assert.throws(() => replace('launcher_flutter/examples/color-theme/theme.json', text => text + ' '), /color-theme/);
  assert.throws(() => replace('launcher_flutter/examples/whalehaus/ui/working.webp',
    bytes => Buffer.concat([bytes,Buffer.from([0,255])])), /working\.webp/);
  assert.throws(() => replace('launcher_flutter/examples/html-startup-theme/ui/orbit.mp4',
    bytes => Buffer.concat([bytes,Buffer.from([13,10])])), /orbit\.mp4/);
  assert.deepEqual(run(original.read), expected);
});
