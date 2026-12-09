'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const [sourceRoot, ffmpegDir, requestedMode] = process.argv.slice(2);
const wavMode = requestedMode === 'wav';
if (!sourceRoot || !ffmpegDir) throw Error('用法：node test.js <4.3.0 源码目录> <FFmpeg 目录>');
const services = path.resolve(sourceRoot, 'src', 'services');
const { UnifiedPluginRuntime } = require(path.join(services, 'unifiedPluginRuntime'));
const { resolveCoverArtifact } = require(path.join(services, 'coverArtifact'));
const { matchesSchema } = require(path.join(services, 'capabilitySchema'));
const registry = require(path.join(services, 'pluginProtocolRegistry.json'));
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'breezeblue-test-'));
const originalDirectory = process.cwd();
const owner = 'test-owner';
const self = 'test-bot';
const clock = Date.parse('2026-01-02T08:00:00Z');
const coverId = 'cafe0001';
const order = {
  id: coverId, status: 'ready', hasAudio: true, fullTrack: true, durationSec: 154,
  song: 'Synthetic', audioPath: 'work/cafe0001/cover.wav', chatType: 'private',
  group: { id: owner, name: 'Fixture Owner' }, wxid: owner,
};

function write(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function hash(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function wave(seconds) {
  const size = 16000 * seconds;
  const audio = Buffer.alloc(size + 44);
  audio.write('RIFF');
  audio.writeUInt32LE(size + 36, 4);
  audio.write('WAVEfmt ', 8);
  audio.writeUInt32LE(16, 16);
  audio.writeUInt16LE(1, 20);
  audio.writeUInt16LE(1, 22);
  audio.writeUInt32LE(8000, 24);
  audio.writeUInt32LE(16000, 28);
  audio.writeUInt16LE(2, 32);
  audio.writeUInt16LE(16, 34);
  audio.write('data', 36);
  audio.writeUInt32LE(size, 40);
  return audio;
}

function loadFixture(manifest) {
  const root = path.join(temporary, 'runtime');
  const install = path.join(root, 'plugins', manifest.id);
  const entry = fs.readFileSync(path.join(__dirname, 'plugin.js'));
  const manifestBytes = Buffer.from(JSON.stringify(manifest));
  write(path.join(install, 'plugin.js'), entry);
  write(path.join(install, 'plugin.json'), manifestBytes);
  fs.mkdirSync(path.join(install, 'data'), { recursive: true });
  write(path.join(install, 'grant.json'), JSON.stringify({
    enabled: true, epoch: crypto.randomUUID(), packageHash: hash(entry), manifestHash: hash(manifestBytes),
    entryHash: hash(entry), level: manifest.level, fullAccess: true, nodeFullConfirmed: true, chatConfirmed: false,
    approvedDataAccess: [], settings: {}, approvedCalls: manifest.calls, approvedProviders: Object.keys(manifest.provides),
  }));
  assert.ok(new UnifiedPluginRuntime({ dataDir: root }).read(manifest.id), '与清单能力匹配的宿主应识别此插件');
  process.chdir(path.join(install, 'data'));
  return require(path.join(install, 'plugin.js'));
}

async function exercise() {
  const manifest = require('./plugin.json');
  if (wavMode) manifest.calls = [...manifest.calls, 'message.sendCoverFile@1'];
  assert.deepEqual(manifest.dataAccess ?? [], []);
  assert.equal(manifest.calls.includes('message.sendCoverFile@1'), wavMode);
  const plugin = loadFixture(manifest);
  assert.deepEqual(Object.keys(plugin.providers).sort(), Object.keys(manifest.provides).sort());

  const dataDir = path.join(temporary, 'covers');
  const originalAudio = path.join(dataDir, order.audioPath);
  const orderFile = path.join(dataDir, 'orders', coverId + '.json');
  const audio = wave(order.durationSec);
  write(originalAudio, audio);
  write(orderFile, JSON.stringify(order));

  const coverCli = path.join(temporary, 'local-fixture-cli.cjs');
  write(coverCli, 'console.log(' + JSON.stringify(JSON.stringify({ ok: true, orders: [order] })) + ');\n');
  const settings = { dataDir, coverCli, ffmpeg: path.resolve(ffmpegDir), autoRender: true };
  const opts = {
    proactiveRecipientIds: [owner], proactiveLibrary: false, proactiveLiked: false,
    proactiveIdleMinutes: 5, proactiveDailyMax: 2, proactiveCooldownMinutes: 30,
    proactiveQuietStart: '00:00', proactiveQuietEnd: '00:01',
  };
  const calls = [];
  const schemaFailures = [];
  const output = {
    'persona.read@1': { ownerName: '测试主人', master: { wxids: [owner] } },
    'wechat.status@1': { bridge: { online: true, uia: true, accountGuard: true,
      accountOk: true, account: 'fixture-directory', accountWxid: self } },
    'contacts.list@1': { account: self, items: [{ wxid: owner, name: 'Fixture Owner', isGroup: false }] },
    'care.context@1': { whitelist: [], timezone: 'Asia/Shanghai' },
    'plugins.status@1': { items: [] },
    'memory.recent@1': { messages: [{ ts: clock - 3600000 }] },
    'message.sendCover@1': { id: 'fixture-receipt', status: 'queued' },
    'message.sendCoverFile@1': { id: 'fixture-wav', status: 'queued' },
    'message.status@1': { confirmed: false, status: 'unconfirmed' },
  };
  const host = {
    async call(name, input) {
      calls.push({ name, input });
      const schema = registry.calls[name]?.inputSchema;
      if (!manifest.calls.includes(name) || !schema || !matchesSchema(input, registry.schemas[schema])) {
        schemaFailures.push(name);
        throw new Error('宿主参数校验失败');
      }
      return output[name];
    },
  };
  const sentAudio = () => calls.filter(call => call.name.startsWith('message.sendCover'));
  const list = async () => ({ orders: [order] });

  await plugin.runProactiveCover(host, settings, { ...opts, proactiveRecipientIds: [] }, clock, list);
  assert.equal(sentAudio().length, 0);
  await plugin.runProactiveCover(host, settings, { ...opts, proactiveDryRun: true }, clock, list);
  assert.ok(calls.some(call => call.name === 'memory.recent@1'));
  assert.equal(sentAudio().length, 0);
  assert.equal(fs.existsSync(path.join(process.cwd(), 'proactive-v2.json')), false);

  await plugin.runProactiveCover(host, settings, { ...opts, proactiveEnabled: false }, clock, list);
  assert.equal(sentAudio().length, 0, '显式关闭仍应停用闲时翻唱');

  const inbound = {
    text: '唱 Synthetic', chatId: owner, chatType: 'private', senderId: owner,
    senderName: 'Fixture Owner', chatTitle: 'Fixture Owner', platform: 'wechat',
  };
  const run = now => plugin.runProactiveCover(host, settings, opts, now, list);
  const sent = () => sentAudio().at(-1);
  const partDurations = prefix => fs.readdirSync(path.join(dataDir, 'orders'))
    .filter(name => name.startsWith(prefix))
    .map(name => JSON.parse(fs.readFileSync(path.join(dataDir, 'orders', name))).durationSec)
    .sort((a, b) => a - b);

  await run(clock);
  assert.equal(sentAudio().length, 1);
  assert.equal(sent().name, wavMode ? 'message.sendCoverFile@1' : 'message.sendCover@1');
  assert.equal(sent().input.chatId, owner);
  assert.deepEqual(calls.find(call => call.name === 'memory.recent@1').input,
    { chatId: owner, chatType: 'private', limit: 1 });
  const artifact = resolveCoverArtifact({ cover: { dataRoot: dataDir } }, sent().input.coverId,
    wavMode ? { longFile: true } : undefined);
  assert.ok(artifact.coverSha256);
  assert.equal(hash(fs.readFileSync(originalAudio)), hash(audio));
  assert.equal(fs.readFileSync(orderFile, 'utf8'), JSON.stringify(order));

  if (wavMode) {
    assert.equal(sent().input.coverId, coverId);
    output['message.status@1'] = { status:'done', confirmed:true };
    await run(clock + 1000);
  } else {
    assert.deepEqual(partDurations('voice-parts-'), [46, 54, 54]);
    await run(clock + 1000);
    await run(clock + 2000);
    assert.equal(sentAudio().length, 1, '未确认时等待，首段不重发');
    const message = { ...inbound, text:'继续翻唱 '+coverId };
    await plugin.providers['chat.pre_reply@1']({ message, localWechat:true }, { host, settings });
    await run(clock + 3000);
    assert.equal(sentAudio().length, 2, '绑定主人确认后继续下一段');
    assert.notEqual(sent().input.coverId, sentAudio()[0].input.coverId);
    output['message.status@1'] = { status:'done', confirmed:true };
    await run(clock + 4000);
    assert.equal(sentAudio().length, 3);
    await run(clock + 5000);
    assert.equal(new Set(sentAudio().map(row => row.input.coverId)).size, 3);
  }
  assert.ok(calls.some(row => row.name === 'message.send@1' && row.input.text === '我唱了《Synthetic》，测试主人觉得好听吗？'));

  for (const [seconds, durations] of [[54, []], [55, [1,54]], [120, [12,54,54]]]) {
    const id = 'bound-' + seconds;
    const sample = { ...order, id, durationSec:seconds, fullTrack:false, audioPath:'work/'+id+'/cover.wav' };
    write(path.join(dataDir,sample.audioPath), wave(seconds));
    write(path.join(dataDir,'orders',id+'.json'), JSON.stringify(sample));
    write(coverCli, 'console.log(' + JSON.stringify(JSON.stringify({ ok:true, orders:[sample] })) + ');\n');
    await plugin.providers['chat.pre_reply@1']({ message: { ...inbound, text:'唱 '+id }, localWechat:true }, {host,settings});
    assert.equal(sent().input.coverId === id, seconds === 54);
    if (seconds > 54) assert.deepEqual(partDurations(sent().input.coverId.replace(/-1$/, '')), durations);
  }
  write(coverCli, 'console.log(' + JSON.stringify(JSON.stringify({ ok:true, orders:[order] })) + ');\n');
  const status = await plugin.providers['tool.run@1']({ action: 'status' }, { host, settings });
  assert.deepEqual(status.orders.map(row => row.id), [coverId]);

  // 在隔离目录验收网易云收藏下载入口。这里使用模拟下载器和合成样音。
  const cookiePath = path.join(temporary, 'fixture-cookies.txt');
  const downloadMarker = path.join(temporary, 'fixture-download.txt');
  const renderMarker = path.join(temporary, 'fixture-render.txt');
  const runtime = path.join(temporary, 'cover-runtime');
  const cli = path.join(runtime, 'tools', 'cover.mjs');
  write(cookiePath, 'fixture only\n');
  write(path.join(runtime, 'tools', 'fetch_song.py'), [
    "const fs = require('node:fs');",
    "const a = process.argv.slice(2);",
    "if (!a.includes('--liked') || process.env.BREEZE_COOKIES !== " + JSON.stringify(cookiePath) + ") process.exit(1);",
    "const out = a[a.indexOf('--out')+1];",
    "fs.copyFileSync(" + JSON.stringify(originalAudio) + ", out);",
    "fs.writeFileSync(" + JSON.stringify(downloadMarker) + ", 'downloaded');",
    "console.log(JSON.stringify({ ok:true, path:out, title:'Fixture liked track' }));",
  ].join('\n'));
  write(cli, [
    "import fs from 'node:fs';",
    "const a=process.argv.slice(2);",
    "if(a[0]==='render') fs.writeFileSync(" + JSON.stringify(renderMarker) + ", String(a.includes('--full')));",
    "console.log(JSON.stringify(a[0]==='order' ? {ok:true,order:{id:'face0020',song:'Fixture liked track'}} : {ok:true,orders:[]}));",
  ].join('\n'));
  const downloadOptions = { ...opts, proactiveLiked:true, neteaseCookies:cookiePath };
  const downloadSettings = { ...settings, coverCli:cli, python:process.execPath };
  await plugin.runProactiveCover(host, downloadSettings, downloadOptions, clock + 3600000,
    async () => ({ orders:[] }));
  assert.equal(fs.readFileSync(downloadMarker,'utf8'), 'downloaded');
  const waitUntil = Date.now() + 5000;
  while (!fs.existsSync(renderMarker) && Date.now() < waitUntil) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  assert.equal(fs.readFileSync(renderMarker,'utf8'), 'true', '收藏下载后走整曲渲染');
  assert.deepEqual(schemaFailures, []);
}

exercise().then(() => {
  console.log('宿主加载、54/120 秒分段、闲时发送、回执防重和搭话均通过');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  process.chdir(originalDirectory);
  fs.rmSync(temporary, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 });
});
