'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const normalize = text => text.replace(/\r\n/g, '\n');
const sha = body => crypto.createHash('sha256').update(body).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';

const rootAsset = 'assets/theme-dev/';
// 维护同步和只读比对共用相同的资源范围及提取规则。
function themeSnapshot(read, list) {
  const catalog = read('launcher_flutter/examples/theme-dev/catalog.json');
  const {sdk, permissions, features, fields} = JSON.parse(catalog);
  const registry = JSON.parse(read('src/services/pluginProtocolRegistry.json'));
  assert.deepEqual([...permissions].sort(),[...registry.themes.packageSchema.permissions].sort());
  const marker = read('launcher_flutter/lib/data/theme/theme_sdk.dart')
    .match(/\/\/ <feature-sdk>[\s\S]+?\/\/ <\/feature-sdk>/);
  if (!marker) throw new Error('Missing shared SDK in host');
  const files = new Map([
    ['scripts/theme-dev.js', read('scripts/theme-dev.js')],
    ['references/theme-workspace.md', read('docs/主题功能区.md')],
    [rootAsset + 'catalog.json', catalog],
    [rootAsset + 'feature-sdk.txt', marker[0] + '\n'],
    [rootAsset + 'mock-sdk.js', read('launcher_flutter/examples/theme-dev/mock-sdk.js')],
    [rootAsset + 'whale.d.ts', read('launcher_flutter/docs/whale.d.ts')],
  ]);
  for (const template of ['color-theme','html-full-theme','html-light-theme','html-minimal-theme',
    'html-partial-theme','html-workspace-theme']) {
    const dir = 'launcher_flutter/examples/' + template;
    const paths = list(dir);
    if (!paths.includes(dir + '/plugin.json') || !paths.includes(dir + '/theme.json')) {
      throw new Error('Incomplete theme example: ' + dir);
    }
    for (const full of paths) {
      const leaf = full.slice(dir.length+1);
      if (leaf === 'README.md') continue;
      if (!full.startsWith(dir + '/') || !/^(?:(?:theme|plugin)\.json|ui\/[a-z0-9_-]+\.(?:js|html|css|svg))$/.test(leaf)) {
        throw new Error('Review new template file: ' + full);
      }
      files.set(rootAsset + 'templates/' + template + '/' + leaf, read(full));
    }
  }
  return {files, sdk, catalog, features, fields};
}

function syncThemeSdk(root, hostRoot, ref = 'HEAD') {
  const git = (...args) => execFileSync('git', ['-C', hostRoot, ...args], {
    encoding:'utf8', maxBuffer: 8 * 1024 * 1024, windowsHide: true
  });
  const commit = git('rev-parse','--verify','--end-of-options',ref+'^{commit}').trim();
  const read = file => normalize(git('show', commit + ':' + file));
  const list = dir => git('ls-tree','-r','--name-only',commit,'--',dir).trim().split('\n');
  const {files, sdk, catalog, features, fields} = themeSnapshot(read, list);
  const skill = path.join(root, 'scripts/skills/whale-plugin-author');
  const manifest = JSON.parse(fs.readFileSync(path.join(skill, 'source.json'),'utf8'));
  // 发布目录中的校验器和市场原件必须逐字一致。
  const validator = normalize(fs.readFileSync(path.join(root,'validate.py'),'utf8'));
  files.set('scripts/lib/market-validate.py',validator);
  manifest.marketUpstream.find(e => e.file === 'validate.py').sha256 = sha(validator);
  manifest.themeSdk = {repo: 'https://github.com/Banan1cee/whale_girl', commit,
    hostVersion: JSON.parse(read('package.json')).version, sdk, catalogSha256:sha(catalog)};
  for (const [name, data] of files) {
    const file = path.join(skill, name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data);
  }
  const collect = (dir = '') => fs.readdirSync(path.join(skill,dir),{withFileTypes:true}).flatMap(item => {
    if (item.name === '__pycache__' || item.name.endsWith('.pyc')) return [];
    const name = dir + item.name;
    if (item.isSymbolicLink()) throw new Error('Unexpected link in skill: ' + name);
    if (item.isDirectory()) return collect(name+'/');
    return ['source.json','installation.json'].includes(name) ? [] : [name];
  });
  const names = collect().sort();
  for (const name of names) {
    if (name.startsWith(rootAsset) && !files.has(name)) throw new Error('Review stale SDK asset: ' + name);
  }
  manifest.contentHashes = Object.fromEntries(names.map(name =>
    [name,sha(normalize(fs.readFileSync(path.join(skill,name),'utf8')))]));
  fs.writeFileSync(path.join(skill,'source.json'),json(manifest));
  return {commit, sdk, features:features.length, fields:fields.length, files:files.size};
}

if (require.main === module) {
  const [host, ref] = process.argv.slice(2);
  if (!host || process.argv.length > 4) throw new Error('node scripts/sync-theme-sdk.js <host-root> [host-ref]');
  console.log(syncThemeSdk(path.resolve(__dirname,'..'),path.resolve(host),ref));
}

module.exports = {syncThemeSdk, themeSnapshot};
