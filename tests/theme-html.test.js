'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {spawnSync} = require('node:child_process');
const {main} = require('../scripts/skills/whale-plugin-author/scripts/author');
const {themeAssets} = require('../scripts/plugin-market');
const {readZip} = require('../scripts/skills/whale-plugin-author/scripts/lib/host-cli');
const configuredHost = process.env.WHALE_CONTRACT_HOST || process.env.WHALE_HOST_ROOT;
const host = path.join(configuredHost || path.resolve(__dirname, '../../whale_gril'), 'launcher_flutter/examples');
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
const sources = [fixture, ...['html-full-theme', 'html-light-theme', 'html-workspace-theme']
  .map(name => path.join(host, name)).filter(source => configuredHost || fs.existsSync(source))];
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
  const invalid = {...theme, ui: {...theme.ui, assets: [...theme.ui.assets, 'ui/界面.css']}};
  fs.writeFileSync(path.join(project, 'theme.json'), JSON.stringify(invalid));
  fs.writeFileSync(path.join(project, 'ui', '界面.css'), 'body{}');
  assert.throws(() => main(['test', project]), /theme asset path.*ASCII/);
  fs.unlinkSync(path.join(project, 'ui', '界面.css'));
  fs.writeFileSync(path.join(project, 'theme.json'), JSON.stringify(theme));
  fs.writeFileSync(path.join(project, 'ui', 'undeclared.css'), 'body{}');
  assert.throws(() => main(['test', project]), /declared theme resources/);
}
// Exercise the files an author actually receives, away from either checkout.
const {test, after} = require('node:test');
after(() => fs.rmSync(temp,{recursive:true,force:true}));

test('the project an author receives contains the advertised editing paths and portable locator', () => {
  const installed = path.join(temp,'独立工具');
  fs.cpSync(path.resolve(__dirname,'../scripts/skills/whale-plugin-author'),installed,{recursive:true});
  const cli = path.join(installed,'scripts/author.js');
  function run(cwd, file, ...args) {
    const task = spawnSync(process.execPath,[file,...args],{cwd, encoding:'utf8', timeout:20000});
    assert.equal(task.status,0,task.stderr);
    return JSON.parse(task.stdout);
  }
  for (const variant of ['whalehaus','selfdraw']) {
    const id = 'new-'+variant;
    const created = run(temp, cli, 'init',id,'theme-'+variant);
    const project = path.join(temp,id);
    assert.equal(created.guide,'README.md');
    assert.ok(fs.statSync(path.join(project,created.guide)).isFile());
    assert.ok(fs.existsSync(path.join(project,created.edit)));
    const portable = path.join(project,'.whale-dev/theme-dev.js');
    const info = run(temp,cli,'theme','locate',id,'diagnostics.checks');
    assert.deepEqual(run(project,portable,'locate','.','diagnostics.checks'),info);
    assert.equal(info.edit,variant==='whalehaus'?'ui/pages/diagnostics.js':'ui/app.js');
    assert.deepEqual(info.shared,variant==='whalehaus'?['ui/runtime.js','ui/runtime.css']:['ui/host.js']);
    assert.equal(info.actions.find(a=>a.action==='uia').method,'features.run');
    const {developerCatalog, locateFeature} = require(portable);
    const {features} = developerCatalog();
    const files = new Set();
    for (const {id, page} of features) {
      const {edit, shared} = locateFeature(project,id);
      assert.equal(edit,variant==='whalehaus'?'ui/pages/'+page+'.js':'ui/app.js',id);
      for (const name of [edit,...shared]) assert.ok(fs.statSync(path.join(project,name)).isFile());
      files.add(edit);
    }
    assert.equal(files.size,variant==='whalehaus'?new Set(features.map(f=>f.page)).size:1);
  }
});
test('author refuses malformed and incompatible theme manifests before packing', () => {
  for (const [change, reason] of [
    [{ maxAppVersion: '4.9.0' }, /app_version_incompatible/],
    [{ appEpoch: null }, /manifest_app_epoch_invalid/],
    [{ version: '2147483648.0.0' }, /manifest_version_invalid/],
    [{ executionTimeoutMs: 200 }, /manifest_theme_field_invalid/],
  ]) {
    fs.writeFileSync(path.join(compatibilityProject, 'plugin.json'), JSON.stringify({...fixtureManifest, ...change}));
    const output = path.join(temp, 'invalid.zip');
    assert.throws(() => main(['pack', compatibilityProject, '--out', output]), reason);
    assert.equal(fs.existsSync(output), false);
  }
});

test('standalone skill and generated theme both work without a host checkout', async () => {
  const installed = path.join(temp, 'installed skill');
  fs.cpSync(path.resolve(__dirname,'../scripts/skills/whale-plugin-author'),installed,{recursive:true});
  const cli = path.join(installed,'scripts/author.js');
  const dev = path.join(installed,'scripts/theme-dev.js');
  function command(file,...args) {
    const result=spawnSync(process.execPath,[file,...args],{cwd:temp,encoding:'utf8',timeout:20000});
    assert.equal(result.status,0,result.stderr);
    return result.stdout;
  }
  assert.match(command(cli,'theme','list','importLocal'),/stickers\.packs/);
  const verify = path.join(installed,'scripts/verify-sources.js');
  assert.match(command(verify),/theme SDK/);
  const sourcePath = path.join(installed,'source.json');
  const source = fs.readFileSync(sourcePath,'utf8');
  const incorrect = JSON.parse(source);
  incorrect.themeSdk.catalogSha256 = '0'.repeat(64);
  fs.writeFileSync(sourcePath,JSON.stringify(incorrect));
  const drift = spawnSync(process.execPath,[verify],{cwd:temp,encoding:'utf8',timeout:20000});
  assert.notEqual(drift.status,0);
  assert.match(drift.stderr,/theme SDK catalog drift/);
  fs.writeFileSync(sourcePath,source);
  const project = path.join(temp,'my-workspace');
  assert.equal(JSON.parse(command(cli,'init',project,'theme-workspace')).sdk,'1.1.0');
  assert.match(fs.readFileSync(path.join(project,'.whale-dev/whale.d.ts'),'utf8'), /importLocal/);
  const catalog = require(path.join(project,'.whale-dev/catalog.json'));
  assert.deepEqual(catalog,{...require(path.join(installed,'assets/theme-dev/catalog.json')),
    labels:require(path.join(installed,'assets/theme-dev/action-labels.json'))});
  assert.equal(new Set(catalog.features.map(f=>f.page)).size,11);
  assert.equal(catalog.features.length,54);
  assert.equal(catalog.features.reduce((count,f)=>count+f.actions.length,0),290);
  const actions = id => catalog.features.find(feature => feature.id === id).actions;
  assert.deepEqual(actions('themes.installed'), ['refresh', 'apply', 'restore', 'startup']);
  assert.ok(!actions('plugins.themes').some(action => ['toggle', 'toggleItem'].includes(action)));
  for (const action of ['installFromMarket', 'rollback', 'uninstall']) assert.ok(actions('plugins.themes').includes(action));
  assert.ok(actions('stickers.gallery').includes('recent'));
  assert.ok(catalog.permissions.includes('stickers.preview'));
  assert.equal(Object.values(catalog.pageFields).flatMap(f=>f.fields).length,39);
  assert.equal(catalog.fields.length,78);
  assert.match(command(cli,'theme','list','仅分享提示词'),/persona\.presets#exportPrompt/);
  const describe = JSON.parse(command(cli,'theme','inspect','reminders.diary'));
  assert.equal(describe.pageFields.write,'reminders.settings.write');
  assert.ok(describe.actions.some(a=>a.method==='pages.execute'));
  assert.ok(describe.actions.some(a=>a.method==='features.run'));
  assert.equal(catalog.fields.filter(f=>f.direct).length,32);
  assert.ok(catalog.fields.some(f=>f.direct && f.path==='deepseek.temperature'));
  const dialogCatalog=JSON.parse(command(cli,'theme','dialogs'));
  assert.deepEqual(dialogCatalog,catalog.dialogStyle);
  const types=fs.readFileSync(path.join(project,'.whale-dev/whale.d.ts'),'utf8');
  assert.match(types,/catalog\(\): Promise<WhaleDialogCatalog>/);
  assert.match(types,/resolve\(options: WhaleDialogPreferences/);
  const mock=fs.readFileSync(path.join(project,'.whale-dev/mock-sdk.js'),'utf8');
  assert.ok(mock.includes("method==='dialogs.catalog'"));
  assert.deepEqual(JSON.parse(command(cli,'theme','dialogs','button')),dialogCatalog.button);
  assert.ok(JSON.parse(command(cli,'theme','dialogs','routes')).includes('pluginDisclaimer'));
  for (const name of ['color','dialog','minimal','light','full','partial','startup','workspace','selfdraw','whalehaus']) {
    const sample = path.join(temp,'example-'+name);
    if(['selfdraw','whalehaus','startup','dialog'].includes(name)) command(cli,'init',sample,'theme-'+name);
    else command(dev,'init',sample,name);
    assert.ok(fs.existsSync(path.join(sample,'.whale-dev/theme-self-draw.md')));
    command(cli,'market-check',sample);
    const output=path.join(temp,'check-'+name+'.zip');
    command(cli,'pack',sample,'--out',output);
    command(cli,'validate',output);
    const pack=readZip(fs.readFileSync(output));
    if (name==='selfdraw' || name==='whalehaus') {
      const portable = require(path.join(sample,'.whale-dev/theme-dev.js'));
      for (const {id} of catalog.features) {
        const {edit,shared} = portable.locateFeature(sample,id);
        for (const relative of [edit,...shared]) assert.ok(pack[relative],relative);
      }
      assert.ok(!pack['README.md']);
      assert.ok(fs.existsSync(path.join(sample,'README.md')));
    }
    assert.ok(!Object.keys(pack).some(f=>f.startsWith('.whale-dev')));
    assert.deepEqual(Object.keys(pack).sort(),
      ['plugin.json','theme.json',...themeAssets(JSON.parse(pack['theme.json'].toString()))].sort());
  }
  const isolated = path.join(temp,'moved','my-workspace');
  fs.cpSync(project,isolated,{recursive:true});
  const local = path.join(isolated,'.whale-dev/theme-dev.js');
  const bundle = path.join(temp,'moved.zip');
  command(local,'pack',isolated,bundle);
  assert.equal(JSON.parse(command(cli,'validate',bundle)).kind,'theme');
  const server = require(local).previewServer(isolated);
  try {
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const base = 'http://127.0.0.1:'+server.address().port;
    assert.match(await (await fetch(base)).text(),/data-whale-slot/);
    assert.equal((await fetch(base+'/.whale-dev/catalog.json')).status,404);
    const js = await (await fetch(base+'/__whale/mock.js')).text();
    const window={dispatchEvent(){},addEventListener(){},removeEventListener(){}};
    require('node:vm').runInNewContext(js,{window,CustomEvent:class{},
      setTimeout,clearTimeout,requestAnimationFrame:()=>1,cancelAnimationFrame(){}});
    assert.equal(typeof window.whale.features.animate,'function');
    assert.equal(typeof window.whale.theme.presented,'function');
    assert.equal(typeof window.whale.features.prepare,'function');
    assert.equal(typeof window.whale.features.profile,'function');
    assert.equal(typeof window.whale.pages.describe,'function');
    assert.equal(typeof window.whale.render.createStage,'function');
    assert.equal(typeof window.whale.performance.getMetrics,'function');
    const profile=await window.whale.features.profile(250);
    assert.equal(profile.mock,true);
    assert.equal(profile.frames,0);
    const typing=fs.readFileSync(path.join(isolated,'.whale-dev/whale.d.ts'),'utf8');
    for (const name of ['WhalePanelMotion','WhalePanelProfile','prepare?','profile?']) assert.ok(typing.includes(name));
    assert.equal((await window.whale.ready()).sdkVersion,catalog.sdk);
    assert.equal(typeof window.whale.features.bind,'function');
    assert.equal((await window.whale.features.list()).length,catalog.features.length);
    await assert.rejects(window.whale.settings.readFields(['deepseek.temperature']),{code:'PERMISSION_DENIED'});
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
});
console.log('HTML theme author packaging tests passed');
