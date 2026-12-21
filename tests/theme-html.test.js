'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {main} = require('../scripts/skills/whale-plugin-author/scripts/author');
const {themeAssets} = require('../scripts/plugin-market');
const {readZip} = require('../scripts/skills/whale-plugin-author/scripts/lib/host-cli');
const host = path.resolve(__dirname, '../../whale_gril/launcher_flutter/examples');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'theme-html-package-'));
const fixture = path.join(temp, 'fixture-source');
fs.mkdirSync(path.join(fixture, 'ui'), {recursive: true});
const fixtureManifest = {format: 'whale-plugin/1', kind: 'theme', id: 'fixture-html', name: 'HTML fixture', author: 'Tests', version: '1.0.0', minAppVersion: '4.9.0', description: 'HTML theme packaging regression', entry: 'theme.json', runtime: 'theme-runtime'};
const fixtureTheme = {schema: 1, id: fixtureManifest.id, name: fixtureManifest.name, type: 'full', permissions: ['storage', 'stickers.read', 'stickers.write', 'diagnostics.read', 'plugins.read'], ui: {layout: 'full', engine: 'html', entry: 'ui/index.html', script: 'ui/app.js', fallback: 'native', assets: ['ui/style.css']}};
fs.writeFileSync(path.join(fixture, 'plugin.json'), JSON.stringify(fixtureManifest));
fs.writeFileSync(path.join(fixture, 'theme.json'), JSON.stringify(fixtureTheme));
fs.writeFileSync(path.join(fixture, 'ui/index.html'), '<html><body>Fixture</body></html>');
fs.writeFileSync(path.join(fixture, 'ui/app.js'), 'whale.theme.ready();');
fs.writeFileSync(path.join(fixture, 'ui/style.css'), 'body{color:black}');
const sources = [fixture, ...['html-full-theme', 'html-light-theme'].map(name => path.join(host, name)).filter(source => fs.existsSync(source))];
const compatibilityProject = path.join(temp, 'compatibility', fixtureManifest.id);
fs.cpSync(fixture, compatibilityProject, {recursive: true});
for (const minAppVersion of ['4.5.0', '4.8.99']) {
  fs.writeFileSync(path.join(compatibilityProject, 'plugin.json'), JSON.stringify({...fixtureManifest, minAppVersion}));
  const rejected = spawnSync(process.env.PYTHON || 'python', ['-B', path.resolve(__dirname, '../scripts/skills/whale-plugin-author/scripts/market-check.py'), compatibilityProject], {encoding: 'utf8'});
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /4\.9\.0/);
}
for (const source of sources) {
  const theme = JSON.parse(fs.readFileSync(path.join(source, 'theme.json'), 'utf8'));
  const project = path.join(temp, theme.id);
  fs.cpSync(source, project, {recursive: true});
  const refs = themeAssets(theme);
  assert.ok(refs.includes(theme.ui.entry));
  assert.ok(refs.includes(theme.ui.script));
  assert.ok(refs.includes('ui/style.css'));
  assert.equal(main(['test', project]).ok, true);
  assert.equal(main(['market-check', project]).ok, true);
  const zip = path.join(temp, theme.id + '.zip');
  assert.equal(main(['pack', project, '--out', zip]).ok, true);
  const entries = readZip(fs.readFileSync(zip));
  assert.deepEqual(Object.keys(entries).sort(), ['plugin.json', 'theme.json', ...refs].sort());
  assert.equal(main(['test', zip]).ok, true);
  fs.writeFileSync(path.join(project, 'ui', 'undeclared.css'), 'body{}');
  assert.throws(() => main(['test', project]), /declared theme resources/);
}
console.log('HTML theme author packaging tests passed');
