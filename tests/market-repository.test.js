'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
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
