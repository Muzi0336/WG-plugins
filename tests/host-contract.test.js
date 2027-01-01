'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');
const { check, checkout, registryDiff } = require('../scripts/check-host-contract');

const root = path.resolve(__dirname, '..');
test('only the Agent ID list hint may differ between the two reviewed catalogs', () => {
  const {checkCatalogHints} = require('../scripts/check-theme-pair');
  const original = fs.readFileSync(path.join(root,'scripts/skills/whale-plugin-author/assets/theme-dev/catalog.json'),'utf8');
  const data = JSON.parse(original);
  const field = data.fields.find(f => f.path === 'agentTools.plugins');
  field.hint = '更新提示';
  checkCatalogHints(original, JSON.stringify(data));
  field.direct = !field.direct;
  assert.throws(() => checkCatalogHints(original, JSON.stringify(data)), /contract drift/);
  field.direct = !field.direct;
  data.fields.find(f => f !== field).hint = '其他字段';
  assert.throws(() => checkCatalogHints(original, JSON.stringify(data)), /contract drift/);
});

test('a paired preview accepts only the complete reviewed SDK and plugin protocol snapshots', t => {
  const {checkPair} = require('../scripts/check-theme-pair');
  const main = process.env.WHALE_MAIN_HOST;
  if (!main) return t.skip('Paired PR needs both host checkouts');
  const current = checkout(main);
  const paired = checkout(process.env.WHALE_CONTRACT_HOST);
  const corrupt = (snapshot, file) => ({
    list: snapshot.list,
    read: name => name === file ? snapshot.read(name)+'\n// changed' : snapshot.read(name),
  });
  const compare = (a,b) => checkPair(root,a,b);
  compare(current, paired);
  compare(paired, paired);
  const registry = 'src/services/pluginProtocolRegistry.json';
  const withRegistry = (snapshot, content) => ({
    list: snapshot.list,
    read: name => name === registry ? content : snapshot.read(name),
  });
  const previous = current.read(registry);
  const next = paired.read(registry);
  if (previous !== next) {
    // 两个文件各自受过核对，互换后仍须拒绝以免拿旧主题配新权限。
    assert.throws(() => compare(withRegistry(current, next), paired), /contract drift/);
    assert.throws(() => compare(current, withRegistry(paired, previous)), /contract drift/);
    const unreviewed = JSON.parse(previous);
    unreviewed.calls['message.submit@1'].enabled = true;
    assert.throws(() => compare(withRegistry(current, JSON.stringify(unreviewed)), paired), /contract drift/);
  }
  const changed = JSON.parse(next);
  changed.calls['message.sendAudio@1'].independentApproval = false;
  assert.throws(() => compare(current, withRegistry(paired, JSON.stringify(changed))), /contract drift/);
  const versionDrift = {...current,read:name => name === 'package.json'
    ? JSON.stringify({...JSON.parse(current.read(name)),version:'999.0.0'}) : current.read(name)};
  assert.throws(() => compare(versionDrift,paired), /contract drift/);
  for (const file of ['scripts/theme-dev.js','src/services/capabilitySchema.js',
    'launcher_flutter/examples/whalehaus/ui/app.js']) {
    assert.throws(() => compare(corrupt(current,file),paired), /contract drift/);
    assert.throws(() => compare(current,corrupt(paired,file)), /contract drift/);
  }
  assert.throws(() => compare(current, corrupt(paired,
    'launcher_flutter/examples/whalehaus/ui/pages/diagnostics.js')), /diagnostics\.js/);
  if (current.read('scripts/theme-dev.js') !== paired.read('scripts/theme-dev.js')) {
    assert.throws(() => compare(current,current), /contract drift/);
    const mixed = {list: current.list, read: name =>
      name === 'scripts/theme-dev.js' ? paired.read(name) : current.read(name)};
    assert.throws(() => compare(mixed,paired), /contract drift/);
  }
});

test('both host checkouts include the theme guides, types and plugin process dependencies', () => {
  const workflow = fs.readFileSync(path.join(root, '.github/workflows/security-selftest.yml'), 'utf8');
  const pathsFor = dir => workflow.split('path: ' + dir)[1]?.split('sparse-checkout: |')[1]
    ?.split(/\r?\n\s*- name:/)[0].split(/\r?\n/).map(line => line.trim())
    .filter(line => line && !line.startsWith('#'));
  const paths = pathsFor('host-contract');
  assert.deepEqual(pathsFor('host-preview'), paths);
  for (const file of ['/docs/主题功能区.md', '/launcher_flutter/docs/theme-self-draw.md', '/launcher_flutter/docs/whale.d.ts',
    '/src/services/pluginProcessManager.js', '/src/services/pluginDataPath.js']) {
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
  const pages = 'launcher_flutter/examples/whalehaus/ui/pages/';
  assert.throws(() => replace(pages+'diagnostics.js', text => text+' '), /diagnostics\.js/);
  for (const file of ['unknown.js','diagnostics.css','diagnostics/extra.js']) {
    assert.throws(() => check(root, {
      read: original.read,
      list: dir => dir.endsWith('/whalehaus') ? [...original.list(dir), pages+file] : original.list(dir),
    }), /Review new template file/);
  }
  assert.throws(() => replace('launcher_flutter/examples/whalehaus/ui/working.webp',
    bytes => Buffer.concat([bytes,Buffer.from([0,255])])), /working\.webp/);
  assert.throws(() => replace('launcher_flutter/examples/html-startup-theme/ui/orbit.mp4',
    bytes => Buffer.concat([bytes,Buffer.from([13,10])])), /orbit\.mp4/);
  assert.deepEqual(run(original.read), expected);
});
