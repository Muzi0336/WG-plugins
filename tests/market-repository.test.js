'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { collect, PREFIX } = require('../scripts/build-index');
const pluginMarket = require('../scripts/plugin-market');
const marketCategories = require('../scripts/market-categories.json');
const { syncDiscussions } = require('../scripts/sync-discussion-issues');

const root = path.resolve(__dirname, '..');
const repository = 'Muzi0336/WG-plugins';
const expectedPrefix = `https://raw.githubusercontent.com/${repository}/main/packages/`;
const read = name => fs.readFileSync(path.join(root, name), 'utf8');

test('bridge capabilities keep their request and response constraints in the author registry', () => {
  const { registry } = require('../scripts/skills/whale-plugin-author/scripts/lib/pluginProtocol');
  const { matchesSchema: validateSchemaValue } = require('../scripts/skills/whale-plugin-author/scripts/lib/capabilitySchema');
  const calls = registry.levels['4'].calls;
  assert.equal(calls.filter(name => name === 'message.sendImage@1').length, 1);
  for (const name of ['wechat.status@1', 'bridge.status@1']) {
    const input = registry.schemas[registry.calls[name].inputSchema];
    assert.equal(validateSchemaValue({}, input), true, name);
    assert.equal(validateSchemaValue({ account: 'unexpected' }, input), false, name);
  }
  const voice = registry.schemas[registry.calls['voice.settings@1'].outputSchema];
  assert.ok(voice.required.includes('config') && voice.required.includes('presets'));
  const probability = voice.properties.config.properties.Probability;
  assert.equal(validateSchemaValue(100, probability), true);
  assert.equal(validateSchemaValue(101, probability), false);
});

test('market and author tool agree on host version boundaries and explicit nulls', () => {
  const { validateManifest } = require('../scripts/skills/whale-plugin-author/scripts/lib/pluginProtocol');
  const template = require('../scripts/skills/whale-plugin-author/assets/templates/4/plugin.json');
  const range = { appEpoch: 1, minAppVersion: '4.1.2' };
  const cases = [
    [true, {}], [true, { version: '2147483647.0.0.1', appCompatibility: [range] }],
    [false, { version: '2147483648.0.0' }], [false, { minAppVersion: '4.1.1' }],
    [false, { maxAppVersion: null }], [false, { appEpoch: null }], [false, { appCompatibility: null }],
    [false, { appCompatibility: [{ ...range, maxAppVersion: null }] }],
    [false, { executionTimeoutMs: null }], [false, { dataAccess: null }],
    [false, { provides: { 'chat.search@1': { mode: 'enhance', scope: 'all' } }, dataAccess: ['chat.history'] }],
    [false, { provides: { 'chat.generate@1': { mode: 'replace', scope: 'all', priority: 3 } } }],
    [true, { provides: { 'chat.generate@1': { mode: 'route', scope: 'all', priority: 0 } }, dataAccess: ['model.prompt'] }],
  ];
  const manifests = cases.map(([, change]) => ({ ...template, ...change }));
  const expected = cases.map(([accepted]) => accepted);
  // 同一组清单走市场和作者工具的实际入口，避免各自的测试只验证自己的假设。
  const market = execFileSync(process.env.PYTHON || 'python', ['-B', '-X', 'utf8', '-c', `
import json, sys, validate
with open('protocol.json', encoding='utf-8') as stream:
    registry = json.load(stream)['registry']
def accepts(manifest):
    try:
        validate.check_v5_manifest(manifest, registry, 'fixture')
        return True
    except ValueError:
        return False
print(json.dumps([accepts(item) for item in json.load(sys.stdin)]))
`], { cwd: root, input: JSON.stringify(manifests), encoding: 'utf8' });
  assert.deepEqual(JSON.parse(market), expected, 'market validator');
  for (const [index, manifest] of manifests.entries()) {
    const check = () => validateManifest(Buffer.from(JSON.stringify(manifest)));
    if (expected[index]) assert.doesNotThrow(check);
    else assert.throws(check, /manifest_.*invalid/);
  }
});

test('default author target follows the recorded host without changing the market version policy', () => {
  const { validateManifest } = require('../scripts/skills/whale-plugin-author/scripts/lib/pluginProtocol');
  const { hostVersion } = require('../scripts/skills/whale-plugin-author/source.json');
  const template = require('../scripts/skills/whale-plugin-author/assets/templates/4/plugin.json');
  const check = (change, target) => validateManifest(Buffer.from(JSON.stringify({ ...template, ...change })), target);
  assert.doesNotThrow(() => check({ minAppVersion: '4.10.0' }));
  assert.doesNotThrow(() => check({ minAppVersion: hostVersion, maxAppVersion: hostVersion }));
  assert.throws(() => check({ maxAppVersion: '4.9.0' }), /app_version_incompatible/);
  assert.doesNotThrow(() => check({ maxAppVersion: '4.9.0' }, { appVersion: '4.9.0' }));
});

test('current plugin and persona downloads come from the new repository without repacking', () => {
  assert.equal(PREFIX, expectedPrefix);
  assert.equal(pluginMarket.PREFIX, expectedPrefix);
  const catalogs = collect(root);
  assert.ok(catalogs['index-v5.json'].length > 0);
  assert.ok(!catalogs['index-v5.json'].some(entry => entry.manifest.id === 'addressing-guard'));
  assert.ok(catalogs['index-personas.json'].length > 0);
  assert.equal(catalogs['index-stickers.json'].format, 'whale-sticker-catalog/1');
  const pluginEntries = [
    ...catalogs['index-personas.json'],
    ...catalogs['index-v5.json'],
  ];
  for (const entry of pluginEntries) {
    const unified = Boolean(entry.manifest);
    const filename = unified ? path.posix.basename(entry.package.path)
      : `${entry.Id}-${entry.Version}.zip`;
    assert.equal(unified ? entry.package.download : entry.Download, expectedPrefix + filename);
    const digest = crypto.createHash('sha256').update(fs.readFileSync(path.join(root, 'packages', filename))).digest('hex');
    assert.equal(unified ? entry.package.sha256 : entry.Sha256, digest);
  }
});

test('new discussion links point to the new market', () => {
  let created;
  syncDiscussions([{ Id: 'repository-test', Name: 'Repository test' }], {}, [], issue => {
    created = issue;
    return { number: 123 };
  });
  assert.ok(created.body.includes(`https://github.com/${repository}/tree/main/plugins/repository-test`));
});

test('existing plugins get a valid display category without altering their manifest or package', () => {
  const published = new Map(
    JSON.parse(read('index-v5.json')).map(entry => [entry.manifest.id, entry]));
  const entries = collect(root)['index-v5.json'];
  for (const entry of entries) {
    const id = entry.manifest.id;
    const category = marketCategories.existing[id];
    if (entry.manifest.kind === 'theme') {
      assert.equal(entry.display.category, undefined, id);
      continue;
    }
    assert.ok(Object.hasOwn(marketCategories.categories, entry.display.category), id);
    if (category) assert.equal(entry.display.category, category, id);
    assert.equal(entry.manifest.category, undefined, id);
    const previous = published.get(id);
    if (previous && previous.manifest.version === entry.manifest.version) {
      assert.equal(entry.manifestSha256, previous.manifestSha256, id);
      assert.deepEqual(entry.package, previous.package, id);
    }
  }
});

test('release sync, submission, and author-tool acquisition use the new repository', () => {
  const files = [
    'scripts/sync-package-release.js', 'scripts/sync-discussion-issues.js', 'scripts/submit.js',
    'README.md', 'AGENTS.md', 'docs/submission.md', '.github/pull_request_template.md', 'security/README.md',
    'scripts/skills/whale-plugin-author/scripts/install.py',
    'scripts/skills/whale-plugin-author/references/market.md',
    'scripts/skills/whale-plugin-author/references/submission.md',
  ];
  const oldRepository = 'Banan1cee/' + 'whale-girl-plugins';
  for (const file of files) {
    assert.ok(read(file).includes(repository), file);
    assert.ok(!read(file).includes(oldRepository), file);
  }
});
