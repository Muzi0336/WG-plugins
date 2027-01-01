'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync, execFileSync } = require('node:child_process');
const test = require('node:test');
const root = path.resolve(__dirname, '..');

const { collect } = require('../scripts/build-index');
const skill = 'scripts/skills/whale-plugin-author';
const cli = skill + '/scripts/author.js';
const { readZip } = require('../' + skill + '/scripts/lib/host-cli');

function run(cwd, args, expected = 0) {
  const result = spawnSync(process.execPath, args, {
    cwd, encoding: 'utf8', timeout: 60000,
    env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' },
  });
  assert.ifError(result.error);
  assert.equal(result.status, expected, result.stdout + '\n' + result.stderr);
  return result;
}

function market(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-submit-test-'));
  t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
  fs.cpSync(path.join(root, 'scripts'), path.join(temp, 'scripts'), { recursive: true });
  for (const name of ['validate.py', 'protocol.json']) {
    fs.copyFileSync(path.join(root, name), path.join(temp, name));
  }
  return temp;
}

for (const purpose of ['reply-gate', 'agent-tool-node']) {
  test('独立作者验收的 '+purpose+' 经投稿重打包后仍能按原用例运行', t => {
    const temp = market(t);
    const dir = 'plugins/'+purpose;
    run(temp,[cli,'create',dir,purpose]);
    const manifest = JSON.parse(fs.readFileSync(path.join(temp,dir,'plugin.json')));
    const out = 'checked.zip';
    const verify = JSON.parse(run(temp,[cli,'verify',dir,...(manifest.level===4 ? ['--trusted'] : []),'--out',out]).stdout);
    const git = args => execFileSync('git',args,{cwd:temp,stdio:'pipe'});
    git(['init','--quiet']);
    git(['add',dir]);
    git(['-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','fixture']);
    const submitted = run(temp,['scripts/submit.js',dir]);
    assert.match(submitted.stdout,/Validated 1 market entries/);
    const zip = 'packages/'+purpose+'-'+manifest.version+'.zip';
    const entries = readZip(fs.readFileSync(path.join(temp,zip)));
    assert.deepEqual(Object.keys(entries).sort(), ['plugin.json',manifest.entry].sort());
    assert.deepEqual(entries,readZip(fs.readFileSync(path.join(temp,out))));
    const replay = JSON.parse(run(temp,[cli,'simulate',zip,'--trusted','--cases',dir+'/tests/cases.json']).stdout);
    assert.equal(replay.entrySha256,verify.entrySha256);
    assert.deepEqual(replay.cases,verify.cases);
  });
}

test('缺少 Python 时投稿失败，不生成 ZIP，也不输出自检通过', t => {
  const temp = market(t);
  const project = 'plugins/missing-python';
  run(temp, [cli, 'init', project, '4']);
  const env = Object.fromEntries(Object.entries(process.env)
    .filter(([key]) => key.toLowerCase() !== 'path'));
  env.PATH = '';
  const result = spawnSync(process.execPath, ['scripts/submit.js', project], {
    cwd: temp, encoding: 'utf8', env, timeout: 60000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stdout + '\n' + result.stderr);
  assert.match(result.stderr, /缺少 Python/);
  assert.doesNotMatch(result.stdout, /本地自检通过|gh pr create/);
  assert.ok(!fs.existsSync(path.join(temp, 'packages', 'missing-python-1.0.0.zip')));
  assert.deepEqual(fs.readdirSync(temp).filter(name => /^index.*\.json$/.test(name)), []);
});

test('Python 校验失败时不输出投稿成功，已有包保持不变', t => {
  const temp = market(t);
  const project = 'plugins/rejected-validation';
  run(temp, [cli, 'init', project, '4']);
  fs.mkdirSync(path.join(temp, 'packages'));
  const previous = path.join(temp, 'packages', 'previous-1.0.0.zip');
  fs.writeFileSync(previous, 'previous immutable package');
  fs.writeFileSync(path.join(temp, 'validate.py'), 'import sys\nsys.exit(7)\n');
  const result = run(temp, ['scripts/submit.js', project], 1);
  assert.doesNotMatch(result.stdout, /本地自检通过|gh pr create/);
  assert.equal(fs.readFileSync(previous, 'utf8'), 'previous immutable package');
  assert.deepEqual(fs.readdirSync(temp).filter(name => /^index.*\.json$/.test(name)), []);
});

const themeFiles = {
  theme: ['background/mint.html'],
  'theme-partial': ['ui/status.html', 'ui/status.js'],
  'theme-full': ['ui/index.html', 'ui/app.js', 'ui/style.css'],
  'theme-workspace': ['ui/index.html', 'ui/app.js', 'ui/style.css'],
  'theme-color': [],
  'theme-dialog': [],
  'theme-selfdraw': ['ui/index.html', 'ui/app.js', 'ui/host.js', 'ui/style.css'],
  'theme-whalehaus': [],
  'theme-startup': ['ui/index.html', 'ui/orbit.gif', 'ui/orbit.mp4'],
};
for (const kind of ['1', '2', '3', '4', ...Object.keys(themeFiles)]) {
  test(`Skill 生成的 ${themeFiles[kind] ? kind : kind + ' 级插件'}通过市场投稿且两份 ZIP 内容一致`, t => {
    const temp = market(t);
    const id = 'skill-' + kind;
    const project = 'plugins/' + id;
    const source = path.join(temp, project);
    run(temp, [cli, 'init', project, kind]);
    if (['1', '2', '3'].includes(kind)) run(source, ['build.js']);
    const manifestFile = path.join(source, 'plugin.json');
    const before = fs.readFileSync(manifestFile);
    const manifest = JSON.parse(before);
    assert.equal(manifest.id, id);
    if (themeFiles[kind]) {
      assert.equal(manifest.kind, 'theme');
      assert.ok(!Object.hasOwn(manifest, 'level'));
      const theme = JSON.parse(fs.readFileSync(path.join(source, 'theme.json')));
      assert.equal(theme.id, id);
      assert.equal(theme.name, manifest.name);
      if (kind === 'theme-color') {
        assert.equal(theme.ui, undefined);
        assert.ok(theme.colors.accent);
      } else if (kind === 'theme-dialog') {
        assert.equal(manifest.minAppVersion, '4.10.0');
        assert.equal(theme.ui, undefined);
        assert.equal(theme.permissions, undefined);
        assert.equal(theme.dialog.confirm.icon, 'next');
        assert.equal(theme.dialog.byTitle['新建工作区'].cancel.text, '稍后');
      } else if (kind === 'theme') {
        assert.equal(theme.ui.surfaces, undefined);
        assert.equal(theme.background.html, 'background/mint.html');
      } else if (kind === 'theme-startup') {
        assert.equal(theme.ui.surfaces[0].page,'startup');
      } else if (kind === 'theme-partial') {
        assert.deepEqual(theme.ui.surfaces.map(s => s.pages), [['status']]);
      } else {
        assert.equal(theme.ui.layout, 'full');
        assert.equal(theme.ui.fallback, 'native');
      }
      if (['theme-workspace','theme-selfdraw','theme-whalehaus','theme-startup','theme-color','theme-dialog'].includes(kind)) {
        if (['theme-workspace','theme-selfdraw','theme-whalehaus'].includes(kind)) assert.ok(theme.permissions.includes('features.embed'));
        run(temp, [cli, 'test', project]);
      } else {
        run(source, ['test.js']);
      }
      run(temp, [cli, 'market-check', project]);
      run(temp, [cli, 'init', project + '-category', kind, '--category', 'memory'], 1);
    } else {
      assert.equal(manifest.level, Number(kind));
    }

    // 展示资料是可选项。用一个无说明文件的项目覆盖从投稿到目录生成的路径。
    const readme = path.join(source, 'README.md');
    if (kind === '4') {
      fs.rmSync(readme, { force: true });
      fs.rmSync(path.join(source, 'market.json'), { force: true });
    }
    const git = args => execFileSync('git', args, { cwd: temp, stdio: 'pipe' });
    git(['init', '--quiet']);
    git(['add', project]);
    git(['-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--quiet', '-m', 'fixture']);

    run(temp, [cli, 'pack', project, '--out', 'local.zip']);
    const result = run(temp, ['scripts/submit.js', project]);
    assert.match(result.stdout, /Validated 1 market entries/);
    const zip = path.join(temp, 'packages', `${id}-${manifest.version}.zip`);
    const [item] = collect(temp)['index-v5.json'];
    assert.deepEqual(item.manifest, manifest);
    assert.equal(item.package.path, `packages/${id}-${manifest.version}.zip`);
    if (fs.existsSync(readme)) assert.equal(item.display.readme.path, project + '/README.md');
    else assert.ok(!Object.hasOwn(item.display, 'readme'));
    const entries = readZip(fs.readFileSync(zip));
    assert.deepEqual(entries, readZip(fs.readFileSync(path.join(temp, 'local.zip'))));
    const files = ['plugin.json', manifest.entry];
    if (kind === 'theme-whalehaus') {
      // 从独立参考模板列举文件，防止两种打包方式同时漏掉某个页面。
      const template = path.join(root,skill,'assets/theme-dev/templates/whalehaus');
      const resources = fs.readdirSync(path.join(template,'ui'),{recursive:true})
        .filter(file => fs.statSync(path.join(template,'ui',file)).isFile())
        .map(file => 'ui/' + file.split(path.sep).join('/'));
      assert.ok(resources.includes('ui/pages/diagnostics.js'));
      files.push(...resources);
    } else if (themeFiles[kind]) files.push(...themeFiles[kind]);
    assert.deepEqual(Object.keys(entries).sort(), files.sort());
    for (const file of files) assert.deepEqual(entries[file], fs.readFileSync(path.join(source, file)));
    assert.deepEqual(fs.readFileSync(manifestFile), before);
    assert.deepEqual(fs.readdirSync(temp).filter(name => /^index.*\.json$/.test(name)), []);
  });
}

test('市场拒绝把 Node 项目改标为受限 Wasm，拒绝给主题加等级', t => {
  const temp = market(t);
  for (const kind of ['4', 'theme']) {
    const project = 'plugins/mismatch-' + kind;
    run(temp, [cli, 'init', project, kind]);
    const file = path.join(temp, project, 'plugin.json');
    const manifest = JSON.parse(fs.readFileSync(file));
    manifest.level = 2;
    fs.writeFileSync(file, JSON.stringify(manifest));
    const result = run(temp, ['scripts/submit.js', project], 1);
    assert.match(result.stderr, kind === 'theme' ? /主题清单不得包含 level/ : /wasm-restricted.*plugin\.wasm/);
    assert.ok(!fs.existsSync(path.join(temp, 'packages', manifest.id + '-' + manifest.version + '.zip')));
  }
});

test('四级插件资源预警覆盖作者工具和市场包，不输出源码、不改变验收结果', t => {
  const temp = market(t);
  const project = 'plugins/size-check';
  const entry = path.join(temp, project, 'plugin.js');
  run(temp, [cli, 'init', project, '4']);
  const inspect = (...args) => JSON.parse(run(temp, [cli, ...args]).stdout);
  assert.equal(inspect('test', project).warnings, undefined);
  const chunk = 'AA+/'.repeat(32 * 1024 - 1) + 'AA==';
  fs.writeFileSync(entry, `throw Error('不得执行');\nconst first='data:image/png;base64,${chunk}', second='${chunk}';\n`);
  const expected = inspect('test', project);
  assert.equal(expected.ok, true);
  assert.equal(expected.executed, false);
  assert.equal(expected.warnings?.length, 1);
  const [warning] = expected.warnings;
  assert.equal(warning.code, 'node_entry_memory');
  assert.equal(warning.entryBytes, fs.statSync(entry).size);
  assert.equal(warning.base64Bytes, 256 * 1024);
  assert.equal(warning.segments, 2);
  assert.ok(!JSON.stringify(warning).includes(chunk.slice(0, 32)));
  for (const args of [
    ['validate', project], ['market-check', project], ['pack', project, '--out', 'test.zip'],
    ['test', 'test.zip'], ['trial', 'test.zip'],
  ]) {
    const result = inspect(...args);
    assert.equal(result.ok, true);
    assert.deepEqual(result.warnings, expected.warnings);
  }
  const submission = run(temp, ['scripts/submit.js', project]);
  assert.match(submission.stdout, /Validated 1 market entries/);
  assert.ok(submission.stderr.includes(warning.message));
  assert.match(submission.stderr, /size-check/);
  assert.ok(!submission.stderr.includes(chunk.slice(0, 32)));
  const [item] = collect(temp)['index-v5.json'];
  assert.equal(item.warnings, undefined);
  assert.deepEqual(readZip(fs.readFileSync(path.join(temp, item.package.path)))['plugin.js'], fs.readFileSync(entry));

  run(temp, [cli, 'init', 'plugins/small-entry', '4']);
  const other = run(temp, ['scripts/submit.js', 'plugins/small-entry']);
  assert.ok(!other.stderr.includes(warning.message));
  const all = run(temp, ['scripts/build-index.js', '--out', 'build']);
  assert.ok(all.stderr.includes(warning.message));

  fs.writeFileSync(entry, ' '.repeat(1024 * 1024 - 2) + '0');
  assert.equal(inspect('test', project).warnings, undefined);
  fs.appendFileSync(entry, ';');
  const [large] = inspect('test', project).warnings;
  assert.equal(large.entryBytes, 1024 * 1024);
  assert.equal(large.base64Bytes, 0);
  assert.equal(large.segments, 0);
});
