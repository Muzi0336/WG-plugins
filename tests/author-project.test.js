'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const skill = path.resolve(__dirname, '../scripts/skills/whale-plugin-author');
const author = path.join(skill, 'scripts/author.js');
const { main } = require(author);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-author-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(args, { file = author, fail = false, cwd } = {}) {
  const result = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', cwd, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, fail ? 1 : 0, result.stderr + result.stdout);
  return fail ? result.stderr : JSON.parse(result.stdout);
}

test('doctor checks the Python actually selected by verify, without requiring a C compiler', t => {
  const result = spawnSync(process.execPath,[author,'doctor'],{
    env:{...process.env,PYTHON:path.join(workspace(t),'missing-python')},encoding:'utf8',
  });
  const report = JSON.parse(result.stdout);
  assert.equal(report.tools.python,false);
  assert.equal(report.wasmReady,true);
  assert.equal(report.verifyReady,false);
  assert.equal(result.status,1);
  assert.match(report.note,/PYTHON/);
  assert.equal(cli(['doctor']).verifyReady,true);
});

test('numeric templates identify one actual source and matching compiler', t => {
  const temp = workspace(t);
  for (const level of ['1', '2', '3']) {
    const js = path.join(temp, 'default-' + level), c = path.join(temp, 'native-' + level);
    const a = main(['init', js, level]);
    assert.equal(a.edit, 'build.js');
    assert.equal(fs.existsSync(path.join(js, 'plugin.c')), false);
    assert.equal(fs.existsSync(path.join(js, 'build-c.js')), false);
    assert.doesNotMatch(fs.readFileSync(path.join(js, 'README.md'), 'utf8'), /build-c\.js/);
    const b = main(['init', c, level, '--source', 'c', '--category', 'utilities']);
    assert.equal(b.edit, 'plugin.c');
    assert.match(b.next, /node build-c\.js/);
    assert.equal(read(path.join(c, 'market.json')).category, 'utilities');
    assert.equal(fs.existsSync(path.join(c, 'build.js')), false);
    assert.equal(fs.existsSync(path.join(c, 'wasm-builder.js')), false);
    assert.equal(fs.existsSync(path.join(c, 'plugin.c')), true);
    assert.doesNotMatch(fs.readFileSync(path.join(c, 'README.md'), 'utf8'), /node build\.js/);
  }
  const dest = path.join(temp, 'bad-source');
  for (const args of [['4', '--source', 'c'], ['2', '--source', 'other'], ['agent-tool', '--source', 'c'],
    ['theme', '--source', 'c'], ['1', '--source', 'c', '--source', 'js']]) {
    assert.throws(() => main(['init', dest, ...args]));
    assert.equal(fs.existsSync(dest), false);
  }
});

const { compileRestricted, executeRestricted } = require(path.join(skill, 'scripts/lib/unifiedWasm'));
const { readZip } = require(path.join(skill, 'scripts/lib/host-cli'));
const message = text => ({ platform: 'wechat', chatType: 'private', chatId: 'sample', senderId: 'sender', text });
const gate = text => ({ message: message(text), localWechat: false });

function invoke(dir, input, settings = {}) {
  const manifest = read(path.join(dir, 'plugin.json'));
  const bytes = fs.readFileSync(path.join(dir, manifest.entry));
  const module = compileRestricted(bytes, manifest.level);
  return executeRestricted(module, manifest.level, Object.keys(manifest.provides)[0], input, settings);
}

test('create → edit one business file → build → package the changed bytes, no stale ZIP', t => {
  const temp = workspace(t), dir = path.join(temp, 'title-tool');
  const made = cli(['create', dir, 'text-tool', '--category', 'media']);
  assert.equal(made.edit, 'src/main.json');
  assert.equal(made.level, 2);
  assert.equal(read(path.join(dir, 'market.json')).category, 'media');
  assert.equal(invoke(dir, ' \t 你好 🌊\n　'), '你好 🌊\n　');
  const source = path.join(dir, made.edit);
  const before = fs.readFileSync(path.join(dir, 'plugin.wasm'));
  const out = path.join(temp, 'result.zip');
  write(source, { ...read(source), prefix: '「', suffix: '」' });
  assert.match(cli(['pack', dir, '--out', out], {fail:true}), /src\/main.json.*build/);
  assert.equal(fs.existsSync(out), false);
  cli(['build', dir]);
  assert.equal(invoke(dir, '  新标题 \n'), '「新标题」');
  cli(['pack', dir, '--out', out]);
  const entries = readZip(fs.readFileSync(out));
  assert.deepEqual(Object.keys(entries).sort(), ['plugin.json', 'plugin.wasm']);
  assert.notDeepEqual(entries['plugin.wasm'], before);
  assert.deepEqual(entries['plugin.wasm'], fs.readFileSync(path.join(dir, 'plugin.wasm')));
  write(source, { ...read(source), prefx: 'typo' });
  assert.match(cli(['build', dir], {fail:true}), /src\/main.json.*prefx/);
  assert.deepEqual(entries['plugin.wasm'], fs.readFileSync(path.join(dir, 'plugin.wasm')));
});

test('gate only matches message.text, honours empty settings and JSON string boundaries', t => {
  const dir = path.join(workspace(t), 'quiet');
  const result = main(['create', dir, 'reply-gate']);
  assert.equal(result.level, 3);
  assert.deepEqual(read(path.join(dir, 'plugin.json')).calls, []);
  const run = (text, keywords) => invoke(dir, gate(text), keywords === undefined ? {} : {keywords}).action;
  assert.equal(run('今天免回复'), 'skip');
  assert.equal(run('今天免回复', []), 'pass');
  assert.equal(run('今天免回复', ['另一个']), 'pass');
  assert.equal(run('不用答', ['不用答']), 'skip');
  assert.equal(run('☃💡\\n', ['\n']), 'pass');
  assert.equal(run('\n', ['n']), 'pass');
  assert.equal(run('x"\\\n💡y', ['"\\\n💡']), 'skip');
  assert.equal(run('x\u0000', ['0000']), 'pass');
  assert.equal(run('x\u0000', ['\u0000']), 'skip');
  const spoof = { state: { message: { text: '免回复' }, text: '免回复' }, ...gate('普通消息') };
  spoof.message.senderName = '免回复';
  assert.equal(invoke(dir, spoof).action, 'pass');
  const source = path.join(dir, result.edit);
  write(source, { keywords: ['叫我'], onMatch: 'wake' });
  main(['build', dir]);
  assert.equal(run('叫我'), 'wake');
  assert.equal(run('免回复'), 'pass');
});

test('integer, local agent and chat enhancements use restricted ABI, preserve quoted data and bounds', t => {
  const temp = workspace(t);
  const make = (purpose, level) => {
    const dir = path.join(temp, purpose);
    assert.equal(main(['create', dir, purpose]).level, level);
    return dir;
  };
  const count = make('integer-tool', 1);
  assert.equal(invoke(count, 'A中🌊\0'), 4);
  write(path.join(count, 'src/main.json'), { unit: 'bytes' });
  main(['build', count]);
  assert.equal(invoke(count, 'A中🌊'), 8);
  const agent = make('agent-tool', 2);
  write(path.join(agent, 'src/main.json'), { answers: { '查"詢': '值\n1' }, fallback: '无' });
  main(['build', agent]);
  assert.deepEqual(invoke(agent, { tool:'lookup', args:{ key:'查"詢' } }), { text:'值\n1' });
  assert.deepEqual(invoke(agent, { tool:'lookup', args:{ key:'查' } }), { text:'无' });
  for (const kind of ['prompt-enhancer', 'reply-enhancer', 'before-send']) {
    const dir = make(kind, 3), field = kind === 'prompt-enhancer' ? 'system' : 'text';
    const input = { message:message('不是这一段'), [field]:'“🌊”\n"\\' };
    if (kind === 'reply-enhancer') input.system = '无授权';
    assert.deepEqual(invoke(dir, input, { prefix:'开\n', suffix:'\t尾' }), { [field]:'开\n'+input[field]+'\t尾' });
    input[field] = '字'.repeat(field === 'system' ? 64000 : 16000);
    assert.deepEqual(invoke(dir, input, { prefix:'前缀' }), { [field]:input[field] });
  }
});

test('each purpose works as a movable project with editable cases and an exact ZIP', t => {
  const temp = workspace(t);
  const catalog = cli(['templates']).plugins;
  const expected = { 'integer-tool':1, 'text-tool':2, 'reply-gate':3, 'prompt-enhancer':3,
    'reply-enhancer':3, 'before-send':3, 'agent-tool':2, 'host-tool':4, 'scheduled-task':4,
    'http-tool':4, 'agent-tool-node':4 };
  assert.deepEqual(Object.fromEntries(catalog.map(d => [d.purpose,d.level])), expected);
  for (const d of catalog) {
    const dir = path.join(temp, '中文 空格', d.purpose), out = path.join(temp, d.purpose+'.zip');
    const created = main(['create', dir, d.purpose]);
    const file = path.join(dir, 'dev.js');
    const args = d.level === 4 ? ['--trusted'] : [];
    assert.equal(created.fullSystemPermissions, d.level === 4);
    if (d.level === 4) assert.match(cli(['verify', '--out',out], {file,fail:true}), /--trusted/);
    const result = cli(['verify', ...args, '--out',out], {file, cwd:temp});
    assert.equal(result.market.ok, true);
    assert.equal(result.executed, true);
    assert.equal(result.installed, false);
    assert.equal(result.cases.length, read(path.join(dir, created.tests)).length);
    assert.ok(result.cases.some(c => c.executed && c.passed));
    assert.equal(result.sha256, require('node:crypto').createHash('sha256').update(fs.readFileSync(out)).digest('hex'));
    const entries = readZip(fs.readFileSync(out));
    const manifest = read(path.join(dir,'plugin.json'));
    assert.equal(manifest.level, expected[d.purpose]);
    assert.deepEqual(Object.keys(entries).sort(), ['plugin.json', manifest.entry].sort());
    assert.equal(result.entrySha256, require('node:crypto').createHash('sha256').update(entries[manifest.entry]).digest('hex'));
    assert.match(cli(['verify',...args,'--out',out],{file,fail:true}),/已存在|exists|EEXIST/);
  }
});

test('a changed answer must fail verification until author updates expected behaviour', t => {
  const temp = workspace(t), dir = path.join(temp,'edit-gate'), out = path.join(temp,'gate.zip');
  const made = main(['create',dir,'reply-gate']);
  const source = path.join(dir,made.edit), casesFile = path.join(dir,made.tests);
  const original = fs.readFileSync(casesFile);
  write(source, { keywords:['合成词'], onMatch:'skip' });
  assert.match(cli(['verify',dir,'--out',out],{fail:true}),/cases\.json.*1.*expected/);
  assert.deepEqual(fs.readFileSync(casesFile), original);
  assert.equal(fs.existsSync(out),false);
  const cases = read(casesFile);
  cases[0].input.message.text = '合成词';
  write(casesFile,cases);
  const verified = cli(['verify',dir,'--out',out]);
  assert.equal(verified.cases[4].executed,false);
  assert.equal(verified.cases[4].expectedError,'invalid_settings');
  assert.match(cli(['simulate',out,'--cases',casesFile],{fail:true}),/--trusted/);
  const again = cli(['simulate',out,'--trusted','--cases',casesFile]);
  assert.equal(again.entrySha256,verified.entrySha256);
  assert.equal(again.sha256,verified.sha256);
  assert.doesNotMatch(JSON.stringify(again),/合成词/);
});

test('static operations never execute Node. Trusted simulation checks every host call and mock request', t => {
  const temp = workspace(t), dir = path.join(temp,'fake-http');
  main(['create',dir,'http-tool']);
  const file = path.join(dir,'plugin.js');
  const code = fs.readFileSync(file,'utf8');
  fs.writeFileSync(file,"throw Error('private-field');\n"+code);
  for (const cmd of ['test','validate','trial','market-check','inspect','diagnose']) {
    assert.equal(main([cmd,dir]).executed,false);
  }
  assert.equal(main(['pack',dir,'--out',path.join(temp,'static.zip')]).ok,true);
  assert.match(cli(['simulate',dir],{fail:true}),/--trusted/);
  const failed = cli(['simulate',dir,'--trusted'],{fail:true});
  assert.doesNotMatch(failed,/private-field/);
  assert.match(failed,/plugin\.js/);
  fs.writeFileSync(file,code.replace('example.invalid','network.invalid'));
  assert.match(cli(['simulate',dir,'--trusted'],{fail:true}),/http/);
  const hostDir = path.join(temp,'host-read');
  main(['create',hostDir,'host-tool']);
  fs.writeFileSync(path.join(hostDir,'plugin.js'), codeForUndeclared());
  function codeForUndeclared() {
    return "exports.providers={'tool.run@1': async (input,{host})=>host.call('other@1',{})};";
  }
  assert.match(cli(['simulate',hostDir,'--trusted'],{fail:true}),/calls/);
});

test('author locators expose editable settings, grants, interfaces, package and diagnostic paths', t => {
  const temp = workspace(t);
  const dir = path.join(temp,'quiet-gate');
  main(['create',dir,'reply-gate']);
  const settings = main(['locate',dir,'settings.keywords']);
  assert.equal(settings.edit,'plugin.json');
  assert.equal(settings.field,'settingsSchema.properties.keywords');
  assert.equal(settings.consumer,'src/main.json');
  assert.equal(main(['locate',dir,'chat.pre_reply@1']).inputSchema,'chat.pre_reply.input@1');
  assert.equal(main(['locate',dir,'tests']).edit,'tests/cases.json');
  assert.equal(main(['inspect',dir]).chatConsentRequired,true);
  const out = path.join(temp,'read.zip');
  main(['pack',dir,'--out',out]);
  const info = main(['inspect',out]);
  assert.equal(info.edit,null);
  assert.equal(info.executed,false);
  assert.throws(() => main(['locate',dir,'settings.unknown']),/keywords/);
  fs.writeFileSync(path.join(dir,'src/main.json'),'{"keywords":[],"keywords":["conflict"]}');
  const result = main(['diagnose',dir]);
  assert.equal(result.ok,false);
  assert.equal(result.issues[0].file,'src/main.json');
  assert.match(result.issues[0].message,/重复键/);
  assert.ok(result.issues[0].action);
  const agentDir = path.join(temp,'network-agent');
  assert.deepEqual(main(['create',agentDir,'agent-tool-node']).settings,[]);
  assert.deepEqual(main(['inspect',agentDir]).settings,[]);
  assert.equal(main(['locate',agentDir,'settings.allowAgentQueries']).edit,null);
  assert.equal(main(['locate',agentDir,'agentTools.lookup']).consumer,'plugin.js');
  assert.ok(main(['simulate',agentDir,'--trusted']).cases.every(c => c.executed && c.httpRequests === 1));
  const hostDir = path.join(temp,'host-query');
  main(['create',hostDir,'host-tool']);
  assert.equal(main(['locate',hostDir,'status.read@1']).field,'calls');
});

test('a reviewed single-file Agent can read an offline fetch response as a stream', t => {
  const dir = path.join(workspace(t),'stream-lookup');
  main(['create',dir,'agent-tool-node']);
  const file = path.join(dir,'plugin.js');
  const source = fs.readFileSync(file,'utf8').replace('const data = await response.json();',[
    "if (!response.headers.get('content-type')?.includes('application/json')) throw Error('content-type');",
    "    const reader = response.body.getReader();",
    "    const data = JSON.parse(new TextDecoder().decode((await reader.read()).value));",
  ].join('\n'));
  fs.writeFileSync(file,source);
  const report = main(['simulate',dir,'--trusted']);
  assert.equal(report.cases[0].httpRequests,1);
  assert.equal(report.cases[0].passed,true);
});

test('theme and sticker projects have the same static inspection, location and verification commands', t => {
  const temp = workspace(t);
  const theme = path.join(temp,'glass'), out = path.join(temp,'theme.zip');
  assert.equal(main(['create',theme,'theme-whalehaus']).kind,'theme');
  const location = main(['locate',theme,'diagnostics.checks']);
  assert.equal(location.edit,'ui/pages/diagnostics.js');
  assert.equal(location.start.method,'runtime.start');
  const workbench = main(['locate',theme,'status.overview']);
  assert.equal(workbench.edit,'ui/pages/status.js');
  assert.equal(workbench.homeButton.selector,'#power');
  assert.equal(workbench.homeButton.edit,'ui/index.html');
  assert.equal(workbench.homeButton.handler,'ui/app.js');
  assert.equal(location.homeButton,undefined);
  assert.equal(workbench.start.declared,true);
  const search = spawnSync(process.execPath,[author,'theme','list','启动鲸鲸'],{encoding:'utf8'});
  assert.equal(search.status,0);
  assert.match(search.stdout,/^status\.overview\t/m);
  assert.match(search.stdout,/^diagnostics\.checks\t/m);
  assert.ok(location.shared.includes('ui/runtime.js'));
  assert.ok(main(['inspect',theme]).permissions.includes('runtime.control'));
  const result = main(['verify',theme,'--out',out]);
  assert.equal(result.executed,false);
  assert.equal(result.market.ok,true);
  assert.equal(main(['diagnose',out]).sha256,result.sha256);
  assert.throws(() => main(['simulate',theme]),/可见.*窗口/);
  const pack = path.join(temp,'my-stickers');
  assert.equal(main(['create',pack,'sticker-pack']).edit,'project.json');
  assert.equal(main(['inspect',pack]).imageCount,0);
  assert.equal(main(['locate',pack,'images']).edit,'project.json');
  assert.equal(main(['diagnose',pack]).issues[0].file,'project.json');
  const file = path.join(pack,'project.json');
  const project = read(file);
  project.images.push({ file:'sample.png',summary:'样例图',meaning:'测试用' });
  write(file,project);
  fs.writeFileSync(path.join(pack,'sample.png'),Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGPQzzwBAAIrAWEvhsTBAAAAAElFTkSuQmCC','base64'));
  const zip = path.join(temp,'my-stickers-1.0.0.zip');
  assert.throws(() => main(['verify',pack,'--out',path.join(temp,'wrong.zip')]),/my-stickers-1.0.0/);
  assert.equal(main(['diagnose',pack]).ok,true);
  assert.equal(fs.existsSync(zip),false);
  const ready = main(['verify',pack,'--out',zip]);
  assert.equal(ready.imageCount,1);
  assert.equal(ready.executed,false);
  assert.equal(main(['sticker-check',zip]).sha256,ready.sha256);
  assert.equal(main(['inspect',zip]).kind,'sticker-pack');
});

test('legacy builders are opt-in. A mismatch cannot overwrite the author entry or emit a ZIP', t => {
  const temp = workspace(t), dir = path.join(temp,'legacy');
  const out = path.join(temp,'legacy.zip');
  main(['init',dir,'2']);
  fs.copyFileSync(path.join(skill,'assets/templates/2/plugin.c'),path.join(dir,'plugin.c'));
  fs.copyFileSync(path.join(skill,'assets/templates/2/build-c.js'),path.join(dir,'build-c.js'));
  assert.equal(main(['inspect',dir]).edit,null);
  assert.match(main(['diagnose',dir]).issues[0].message,/--source/);
  assert.match(cli(['verify',dir,'--trusted'],{fail:true}),/--source/);
  assert.match(cli(['verify',dir,'--source','js'],{fail:true}),/--trusted/);
  assert.equal(fs.existsSync(path.join(dir,'plugin.wasm')),false);
  const ready = cli(['verify',dir,'--trusted','--source','js']);
  assert.equal(ready.buildSource,'build.js');
  const entry = path.join(dir,'plugin.wasm'), original = fs.readFileSync(entry);
  fs.writeFileSync(path.join(dir,'build.js'),[
    "const {compile} = require('./wasm-builder');",
    "require('node:fs').writeFileSync(__dirname+'/plugin.wasm',compile(2,[0x41,0]));",
  ].join('\n'));
  assert.match(cli(['verify',dir,'--trusted','--source','js','--out',out],{fail:true}),/plugin\.wasm.*build\.js/);
  assert.deepEqual(fs.readFileSync(entry),original);
  assert.equal(fs.existsSync(out),false);
});

test('managed rules do not execute a project build script or replace manually changed bytes', t => {
  const temp = workspace(t), dir = path.join(temp,'managed'), out = path.join(temp,'bad.zip');
  main(['create',dir,'integer-tool']);
  fs.writeFileSync(path.join(dir,'build.js'),"throw new Error('unexpected builder');");
  assert.equal(main(['verify',dir]).ok,true);
  assert.throws(() => main(['verify',dir,'--source','js','--trusted']),/source|规则/);
  const entry = path.join(dir,'plugin.wasm');
  fs.writeFileSync(entry,'saved by another tool');
  assert.throws(() => main(['verify',dir,'--out',out]),/另存/);
  assert.equal(fs.readFileSync(entry,'utf8'),'saved by another tool');
  assert.equal(fs.existsSync(out),false);
  assert.throws(() => main(['create',dir,'text-tool']),/exists/);
  assert.equal(main(['diagnose',dir]).ok,false);
});
