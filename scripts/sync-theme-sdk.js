'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {execFileSync} = require('node:child_process');
const assert = require('node:assert/strict');
const normalize = text => text.replace(/\r\n/g, '\n');
const sha = body => crypto.createHash('sha256').update(body).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';

const {canonical, inventory, skillHashes} = require('./skill-files');

const rootAsset = 'assets/theme-dev/';
// 维护同步和只读比对共用相同的资源范围及提取规则。
function themeSnapshot(read, list) {
  const catalog = read('launcher_flutter/examples/theme-dev/catalog.json');
  const {sdk, permissions, features, fields, dialogStyle} = JSON.parse(catalog);
  const registry = JSON.parse(read('src/services/pluginProtocolRegistry.json'));
  assert.deepEqual([...permissions].sort(),[...registry.themes.packageSchema.permissions].sort());
  assert.ok(dialogStyle?.style && dialogStyle?.button, 'Missing theme dialog metadata');
  assert.deepEqual(dialogStyle,registry.themes.packageSchema.dialogStyle);
  const marker = read('launcher_flutter/lib/data/theme/theme_sdk.dart')
    .match(/\/\/ <feature-sdk>[\s\S]+?\/\/ <\/feature-sdk>/);
  if (!marker) throw new Error('Missing shared SDK in host');
  const files = new Map([
    ['scripts/theme-dev.js', read('scripts/theme-dev.js')],
    ['references/theme-workspace.md', read('docs/主题功能区.md')],
    ['references/theme-self-draw.md', read('launcher_flutter/docs/theme-self-draw.md')],
    [rootAsset + 'action-labels.json', read('launcher_flutter/examples/theme-dev/action-labels.json')],
    [rootAsset + 'catalog.json', catalog],
    [rootAsset + 'feature-sdk.txt', marker[0] + '\n'],
    [rootAsset + 'mock-sdk.js', read('launcher_flutter/examples/theme-dev/mock-sdk.js')],
    [rootAsset + 'whale.d.ts', read('launcher_flutter/docs/whale.d.ts')],
  ]);
  for (const template of ['color-theme','dialog-theme','html-full-theme','html-light-theme','html-minimal-theme',
    'html-partial-theme','html-workspace-theme','html-selfdraw-theme','html-startup-theme','whalehaus']) {
    const dir = 'launcher_flutter/examples/' + template;
    const paths = list(dir);
    if (!paths.includes(dir + '/plugin.json') || !paths.includes(dir + '/theme.json')) {
      throw new Error('Incomplete theme example: ' + dir);
    }
    // 仅接收目录中已有主页面的独立脚本，继续拒绝未知路径和非脚本文件。
    const pages = new Set(template === 'whalehaus'
      ? features.filter(f => /^[a-z]+$/.test(f.page)).map(f => 'ui/pages/' + f.page + '.js') : []);
    for (const full of paths) {
      const leaf = full.slice(dir.length+1);
      if (leaf === 'README.md') continue;
      if (!full.startsWith(dir + '/') || (!pages.has(leaf) && !/^(?:(?:theme|plugin)\.json|ui\/[a-z0-9_-]+\.(?:js|html|css|svg|gif|mp4|png|webp))$/.test(leaf))) {
        throw new Error('Review new template file: ' + full);
      }
      files.set(rootAsset + 'templates/' + template + '/' + leaf, read(full));
    }
  }
  return {files, sdk, catalog, features, fields};
}

function syncThemeSdk(root, hostRoot, ref = 'HEAD', preview = false) {
  const gitBytes = (...args) => execFileSync('git', ['-C', hostRoot, ...args], {
    maxBuffer: 8 * 1024 * 1024, windowsHide: true
  });
  const git = (...args) => gitBytes(...args).toString('utf8');
  const commit = git('rev-parse','--verify','--end-of-options',ref+'^{commit}').trim();
  const read = file => canonical(file,gitBytes('show', commit + ':' + file));
  const list = dir => git('ls-tree','-r','--name-only',commit,'--',dir).trim().split('\n');
  const {files, sdk, catalog, features, fields} = themeSnapshot(read, list);
  const skill = path.join(root, 'scripts/skills/whale-plugin-author');
  const manifest = JSON.parse(fs.readFileSync(path.join(skill, 'source.json'),'utf8'));
  // 发布目录中的校验器和市场原件必须逐字一致。
  const validator = normalize(fs.readFileSync(path.join(root,'validate.py'),'utf8'));
  files.set('scripts/lib/market-validate.py',validator);
  manifest.marketUpstream.find(e => e.file === 'validate.py').sha256 = sha(validator);
  manifest.themeSdk = {repo: 'https://github.com/Banan1cee/whale_girl', commit, ...(preview ? {preview:true} : {}),
    hostVersion: JSON.parse(read('package.json')).version, sdk, catalogSha256:sha(catalog)};
  // 先检查增删和目录结构，避免发现过时模板时留下半更新的作者工具。
  for (const name of inventory(skill)) {
    if (name.startsWith(rootAsset) && !files.has(name)) throw new Error('Review stale SDK asset: ' + name);
  }
  for (const [name, data] of files) {
    const file = path.join(skill, name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,data);
  }
  Object.assign(manifest, skillHashes(skill));
  fs.writeFileSync(path.join(skill,'source.json'),json(manifest));
  return {commit, sdk, features:features.length, fields:fields.length, files:files.size};
}

if (require.main === module) {
  const [host, ref, flag] = process.argv.slice(2);
  if (!host || process.argv.length > 5 || (flag && flag !== '--preview'))
    throw new Error('node scripts/sync-theme-sdk.js <host-root> [host-ref] [--preview]');
  console.log(syncThemeSdk(path.resolve(__dirname,'..'),path.resolve(host),ref,flag === '--preview'));
}

module.exports = {syncThemeSdk, themeSnapshot};
