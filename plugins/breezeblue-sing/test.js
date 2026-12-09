'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const [sourceRoot, ffmpegDir] = process.argv.slice(2);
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
  const manifestBytes = fs.readFileSync(path.join(__dirname, 'plugin.json'));
  write(path.join(install, 'plugin.js'), entry);
  write(path.join(install, 'plugin.json'), manifestBytes);
  fs.mkdirSync(path.join(install, 'data'), { recursive: true });
  write(path.join(install, 'grant.json'), JSON.stringify({
    enabled: true, epoch: crypto.randomUUID(), packageHash: hash(entry), manifestHash: hash(manifestBytes),
    entryHash: hash(entry), level: manifest.level, fullAccess: true, nodeFullConfirmed: true, chatConfirmed: false,
    approvedDataAccess: [], settings: {}, approvedCalls: manifest.calls, approvedProviders: Object.keys(manifest.provides),
  }));
  assert.ok(new UnifiedPluginRuntime({ dataDir: root }).read(manifest.id), '原版 4.3.0 应识别此插件');
  process.chdir(path.join(install, 'data'));
  return require(path.join(install, 'plugin.js'));
}

async function exercise() {
  const manifest = require('./plugin.json');
  assert.deepEqual(manifest.dataAccess ?? [], []);
  assert.equal(manifest.calls.includes('message.sendCoverFile@1'), false);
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
    proactiveEnabled: true, proactiveRecipientIds: [owner], proactiveLibrary: false, proactiveLiked: false,
    proactiveIdleMinutes: 5, proactiveDailyMax: 2, proactiveCooldownMinutes: 30,
    proactiveQuietStart: '00:00', proactiveQuietEnd: '00:01',
  };
  const calls = [];
  const schemaFailures = [];
  const output = {
    'persona.read@1': { master: { wxids: [owner] } },
    'wechat.status@1': { bridge: { online: true, uia: true, accountGuard: true,
      accountOk: true, account: 'fixture-directory', accountWxid: self } },
    'contacts.list@1': { account: self, items: [{ wxid: owner, name: 'Fixture Owner', isGroup: false }] },
    'care.context@1': { whitelist: [], timezone: 'Asia/Shanghai' },
    'plugins.status@1': { items: [] },
    'memory.recent@1': { messages: [{ ts: clock - 3600000 }] },
    'message.sendCover@1': { id: 'fixture-receipt', status: 'queued' },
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

  const inbound = {
    text: '唱 Synthetic', chatId: owner, chatType: 'private', senderId: owner,
    senderName: 'Fixture Owner', chatTitle: 'Fixture Owner', platform: 'wechat',
  };
  await plugin.providers['chat.pre_reply@1']({ message: inbound, localWechat: true }, { host, settings });
  assert.equal(sentAudio().length, 1, '手动重唱走原版语音接口');

  await plugin.runProactiveCover(host, settings, opts, clock, list);
  assert.equal(sentAudio().length, 2, '闲时选曲进入原版语音队列');
  const audioCall = sentAudio().at(-1);
  assert.equal(audioCall.name, 'message.sendCover@1');
  assert.equal(audioCall.input.chatId, owner);
  assert.equal(audioCall.input.coverId, sentAudio()[0].input.coverId);
  assert.deepEqual(calls.find(call => call.name === 'memory.recent@1').input,
    { chatId: owner, chatType: 'private', limit: 1 });
  const artifact = resolveCoverArtifact({ root: temporary, cover: { dataRoot: dataDir } }, audioCall.input.coverId);
  assert.ok(artifact.coverSha256);
  const clipBytes = fs.statSync(path.join(dataDir, artifact.coverArtifact)).size;
  assert.ok(clipBytes > 16000 * 53 && clipBytes < 16000 * 55 + 1024, '长曲生成约 54 秒语音预览');
  assert.equal(hash(fs.readFileSync(originalAudio)), hash(audio));
  assert.equal(fs.readFileSync(orderFile, 'utf8'), JSON.stringify(order));

  await plugin.runProactiveCover(host, settings, opts, clock + 1000, list);
  assert.ok(calls.some(call => call.name === 'message.status@1'));
  await plugin.runProactiveCover(host, settings, opts, clock + 3600000, list);
  assert.equal(sentAudio().length, 2, '不确定回执不会触发同一首歌重发');
  const status = await plugin.providers['tool.run@1']({ action: 'status' }, { host, settings });
  assert.deepEqual(status.orders.map(row => row.id), [coverId]);
  assert.deepEqual(schemaFailures, []);
}

exercise().then(() => {
  console.log('原版宿主加载、名单与演练、手动重唱、闲时投递、54 秒预览、回执防重均通过');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  process.chdir(originalDirectory);
  fs.rmSync(temporary, { recursive: true, force: true });
});
