'use strict';

/**
 * Breezeblue 翻唱（whale-plugin/1，4 级）：
 *   群内/私聊「点歌」→ cover CLI 落单 → task.tick@1 轮询 → breeze-prep/seed-vc 渲染。
 *
 * 和旧 Api 4 最大的区别：
 *   - 新协议没有 plugin/pre_reply 的「唤醒」控制；原音频由独立宿主能力投递；
 *     聊天内命令只在宿主已决定回复时进入 chat.pre_reply@1（例如私聊、@、主人）；
 *     翻唱音频通过宿主 message.sendCover@1 原样播放；插件只传 coverId，不传路径。
 *   - 没有 whale.* / /api/* / 宿主 config 读取；所有对外消息走 host.call('message.send@1')。
 *   - 没有 state 注入：去重、auto-state、锁都写插件自己的 data 目录（process.cwd()）。
 */

const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// 宿主的 Node worker 以插件 data 目录为 cwd；这里不碰安装目录，卸载时可整体清理。
const STATE_DIR = process.cwd();
const declaredCalls = readJson(path.join(__dirname, 'plugin.json'), {}).calls;
const WAV_ATTACHMENT = Array.isArray(declaredCalls) && declaredCalls.includes('message.sendCoverFile@1');
const VOICE_SECONDS = 54;
const VOICE_PREVIEW = 'breezeblue-voice-preview';
const AUTO_STATE = path.join(STATE_DIR, 'auto-state.json');
const AUTO_LOG = path.join(STATE_DIR, 'auto-render.log');
const PREP_LOG = path.join(STATE_DIR, 'breeze-prep.log');
const RECENT_FILE = path.join(STATE_DIR, 'recent.json');
const TICK_LOCK = path.join(STATE_DIR, 'tick.lock');

const CLI_CANDIDATES = [
  path.join(os.homedir(), 'whale-cover', 'tools', 'cover.mjs'),
  path.join(os.homedir(), '.dsh', 'profiles', 'desktop', 'node_modules', 'dsh-whale-cover', 'tools', 'cover.mjs'),
];

const PREFIXES = ['点歌', '点播', '来一首', '來一首', 'cover'];
const HELP_WORDS = ['点歌帮助', '点歌说明', '点歌菜单', '点歌玩法'];
const LIST_WORDS = ['点歌单', '点歌列表', '歌单', '点歌进度', '排队'];
const CANCEL_RE = /^取消(?:点歌|点播)\s*(.*)$/;
const SING_RE = /^(?:唱|唱一个|唱一首|来一段|发歌|发一下|听歌|听听)\s*[:：]?\s*(.*)$/;
const ORDER_RE = new RegExp('^(?:' + PREFIXES.join('|') + ')[\\s:：,，]*(.*)$', 'i');

// 微信 UIA 发送会把换行压成空格，菜单必须写成一行，用「；」分隔。
const MENU_TEXT = '点歌：点歌 歌名；指定原唱：点歌 歌名 - 歌手；自动找原曲，制作整首翻唱，长曲分段发语音；看队列：点歌单；撤单：取消点歌 歌名';

const STALE_MS = 15 * 60 * 1000;
const IDLE_STALL_MS = 6 * 60 * 1000;
const PROGRESS_MS = 2 * 60 * 1000;
const ACTIVE_STATUSES = ['pending', 'making', 'ready'];
const STATUS_RANK = { ready: 3, making: 2, pending: 1 };
const SONG_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.wma']);

function error(message) {
  return Object.assign(new Error(message), { code: message });
}

function ensureStateDir() {
  try { fs.mkdirSync(STATE_DIR, { recursive: true }); } catch { /* 宿主 data 目录通常已存在 */ }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}

function writeJson(file, value) {
  ensureStateDir();
  const temporary = file + '.' + process.pid + '.' + Date.now() + '.tmp';
  try {
    fs.writeFileSync(temporary, JSON.stringify(value));
    try {
      fs.renameSync(temporary, file);
    } catch {
      // Windows 上目标存在时 rename 可能失败；插件 tick 有单实例锁，退化为覆盖可接受。
      fs.rmSync(file, { force: true });
      fs.renameSync(temporary, file);
    }
  } catch {
    try { fs.rmSync(temporary, { force: true }); } catch { /* ignore */ }
  }
}

function normalizeSettings(raw) {
  const value = raw && typeof raw === 'object' ? raw : {};
  const engine = value.engine === 'rvc' ? 'rvc' : 'seedvc';
  const maxSeconds = Math.max(10, Math.min(180, Number(value.maxSeconds) || 54));
  return {
    coverCli: typeof value.coverCli === 'string' ? value.coverCli.trim() : '',
    dataDir: typeof value.dataDir === 'string' ? value.dataDir.trim() : '',
    python: typeof value.python === 'string' ? value.python.trim() : '',
    ffmpeg: typeof value.ffmpeg === 'string' ? value.ffmpeg.trim() : '',
    engine,
    maxSeconds,
    neteaseCookies: String(value.neteaseCookies || '').trim(),
    onlyGroup: value.onlyGroup !== false,
    autoRender: value.autoRender !== false,
  };
}

function cliPath(settings) {
  const custom = settings.coverCli;
  if (custom && fs.existsSync(custom)) return custom;
  for (const candidate of CLI_CANDIDATES) {
    try { if (fs.existsSync(candidate)) return candidate; } catch { /* ignore */ }
  }
  return CLI_CANDIDATES[0];
}

function dataRoot(settings) {
  if (settings.dataDir) return settings.dataDir;
  if (process.env.WHALE_COVER_DATA_DIR) return process.env.WHALE_COVER_DATA_DIR;
  return path.join(os.homedir(), '.dsh', 'whale-cover');
}

function runCover(settings, args, timeoutMs) {
  return new Promise((resolve) => {
    const cli = cliPath(settings);
    execFile(process.execPath, [cli, ...args, '--json'], {
      timeout: timeoutMs,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024,
      env: { ...process.env, WHALE_COVER_DATA_DIR:dataRoot(settings) },
    }, (failure, stdout, stderr) => {
      const text = String(stdout || '').trim();
      if (text) {
        try {
          const result = JSON.parse(text);
          if (args[0] === 'list' && Array.isArray(result.orders)) {
            result.orders = result.orders.filter(order => order.via !== VOICE_PREVIEW);
          }
          resolve(result);
          return;
        } catch { /* 落到下面统一报错 */ }
      }
      resolve({ ok: false, error: (failure && failure.message) || String(stderr || '').trim() || 'cover CLI 没有输出' });
    });
  });
}

function prepScriptPath(settings) {
  return path.join(path.dirname(path.dirname(cliPath(settings))), 'whale-plugin', 'breeze-prep.mjs');
}

function prepStatus(settings, orderId) {
  return readJson(path.join(dataRoot(settings), 'prep-status', orderId + '.json'), null);
}

function renderProgress(settings, orderId) {
  return readJson(path.join(dataRoot(settings), 'work', orderId, 'progress.json'), null);
}

function progressText(order, elapsedMs, hint, settings) {
  const mins = Math.max(1, Math.round(elapsedMs / 60000));
  let stage = '准备中';
  if (hint && hint.stage) stage = hint.stage;
  else {
    const work = path.join(dataRoot(settings), 'work', order.id);
    if (fs.existsSync(path.join(work, 'sep', 'htdemucs', 'song', 'vocals.wav'))) stage = '换声合成';
    else if (fs.existsSync(path.join(work, 'song.wav'))) stage = '分离人声';
  }
  let detail = '';
  if (hint && Number(hint.total) > 0 && Number(hint.step) > 0) {
    const chunk = Number(hint.chunk) || 0;
    detail = chunk > 0
      ? `（第 ${chunk} 段，${Number(hint.step)}/${Number(hint.total)} 步）`
      : `（${Number(hint.step)}/${Number(hint.total)} 步）`;
  }
  return `《${order.song}》进度：已 ${mins} 分钟，${stage}${detail}。完成后会发翻唱语音。`;
}

function loadAuto() {
  const value = readJson(AUTO_STATE, {});
  return value && typeof value === 'object' ? value : {};
}

function saveAuto(state) {
  const sent = state.sent || {};
  const cutoff = Date.now() - 30 * 24 * 3600 * 1000;
  for (const [id, at] of Object.entries(sent)) if (!(Number(at) > cutoff)) delete sent[id];
  state.sent = sent;
  const failed = state.failedAt || {};
  const failedCutoff = Date.now() - 24 * 3600 * 1000;
  for (const [id, at] of Object.entries(failed)) if (!(Number(at) > failedCutoff)) delete failed[id];
  state.failedAt = failed;
  writeJson(AUTO_STATE, state);
}

function loadRecent() {
  const raw = readJson(RECENT_FILE, {});
  const now = Date.now();
  const recent = new Map();
  for (const [key, ts] of Object.entries(raw || {})) {
    if (now - Number(ts) <= 60000) recent.set(key, Number(ts));
  }
  return recent;
}

function saveRecent(recent) {
  const now = Date.now();
  const value = {};
  for (const [key, ts] of recent) if (now - Number(ts) <= 60000) value[key] = Number(ts);
  writeJson(RECENT_FILE, value);
}

function acquireTickLock() {
  ensureStateDir();
  try {
    const fd = fs.openSync(TICK_LOCK, 'wx');
    try { fs.writeFileSync(fd, String(process.pid)); } finally { fs.closeSync(fd); }
    return true;
  } catch (failure) {
    if (failure && failure.code === 'EEXIST') {
      try {
        const stat = fs.statSync(TICK_LOCK);
        if (Date.now() - stat.mtimeMs > STALE_MS) {
          fs.rmSync(TICK_LOCK, { force: true });
          return acquireTickLock();
        }
      } catch { /* 锁刚被删 */ }
    }
    return false;
  }
}

function releaseTickLock() {
  try { fs.rmSync(TICK_LOCK, { force: true }); } catch { /* ignore */ }
}

async function sendText(host, chatId, text, options = {}) {
  if (!host || typeof host.call !== 'function') throw error('host_unavailable');
  const payload = { chatId: String(chatId || ''), text: String(text || '') };
  if (options.name) payload.name = String(options.name).slice(0, 80);
  if (options.chatType) payload.chatType = options.chatType;
  return host.call('message.send@1', payload);
}

async function sendCover(host, chatId, coverId, options = {}) {
  if (!host || typeof host.call !== 'function') throw error('host_unavailable');
  const payload = { chatId: String(chatId || ''), coverId: String(coverId || '') };
  if (options.name) payload.name = String(options.name).slice(0, 80);
  if (options.chatType) payload.chatType = options.chatType;
  if (WAV_ATTACHMENT && options.part !== undefined) payload.part = options.part;
  return host.call(WAV_ATTACHMENT && options.wav === true ? 'message.sendCoverFile@1' : 'message.sendCover@1', payload);
}

function groupTarget(order) {
  const id = String(order && order.group && order.group.id || '');
  if (!id) return null;
  return { id, name: String(order.group.name || id), chatType: /@chatroom$/i.test(id) ? 'group' : 'private' };
}

function fillGroupNames(orders) {
  const names = new Map();
  for (const order of orders) {
    const id = String(order && order.group && order.group.id || '');
    if (id && order.group.name) names.set(id, String(order.group.name));
  }
  for (const order of orders) {
    const id = String(order && order.group && order.group.id || '');
    if (id && !order.group.name && names.has(id)) order.group.name = names.get(id);
  }
  return orders;
}

function isOurs(order) {
  if (!order || order.engine !== 'seedvc' || !(order.group && order.group.id)
    || /^(?:proactive|breezeblue-proactive(?:-v2)?)$/.test(order.via || '')) return false;
  if (order.status === 'pending') return true;
  return Boolean(order.source && /\.wav$/i.test(String(order.source)));
}

async function notifyGroup(host, order, text) {
  const target = groupTarget(order);
  if (!host || !target) return;
  try {
    await sendText(host, target.id, text, { name: target.name, chatType: target.chatType });
  } catch { /* 桥没起时静默，别把插件挂掉 */ }
}

async function maybeReportProgress(host, settings, order, state) {
  if (!host || !order || !order.group) return;
  const started = Number(state.progressStartedAt) || Date.now();
  if (!state.progressStartedAt) { state.progressStartedAt = started; saveAuto(state); }
  const last = Number(state.lastProgressAt) || started;
  if (Date.now() - last < PROGRESS_MS) return;
  state.lastProgressAt = Date.now();
  saveAuto(state);
  const hint = order.status === 'making' ? renderProgress(settings, order.id) : null;
  await notifyGroup(host, order, progressText(order, Date.now() - started, hint, settings));
}

function songsDirs(settings) {
  const dirs = [];
  if (settings.dataDir) dirs.push(path.join(settings.dataDir, 'songs'));
  if (process.env.WHALE_COVER_DATA_DIR) dirs.push(path.join(process.env.WHALE_COVER_DATA_DIR, 'songs'));
  dirs.push(path.join(os.homedir(), '.dsh', 'whale-cover', 'songs'));
  return [...new Set(dirs)];
}

function normName(value) {
  return String(value || '').normalize('NFKC').toLowerCase()
    .replace(/[\s\-_·.,，。()（）【】'"“”‘’]/g, '');
}

function resolveSource(order, settings) {
  if (order.source && fs.existsSync(order.source)) return order.source;
  const want = normName(order.song);
  if (!want) return '';
  let loose = '';
  for (const dir of songsDirs(settings)) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { continue; }
    for (const name of names) {
      if (!SONG_EXTS.has(path.extname(name).toLowerCase())) continue;
      const stem = normName(path.basename(name, path.extname(name)));
      if (!stem) continue;
      if (stem === want) return path.join(dir, name);
      if (!loose && (stem.includes(want) || want.includes(stem))) loose = path.join(dir, name);
    }
  }
  return loose;
}

function startRender(settings, order, source) {
  let fd = 'ignore';
  try { fd = fs.openSync(AUTO_LOG, 'a'); } catch { /* 日志开不了也不影响渲染 */ }
  const args = [cliPath(settings), 'render', order.id, '--engine', settings.engine, '--json'];
  args.push('--full');
  if (source) args.push('--source', source);
  const child = spawn(process.execPath, args, {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
    env: { ...process.env, WHALE_COVER_DATA_DIR:dataRoot(settings) },
  });
  if (fd !== 'ignore') { try { fs.closeSync(fd); } catch { /* ignore */ } }
  child.unref();
  return child.pid || 0;
}

function startPrep(settings, order) {
  const prep = prepScriptPath(settings);
  if (!fs.existsSync(prep)) throw new Error('缺少 breeze-prep.mjs：' + prep);
  const python = settings.python || path.join(os.homedir(), '.dsh', 'whale-cover', 'engine', 'venv', 'Scripts', 'python.exe');
  const repo = path.dirname(path.dirname(cliPath(settings)));
  const repoFfmpeg = path.join(repo, 'tools', 'ffmpeg');
  const ffmpegDir = settings.ffmpeg || (fs.existsSync(path.join(repoFfmpeg, 'ffmpeg.exe')) ? repoFfmpeg : path.join(path.dirname(repo), 'tools', 'ffmpeg'));
  let fd = 'ignore';
  try { fd = fs.openSync(PREP_LOG, 'a'); } catch { /* ignore */ }
  const child = spawn(process.execPath, [prep, order.id, order.song, order.artist || ''], {
    detached: true,
    windowsHide: true,
    stdio: ['ignore', fd, fd],
    env: {
      ...process.env,
      BREEZE_CLI: cliPath(settings),
      BREEZE_PYTHON: python,
      BREEZE_DATA: dataRoot(settings),
      BREEZE_ENGINE: settings.engine,
      BREEZE_FFMPEG_DIR: ffmpegDir,
      BREEZE_CACHE: path.join(repo, '.tmp', 'breeze-cache'),
      BREEZE_SECONDS: String(settings.maxSeconds),
      BREEZE_FULL_SONG: '1',
      ...(settings.neteaseCookies && path.isAbsolute(settings.neteaseCookies) ? { BREEZE_COOKIES: settings.neteaseCookies } : {}),
      BREEZE_LOG: PREP_LOG,
    },
  });
  if (fd !== 'ignore') { try { fs.closeSync(fd); } catch { /* ignore */ } }
  child.unref();
  return child.pid || 0;
}

const LONG_CHOICES = path.join(STATE_DIR, 'long-formats.json');
const FORMAT = /^点歌格式\s+([a-z0-9][a-z0-9_-]{0,79})\s+(WAV|语音)$/i;

function runtimeOrder(settings, id) {
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id)) return null;
  const file = path.join(dataRoot(settings), 'orders', id + '.json');
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return null;
    const order = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return order?.id === id ? order : null;
  } catch { return null; }
}

function longTrack(order) {
  return order?.fullTrack === true && Number.isFinite(order.durationSec) && order.durationSec > 120;
}

function replaceState(file, choices) {
  const tmp = file + '.' + require('node:crypto').randomUUID() + '.tmp';
  try {
    fs.writeFileSync(tmp, JSON.stringify(choices), { flag:'wx', mode:0o600 });
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch { /* rename 已提交或写入失败 */ }
  }
}

async function offerLongFormat(host, order, target) {
  const choices = readJson(LONG_CHOICES, {});
  if (Object.hasOwn(choices, order.id)) return true;
  for (const [id, choice] of Object.entries(choices)) {
    if (Date.now() - Number(choice.at || 0) > 7 * 86400000) delete choices[id];
  }
  choices[order.id] = { status:'offered', at:Date.now() };
  replaceState(LONG_CHOICES, choices);
  await sendText(host, target.id,
    '《' + order.song + '》全长 ' + Math.round(order.durationSec) + ' 秒。请回「点歌格式 '
    + order.id + ' WAV」接收整首文件，或回复「点歌格式 ' + order.id + ' 语音」接收分段语音。',
    target);
  return true;
}

async function selectLongFormat(host, message, settings, id, mode) {
  if (!WAV_ATTACHMENT) {
    await reply(host, message, '这个宿主会直接发送翻唱语音。重听可用「唱 歌名」。');
    return;
  }
  if (!acquireTickLock()) {
    await reply(host, message, '曲目正在处理，请稍后再试一次格式选择。');
    return;
  }
  try {
    const order = runtimeOrder(settings, id);
    const target = groupTarget(order);
    const choices = readJson(LONG_CHOICES, {});
    const choice = Object.hasOwn(choices, id) ? choices[id] : null;
    if (!choice || order?.status !== 'ready' || !longTrack(order) || !target
      || target.id !== message.chatId || target.chatType !== message.chatType
      || !message.senderId || message.senderId !== order.wxid) {
      await reply(host, message, '这条格式选择需要由点歌人在原会话里回复。');
      return;
    }
    if (choice.status !== 'offered') {
      await reply(host, message, '这首已选择过格式，请先核对聊天中的发送结果。');
      return;
    }
    const wav = mode.toLowerCase() === 'wav';
    if (!wav) {
      choices[id] = { ...choice, status:'unconfirmed' };
      replaceState(LONG_CHOICES, choices);
      const queued = await startManualDelivery(host, settings, target, order, message.senderId);
      if (queued) {
        choices[id].status = 'done';
        replaceState(LONG_CHOICES, choices);
      }
      return;
    }
    choices[id] = { ...choice, status:'wav', next:1, deliveryId:'' };
    replaceState(LONG_CHOICES, choices);
    try {
      const receipt = await sendCover(host, target.id, id, { ...target, wav:true });
      if (receipt?.id) choices[id].deliveryId = receipt.id;
      else choices[id].status = 'unconfirmed';
      replaceState(LONG_CHOICES, choices);
    } catch {
      // 没有可信回执时停止，防止宿主排队成功却因进程中断重复提交。
      choices[id].status = 'unconfirmed';
      replaceState(LONG_CHOICES, choices);
      await reply(host, message, '发送结果暂时无法确认，请核对聊天。');
    }
  } finally {
    releaseTickLock();
  }
}

async function advanceLongFormats(host, settings) {
  if (!WAV_ATTACHMENT) return;
  const choices = readJson(LONG_CHOICES, {});
  for (const [id, choice] of Object.entries(choices)) {
    if (!['wav', 'voice'].includes(choice.status)) continue;
    const order = runtimeOrder(settings, id);
    const target = groupTarget(order);
    if (!choice.deliveryId || !longTrack(order) || !target) {
      choice.status = 'unconfirmed';
      replaceState(LONG_CHOICES, choices);
      continue;
    }
    const receipt = await host.call('message.status@1', { id:choice.deliveryId });
    if (['queued', 'sending'].includes(receipt?.status)) continue;
    if (receipt?.status !== 'done' || receipt.confirmed !== true) {
      choice.status = 'unconfirmed';
      replaceState(LONG_CHOICES, choices);
      continue;
    }
    if (choice.status === 'wav' || choice.next >= order.audioParts?.length) {
      choice.status = 'done';
      replaceState(LONG_CHOICES, choices);
      continue;
    }
    if (!Array.isArray(order.audioParts) || order.audioParts.length > 25) {
      choice.status = 'unconfirmed';
      replaceState(LONG_CHOICES, choices);
      continue;
    }
    choice.next += 1;
    choice.deliveryId = '';
    replaceState(LONG_CHOICES, choices);
    const queued = await sendCover(host, target.id, id, { ...target, part:choice.next });
    if (queued?.id) choice.deliveryId = queued.id;
    else choice.status = 'unconfirmed';
    replaceState(LONG_CHOICES, choices);
  }
}

async function deliverReady(host, settings, order, state) {
  const target = groupTarget(order);
  if (!host || !target) return false;
  if (state.sent && state.sent[order.id]) return true;
  try {
    const rendered = runtimeOrder(settings, order.id) || order;
    if (WAV_ATTACHMENT && longTrack(rendered)) {
      return await offerLongFormat(host, rendered, target);
    }
    if (!(await startManualDelivery(host, settings, target, rendered, rendered.wxid || ''))) return false;
  } catch { return false; }
  state.sent = state.sent || {};
  state.sent[order.id] = Date.now();
  return true;
}

async function autoTick(host, settings) {
  if (!host || settings.autoRender === false) return;
  const state = loadAuto();
  const out = await runCover(settings, ['list', '--status', 'pending,making,ready', '--limit', '100'], 10000);
  if (!out || !out.ok) return;
  const orders = fillGroupNames(Array.isArray(out.orders) ? out.orders : []);
  pruneFailedOrders(settings, state.active && state.active.id);
  const tidy = dedupeActive(orders.filter(isOurs), state.active && state.active.id);
  for (const duplicate of tidy.dropped) {
    if (state.active && state.active.id === duplicate.id) state.active = null;
    await dropOrder(settings, duplicate, '重复点歌，自动清理');
  }
  const ours = tidy.keep;
  const byId = new Map(ours.map((order) => [order.id, order]));
  let active = state.active && byId.get(state.active.id) ? byId.get(state.active.id) : null;
  if (active && !isOurs(active)) active = null;
  if (state.active && (!active || !isOurs(active))) { state.active = null; saveAuto(state); }

  if (active && (active.status === 'making' || (active.status === 'pending' && state.active.prep))) {
    await maybeReportProgress(host, settings, active, state);
  }

  if (!active) {
    const unsent = ours.find((order) => order.status === 'ready' && !(state.sent && state.sent[order.id]));
    if (unsent) {
      state.active = { id: unsent.id, startedAt: Date.now(), recovered: true };
      saveAuto(state);
      active = unsent;
    }
  }

  if (active && active.status === 'ready') {
    const ok = await deliverReady(host, settings, active, state);
    if (ok) {
      state.active = null;
      state.attempts = {};
      state.progressStartedAt = null;
      state.lastProgressAt = null;
      saveAuto(state);
      return;
    }
    state.attempts = state.attempts || {};
    const count = (Number(state.attempts[active.id]) || 0) + 1;
    if (count >= 3) {
      state.active = null;
      delete state.attempts[active.id];
      saveAuto(state);
      await notifyGroup(host, active, `《${active.song}》做好了，但文本提示也发不出去；请在本机 cover 数据目录查看成品。`);
    } else {
      state.attempts[active.id] = count;
      saveAuto(state);
    }
    return;
  }
  if (active && active.status === 'failed') {
    const reason = failureReason(settings, active);
    state.active = null;
    state.progressStartedAt = null;
    state.lastProgressAt = null;
    saveAuto(state);
    await notifyGroup(host, active, reason
      ? `《${active.song}》渲染失败：${reason}`
      : `《${active.song}》渲染失败，等会儿再点一次吧。`);
    await dropOrder(settings, active, '制作失败，自动清理');
    return;
  }
  if (active && active.status === 'canceled') { state.active = null; saveAuto(state); return; }
  if (active && active.status === 'making') {
    const age = Date.now() - Date.parse(active.updatedAt || 0);
    const started = Number(state.active && state.active.startedAt) || 0;
    const hint = renderProgress(settings, active.id);
    const beat = hint && hint.updatedAt ? Date.parse(hint.updatedAt) : Date.parse(active.updatedAt || 0);
    const idle = Date.now() - beat;
    const atEnd = !!(hint && Number(hint.total) > 0 && Number(hint.step) >= Number(hint.total));
    if (!atEnd && started && Date.now() - started > 5 * 60 * 1000 && idle > IDLE_STALL_MS) {
      const pid = Number(state.active && state.active.pid) || 0;
      if (pid) {
        try { spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch { /* 可能已经退出 */ }
      }
      state.failedAt = state.failedAt || {};
      state.failedAt[active.id] = Date.now();
      state.active = null;
      state.progressStartedAt = null;
      state.lastProgressAt = null;
      saveAuto(state);
      await notifyGroup(host, active, `《${active.song}》渲染卡住了（${Math.round(idle / 60000)} 分钟没进度），已停掉；等会儿再点一次吧。`);
      return;
    }
    if (!(age > STALE_MS)) return;
  }
  if (active && active.status === 'pending') {
    const waited = Date.now() - Number(state.active.startedAt || 0);
    if (state.active.prep) {
      const hint = prepStatus(settings, active.id);
      if (hint && hint.status === 'error') {
        state.failedAt = state.failedAt || {};
        state.failedAt[active.id] = Date.now();
        state.active = null;
        saveAuto(state);
        await notifyGroup(host, active, `《${active.song}》没准备好：${String(hint.error || '').slice(0, 120)}`);
        await dropOrder(settings, active, '下载/准备失败，自动清理');
        return;
      }
      if (waited < 8 * 60 * 1000) return;
      state.failedAt = state.failedAt || {};
      state.failedAt[active.id] = Date.now();
      state.active = null;
      saveAuto(state);
      await notifyGroup(host, active, `《${active.song}》下载/准备超时了，等会儿再点一次吧。`);
      await dropOrder(settings, active, '下载/准备超时，自动清理');
      return;
    }
    if (waited < 15000) return;
    state.failedAt = state.failedAt || {};
    state.failedAt[active.id] = Date.now();
    state.active = null;
    saveAuto(state);
    await notifyGroup(host, active, `《${active.song}》的引擎没起来，先让主人跑一下 cover engine status。`);
    return;
  }

  let next = null;
  if (active && active.status === 'making') next = active;
  else {
    const blocked = state.failedAt || {};
    const cooled = (id) => Date.now() - Number(blocked[id] || 0) < 10 * 60 * 1000;
    const pending = ours.filter((order) => order.status === 'pending' && !cooled(order.id))
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    const stale = ours.filter((order) => order.status === 'making' && !cooled(order.id)
      && Date.now() - Date.parse(order.updatedAt || 0) > STALE_MS)
      .sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    next = stale[0] || pending[0] || null;
  }
  if (!next) return;

  if (!next.source) {
    const hint = prepStatus(settings, next.id);
    if (hint && hint.status === 'error') {
      state.failedAt = state.failedAt || {};
      state.failedAt[next.id] = Date.now();
      state.active = null;
      saveAuto(state);
      await notifyGroup(host, next, `《${next.song}》没准备好：${String(hint.error || '').slice(0, 120)}`);
      await dropOrder(settings, next, '下载/准备失败，自动清理');
      return;
    }
    try {
      const pid = startPrep(settings, next);
      state.active = { id: next.id, startedAt: Date.now(), pid, prep: true };
      state.progressStartedAt = Date.now();
      state.lastProgressAt = Date.now();
      saveAuto(state);
      await notifyGroup(host, next, `收到《${next.song}》，正在下载原曲、切 ${settings.maxSeconds} 秒副歌～`);
    } catch (failure) {
      state.failedAt = state.failedAt || {};
      state.failedAt[next.id] = Date.now();
      state.active = null;
      saveAuto(state);
      await notifyGroup(host, next, `《${next.song}》起不来：${String(failure && failure.message || failure).slice(0, 100)}`);
    }
    return;
  }

  const source = resolveSource(next, settings);
  if (!source) {
    state.active = null;
    state.failedAt = state.failedAt || {};
    state.failedAt[next.id] = Date.now();
    saveAuto(state);
    const dir = songsDirs(settings)[0];
    await notifyGroup(host, next, `《${next.song}》找不到原曲，先把音频放进 ${dir} 再点一次；文件名起成歌名最省事。`);
    return;
  }
  const pid = startRender(settings, next, source);
  state.active = { id: next.id, startedAt: Date.now(), pid };
  state.progressStartedAt = Date.now();
  state.lastProgressAt = Date.now();
  saveAuto(state);
}

function cleanText(raw) {
  return String(raw || '')
    .replace(/\[CQ:at,[^\]]*\]/g, ' ')
    .replace(/@[^\s@，,。:：]{1,32}/g, ' ')
    .trim();
}

function parseOrder(text) {
  const match = ORDER_RE.exec(text);
  if (!match) return null;
  let rest = String(match[1] || '').trim();
  if (!rest) return { help: true };
  let note = '';
  const noteMatch = /[（(]([^（）()]{1,40})[）)]\s*$/.exec(rest);
  if (noteMatch) {
    note = noteMatch[1].trim();
    rest = rest.slice(0, noteMatch.index).trim();
  }
  let artist = '';
  const sep = /\s+[-—–·|｜]\s+|\s*[·|｜]\s*/.exec(rest);
  if (sep && sep.index > 0) {
    artist = rest.slice(sep.index + sep[0].length).trim();
    rest = rest.slice(0, sep.index).trim();
  }
  const song = rest.replace(/^《|》$/g, '').trim();
  if (!song || song.length > 100) return null;
  return { song, artist: artist.replace(/^《|》$/g, ''), note };
}

function nameFor(message) {
  if (message.chatType === 'group') return message.chatTitle || message.chatId;
  return message.senderName || message.senderId || message.chatId;
}

function chatFor(message) {
  return message.chatType === 'group' ? message.chatId : (message.senderId || message.chatId);
}

async function reply(host, message, text) {
  try {
    await sendText(host, chatFor(message), text, {
      name: nameFor(message),
      chatType: message.chatType === 'group' ? 'group' : 'private',
    });
  } catch { /* 桥没起时静默，别把插件挂掉 */ }
}

function okText(order, position) {
  const pos = Number(position) || 0;
  const tail = pos ? `排第 ${pos} 位` : '排队里';
  return `收到～《${order.song}》${tail}，我自己找原曲；做好后会发翻唱语音。`;
}

async function handleOrder(host, message, settings, parsed) {
  const me = String(message.senderName || message.senderId || '群友');
  const key = [message.chatId, message.senderId || me, message.msgId || parsed.song].join('|');
  const recent = loadRecent();
  if (recent.has(key)) return true;
  recent.set(key, Date.now());
  saveRecent(recent);

  const args = [
    'order',
    '--song', parsed.song,
    '--requester', me,
    '--via', message.chatType === 'group' ? 'group' : 'private',
    '--chat-type', message.chatType,
    '--engine', settings.engine,
    '--group-id', String(message.chatId || ''),
  ];
  if (message.chatTitle) args.push('--group-name', String(message.chatTitle));
  if (parsed.artist) args.push('--artist', parsed.artist);
  if (parsed.note) args.push('--note', parsed.note);
  if (message.senderId) args.push('--wxid', String(message.senderId));

  const out = await runCover(settings, args, 15000);
  if (!out || !out.ok) {
    await reply(host, message, '这张单没接住，等会儿再点一次。');
    return true;
  }
  await reply(host, message, okText(out.order, out.position));
  return true;
}

function orderKey(order) {
  return [
    String((order.group && order.group.id) || ''),
    normName(order.song),
    normName(order.artist),
  ].join('|');
}

function dedupeActive(orders, activeId) {
  const groups = new Map();
  for (const order of orders) {
    if (!ACTIVE_STATUSES.includes(order.status)) continue;
    const key = orderKey(order);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(order);
  }
  const keep = [];
  const dropped = [];
  for (const list of groups.values()) {
    list.sort((a, b) => {
      const rankA = a.id === activeId ? 4 : (STATUS_RANK[a.status] || 0);
      const rankB = b.id === activeId ? 4 : (STATUS_RANK[b.status] || 0);
      const rank = rankB - rankA;
      if (rank) return rank;
      return String(a.createdAt).localeCompare(String(b.createdAt));
    });
    keep.push(list[0]);
    dropped.push(...list.slice(1));
  }
  return { keep, dropped };
}

async function dropOrder(settings, order, reason) {
  try { await runCover(settings, ['cancel', order.id, '--reason', reason], 10000); } catch { /* 已经终态就继续删文件 */ }
  try { fs.rmSync(path.join(dataRoot(settings), 'orders', order.id + '.json'), { force: true }); } catch { /* 删不掉下次 tick 再试 */ }
}

function pruneFailedOrders(settings, keepId) {
  let removed = 0;
  const dir = path.join(dataRoot(settings), 'orders');
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return 0; }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    const file = path.join(dir, name);
    try {
      const order = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (order.status === 'failed' && order.id !== keepId) {
        fs.rmSync(file, { force: true });
        removed++;
      }
    } catch { /* 坏文件不碰 */ }
  }
  return removed;
}

function failureReason(settings, order) {
  try {
    const file = path.join(dataRoot(settings), 'orders', order.id + '.json');
    const latest = JSON.parse(fs.readFileSync(file, 'utf8'));
    const events = Array.isArray(latest.events) ? latest.events : [];
    const last = [...events].reverse().find((event) => event && event.note && /fail|error|失败|错/i.test(String(event.status) + String(event.note)));
    return String((last && last.note) || latest.note || '').replace(/\s+/g, ' ').slice(0, 160);
  } catch { return ''; }
}

async function handleList(host, message, settings) {
  const out = await runCover(settings, ['list', '--limit', '100'], 15000);
  if (!out || !out.ok) {
    await reply(host, message, '队列暂时读不出来。');
    return;
  }
  const mine = (out.orders || []).filter((order) => !order.group || !order.group.id || String(order.group.id) === String(message.chatId));
  const { keep } = dedupeActive(mine);
  const active = keep.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  if (!active.length) {
    await reply(host, message, '这个群还没人点歌，发「点歌 歌名」试试。');
    return;
  }
  const label = { pending: '排队', making: '制作中', ready: '成品' };
  const parts = active.slice(0, 5).map((order) => {
    const artist = order.artist ? ' / ' + order.artist : '';
    const who = order.requester ? ' ← ' + order.requester : '';
    return `《${order.song}》${artist}${who}（${label[order.status] || order.status}）`;
  });
  let text = '本群点歌单：' + parts.join('；');
  if (active.length > 5) text += `；…… 还有 ${active.length - 5} 首`;
  await reply(host, message, text);
}

async function handleCancel(host, message, settings, wanted) {
  const out = await runCover(settings, ['list', '--limit', '100'], 15000);
  if (!out || !out.ok) {
    await reply(host, message, '队列暂时读不出来。');
    return;
  }
  const names = new Set([message.senderName, message.senderId].filter(Boolean).map(String));
  const mine = (out.orders || []).filter((order) => ['pending', 'making'].includes(order.status)
    && (names.has(String(order.wxid || '')) || names.has(String(order.requester || '')))
    && (!order.group || !order.group.id || String(order.group.id) === String(message.chatId)));
  const target = mine.find((order) => order.song === wanted) || (mine.length === 1 && !wanted ? mine[0] : null);
  if (!target) {
    await reply(host, message, wanted ? `没找到你点的《${wanted}》。` : '你现在没有在排队的歌。');
    return;
  }
  const result = await runCover(settings, ['cancel', target.id], 15000);
  await reply(host, message, result && result.ok ? `好，撤掉《${target.song}》。` : '撤单失败，晚点再说。');
}

async function handleSing(host, message, settings, wanted) {
  const out = await runCover(settings, ['list', '--limit', '100'], 15000);
  if (!out || !out.ok) {
    await reply(host, message, '队列暂时读不出来。');
    return;
  }
  const ready = (out.orders || []).filter((order) => ['ready', 'delivered'].includes(order.status)
    && (order.hasAudio || order.durationSec)
    && (!order.group || !order.group.id || String(order.group.id) === String(message.chatId)));
  const want = String(wanted || '').trim();
  const target = want
    ? ready.find((order) => order.id === want) || ready.find((order) => order.song === want) || ready.find((order) => order.song.includes(want))
    : ready[0];
  if (!target) {
    await reply(host, message, want
      ? `《${want}》还没唱好，等做好了再喊我。`
      : '这个群还没有唱好的歌，先点一首吧。');
    return;
  }
  const order = runtimeOrder(settings, target.id) || target;
  if (longTrack(order)) {
    if (order.wxid !== message.senderId || groupTarget(order)?.id !== message.chatId) {
      await reply(host,message,'整首歌曲的格式需由点歌人在原会话里选择。');
      return;
    }
    if (WAV_ATTACHMENT) {
      if (!acquireTickLock()) {
        await reply(host,message,'正在处理曲目，请稍后再试。');
        return;
      }
      try { await offerLongFormat(host,order,groupTarget(order)); }
      finally { releaseTickLock(); }
      return;
    }
  }
  try {
    if (!(await startManualDelivery(host, settings, {
      id: chatFor(message), name: nameFor(message), chatType: message.chatType === 'group' ? 'group' : 'private',
    }, order, message.senderId))) throw error('cover_delivery_not_queued');
    await reply(host, message, `来了～《${target.song}》`);
  } catch {
    await reply(host, message, '这段没发出去，等会儿再试。');
  }
}

async function handlePreReply(input, ctx) {
  const host = ctx.host;
  const message = input.message || {};
  const settings = normalizeSettings(ctx.settings);
  if (!host || !message.text) return { action: 'pass' };

  const text = cleanText(message.text);
  if (!text) return { action: 'pass' };

  const format = FORMAT.exec(text.normalize('NFKC'));
  if (format) {
    if (input.localWechat !== true || message.platform !== 'wechat') return { action:'pass' };
    await selectLongFormat(host, message, settings, format[1], format[2]);
    return { action:'skip' };
  }

  const resume = CONTINUE_COVER.exec(text);
  if (resume && input.localWechat === true && message.platform === 'wechat') {
    if (!acquireTickLock()) return { action:'skip' };
    try {
      if (!(await continuePausedDelivery(host, settings, message, resume[1]))) {
        await reply(host, message, '没有找到可由你继续发送的翻唱段。');
      }
    } finally { releaseTickLock(); }
    return { action:'skip' };
  }

  if (settings.onlyGroup && message.chatType !== 'group') {
    // 私聊默认不接管点歌，但「唱 歌名」保留并走受控原音频投递。
    const privateSing = SING_RE.exec(text);
    if (!privateSing) return { action: 'pass' };
    await handleSing(host, message, settings, privateSing[1].trim());
    return { action: 'skip' };
  }

  if (HELP_WORDS.includes(text)) {
    await reply(host, message, MENU_TEXT);
    return { action: 'skip' };
  }
  if (LIST_WORDS.includes(text)) {
    await handleList(host, message, settings);
    return { action: 'skip' };
  }
  const cancel = CANCEL_RE.exec(text);
  if (cancel) {
    await handleCancel(host, message, settings, cancel[1].trim());
    return { action: 'skip' };
  }
  const sing = SING_RE.exec(text);
  if (sing) {
    await handleSing(host, message, settings, sing[1].trim());
    return { action: 'skip' };
  }
  const parsed = parseOrder(text);
  if (!parsed) return { action: 'pass' };
  if (parsed.help) {
    await reply(host, message, MENU_TEXT);
    return { action: 'skip' };
  }
  await handleOrder(host, message, settings, parsed);
  return { action: 'skip' };
}

async function runAutoTick(host, settings) {
  if (!acquireTickLock()) return;
  try {
    await advanceLongFormats(host, settings);
    await advanceManualDeliveries(host, settings);
    await autoTick(host, settings);
  } catch (failure) {
    try { fs.appendFileSync(AUTO_LOG, `[${new Date().toISOString()}] task.tick: ${failure && failure.message || failure}\n`); } catch { /* ignore */ }
  } finally {
    releaseTickLock();
  }
}

async function taskTick(input, ctx) {
  const settings = normalizeSettings(ctx.settings || (input && input.settings));
  if (settings.autoRender === false) return {};
  await runAutoTick(ctx.host, settings);
  await runProactiveCover(ctx.host, settings, ctx.settings || {}, Date.now(), undefined, ctx.signal);
  return {};
}

function toolMessage(input) {
  return {
    chatId: String(input.chatId || input.chat_id || ''),
    chatType: input.chatType === 'private' ? 'private' : 'group',
    senderId: String(input.senderId || input.sender_id || ''),
    senderName: String(input.senderName || input.sender_name || ''),
    chatTitle: String(input.chatTitle || input.chat_title || ''),
    msgId: String(input.msgId || input.msg_id || 'tool:' + Date.now()),
    text: String(input.text || ''),
  };
}

async function toolAction(input, ctx) {
  const settings = normalizeSettings(ctx.settings);
  const action = String((input && input.action) || 'status');
  if (action === 'help') return { ok: true, text: MENU_TEXT };
  if (action === 'tick') {
    await runAutoTick(ctx.host, settings);
    return { ok: true, message: 'tick 已执行' };
  }
  if (action === 'status') {
    const out = await runCover(settings, ['list', '--status', 'pending,making,ready', '--limit', '100'], 15000);
    return out && out.ok ? { ok: true, orders: out.orders || [] } : { ok: false, error: (out && out.error) || 'cover CLI 不可用' };
  }
  const message = toolMessage(input || {});
  if (!message.chatId) return { ok: false, error: 'chatId_required' };
  if (action === 'list') { await handleList(ctx.host, message, settings); return { ok: true }; }
  if (action === 'cancel') { await handleCancel(ctx.host, message, settings, String(input.song || '')); return { ok: true }; }
  if (action === 'sing') { await handleSing(ctx.host, message, settings, String(input.song || '')); return { ok: true }; }
  if (action === 'order') {
    if (!message.text) return { ok: false, error: 'text_required' };
    const parsed = parseOrder(message.text);
    if (!parsed || parsed.help) return { ok: false, error: 'order_text_invalid' };
    await handleOrder(ctx.host, message, settings, parsed);
    return { ok: true };
  }
  return { ok: false, error: 'unknown_action' };
}

module.exports = {
  parseOrder,
  normalizeSettings,
  providers: {
    'chat.pre_reply@1': async (input, ctx) => handlePreReply(input, ctx),
    'task.tick@1': async (input, ctx) => taskTick(input, ctx),
    'tool.run@1': async (input, ctx) => toolAction(input, ctx),
  },
};




const PROACTIVE_STATE = path.join(STATE_DIR, 'proactive-v2.json');

function readProactiveState() {
  try {
    const current = JSON.parse(fs.readFileSync(PROACTIVE_STATE,'utf8'));
    if (!current || typeof current !== 'object' || Array.isArray(current)) return { migrationBlocked:true };
    return current;
  } catch (err) {
    if (err.code !== 'ENOENT') return { migrationBlocked:true };
  }
  // 新版目录是 plugins/<插件>/data，冷备采用 plugins/<插件>.data。
  const previous = path.join(STATE_DIR, '..', '..', 'breezeblue-sing.data', 'proactive-state.json');
  let old;
  try {
    const stat = fs.lstatSync(previous);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 2 * 1024 * 1024) throw Error('legacy_state_invalid');
    old = JSON.parse(fs.readFileSync(previous, 'utf8').replace(/^\uFEFF/, ''));
  } catch (err) {
    if (err.code !== 'ENOENT') return { migrationBlocked:true };
    return { sent:[], pending:null };
  }
  const day = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(String(old.day || ''));
  const state = {
    sent:[], pending:null,
    day:day ? [day[1], day[2].padStart(2, '0'), day[3].padStart(2, '0')].join('-') : '',
    count:Math.max(0, Number(old.count) || 0), lastAt:Math.max(0, Number(old.lastAt) || 0),
    cursor:Math.max(0, Number(old.cursor) || 0),
    likedTitles:Object.keys(old.songs || {}).filter(k => k && k.length <= 120).slice(-1024),
    legacyLibrary:Object.keys(old.librarySent || {}).filter(k => k && k.length <= 160).slice(-1024),
  };
  replaceState(PROACTIVE_STATE, state);
  return state;
}

function localTime(now, timeZone) {
  return Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle:'h23',
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' })
    .formatToParts(now).filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
}

function configuredMinute(value, fallback) {
  const match = /^([01][0-9]|2[0-3]):([0-5][0-9])$/.exec(String(value || fallback));
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

function availableNow(opts, now, timeZone, state) {
  const p = localTime(now, timeZone);
  const day = p.year + '-' + p.month + '-' + p.day;
  const minute = Number(p.hour) * 60 + Number(p.minute);
  const from = configuredMinute(opts.proactiveQuietStart, '22:30');
  const to = configuredMinute(opts.proactiveQuietEnd, '09:00');
  const quiet = from === null || to === null || (from < to
    ? minute >= from && minute < to : from !== to && (minute >= from || minute < to));
  if (quiet) return null;
  const daily = opts.proactiveDailyMax ?? 2;
  if (daily <= 0 || (state.day === day && Number(state.count || 0) >= daily)) return null;
  if (now - Number(state.lastAt || 0) < (opts.proactiveCooldownMinutes ?? 360) * 60000) return null;
  return day;
}

function libraryEntry(opts, target, sent, state) {
  if (opts.proactiveLibrary === false || !opts.synthLibraryDir || !path.isAbsolute(opts.synthLibraryDir)) return null;
  const root = fs.realpathSync(opts.synthLibraryDir);
  const index = path.join(root, 'manifest.json');
  const indexStat = fs.lstatSync(index);
  if (!indexStat.isFile() || indexStat.isSymbolicLink() || indexStat.size > 2 * 1024 * 1024) return null;
  const rows = readJson(index, {}).entries;
  if (!Array.isArray(rows)) return null;
  for (const row of rows) {
    if (!row || typeof row.title !== 'string' || typeof row.id !== 'string'
      || typeof row.libraryPath !== 'string' || sent.includes(target + ':library:' + row.id)
      || (state.legacyLibrary || []).includes(row.id)
      || (state.likedTitles || []).some(value => normName(value) === normName(row.title))) continue;
    try {
      const file = fs.realpathSync(path.resolve(root, row.libraryPath));
      const relative = path.relative(root, file);
      const stat = fs.lstatSync(file);
      if (!relative || relative === '..' || relative.startsWith('..' + path.sep)
        || path.isAbsolute(relative) || path.extname(file).toLowerCase() !== '.wav'
        || !stat.isFile() || stat.size < 44 || stat.size > 64 * 1024 * 1024) continue;
      return { id:row.id, title:row.title.slice(0,100), file };
    } catch { /* 坏索引项不能阻断其他本地已合成作品 */ }
  }
  return null;
}

function waveDuration(file) {
  const fd = fs.openSync(file,'r');
  try {
    const size = fs.fstatSync(fd).size;
    const head = Buffer.alloc(12);
    if (fs.readSync(fd,head,0,12,0) !== 12 || head.toString('ascii',0,4) !== 'RIFF'
      || head.toString('ascii',8,12) !== 'WAVE') return 0;
    let rate=0;
    let data=0;
    const chunk = Buffer.alloc(16);
    for (let p=12, i=0; p+8<=size && i<128; i+=1) {
      if (fs.readSync(fd,chunk,0,8,p)!==8) return 0;
      const name=chunk.toString('ascii',0,4);
      const length=chunk.readUInt32LE(4);
      if (p+8+length>size) return 0;
      if (name==='fmt ' && length>=16 && fs.readSync(fd,chunk,0,16,p+8)===16) rate=chunk.readUInt32LE(8);
      if (name==='data') data=length;
      if (rate>0 && data>0) return data/rate;
      p+=8+length+(length%2);
    }
    return 0;
  } finally { fs.closeSync(fd); }
}

function coverSource(settings, id) {
  const order = runtimeOrder(settings, id);
  if (!order || !['ready', 'delivered'].includes(order.status) || order.hasAudio === false) {
    throw error('cover_order_not_ready');
  }
  const root = fs.realpathSync(dataRoot(settings));
  const configured = order.audioPath || order.outputPath || order.resultPath || order.voicePath
    || path.join('work', id, 'cover.wav');
  const file = fs.realpathSync(path.resolve(root, configured));
  const relative = path.relative(root, file);
  const stat = fs.statSync(file);
  if (!relative || relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)
    || !stat.isFile() || path.extname(file).toLowerCase() !== '.wav'
    || stat.size < 44 || stat.size > 64 * 1024 * 1024) throw error('cover_artifact_invalid');
  const duration = waveDuration(file);
  if (!(duration > 0)) throw error('cover_artifact_invalid');
  return { root, file, duration, order };
}

async function voiceCoverParts(settings, source) {
  const { root, file, duration, order } = source;
  if (duration <= VOICE_SECONDS) return [order.id];
  const count = Math.ceil(duration / VOICE_SECONDS);
  if (count > 25) throw error('cover_voice_too_many_parts');
  const { createHash } = require('node:crypto');
  const assetHash = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  const base = 'voice-parts-' + createHash('sha256').update(order.id + ':' + assetHash).digest('hex').slice(0, 24);
  const workRoot = path.join(root, 'work');
  const orders = path.join(root, 'orders');
  if (fs.realpathSync(workRoot) !== workRoot || fs.realpathSync(orders) !== orders) {
    throw error('cover_artifact_unsafe');
  }
  const output = path.join(workRoot, base);
  const parts = Array.from({ length: count }, (_, index) => ({
    file: String(index).padStart(2, '0') + '.wav', id: base + '-' + (index + 1),
  }));

  function validateParts(dir) {
    if (fs.realpathSync(dir) !== dir) throw error('cover_artifact_unsafe');
    let total = 0;
    for (const part of parts) {
      const filename = path.join(dir, part.file);
      const stat = fs.lstatSync(filename);
      if (stat.isSymbolicLink() || !stat.isFile() || fs.realpathSync(filename) !== filename) {
        throw error('cover_artifact_unsafe');
      }
      const seconds = waveDuration(filename);
      if (!(seconds > 0 && seconds <= VOICE_SECONDS)) throw error('cover_voice_part_invalid');
      total += seconds;
    }
    if (Math.abs(total - duration) > 0.05) throw error('cover_voice_parts_incomplete');
  }

  if (!fs.existsSync(output)) {
    const staging = fs.mkdtempSync(path.join(workRoot, base + '-'));
    const repo = path.dirname(path.dirname(cliPath(settings)));
    const bundled = path.join(repo, 'tools', 'ffmpeg', 'ffmpeg.exe');
    const ffmpeg = settings.ffmpeg ? path.join(settings.ffmpeg, 'ffmpeg.exe')
      : fs.existsSync(bundled) ? bundled : 'ffmpeg.exe';
    try {
      await new Promise((resolve, reject) => {
        execFile(ffmpeg, ['-nostdin', '-n', '-i', file, '-vn', '-af', 'aresample=48000,asetnsamples=n=4800:p=0',
          '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'segment', '-segment_time', String(VOICE_SECONDS),
          '-reset_timestamps', '1', path.join(staging, '%02d.wav')],
        { timeout: 30000, windowsHide: true }, err => err ? reject(error('cover_voice_split_failed')) : resolve());
      });
      validateParts(staging);
      fs.renameSync(staging, output);
    } finally {
      fs.rmSync(staging, { recursive: true, force: true });
    }
  }
  validateParts(output);
  for (const part of parts) {
    const metadata = path.join(orders, part.id + '.json');
    const audioPath = 'work/' + base + '/' + part.file;
    if (fs.existsSync(metadata)) {
      const saved = runtimeOrder(settings, part.id);
      if (saved?.via !== VOICE_PREVIEW || saved.audioPath !== audioPath) throw error('cover_voice_part_metadata_mismatch');
      continue;
    }
    replaceState(metadata, {
      id: part.id, song: order.song, status: 'ready', hasAudio: true, chatType: order.chatType,
      group: order.group, via: VOICE_PREVIEW, durationSec: waveDuration(path.join(output, part.file)), audioPath,
    });
  }
  return parts.map(part => part.id);
}

async function planCover(settings, coverId, preferWav) {
  const source = coverSource(settings, coverId);
  if (WAV_ATTACHMENT && preferWav && source.duration > 120 && longTrack(source.order)) {
    return { coverId, wav: true, parts: [] };
  }
  return { coverId, wav: false, parts: await voiceCoverParts(settings, source) };
}

async function submitCoverPart(host, target, item, settings, save) {
  try {
    const receipt = await sendCover(host, target.id, item.wav ? item.coverId : item.parts[item.index], {
      ...target, wav: item.wav,
    });
    return receipt?.id || '';
  } catch (failure) {
    const code = failure?.code || failure?.message;
    // 只有明确没有接口授权的结果能证明这次 WAV 没有提交。
    if (!item.wav || !['host_capability_not_declared', 'host_capability_disabled'].includes(code)) return '';
    item.wav = false;
    item.parts = await voiceCoverParts(settings, coverSource(settings, item.coverId));
    save();
    const receipt = await sendCover(host, target.id, item.parts[0], target);
    return receipt?.id || '';
  }
}

async function advanceCoverDelivery(host, target, item, settings, save, now = Date.now()) {
  if (!item.id) return 'failed';
  const receipt = await host.call('message.status@1', { id: item.id });
  if (receipt?.status === 'unknown') return now - item.startedAt >= 600000 ? 'failed' : 'pending';
  if (['queued', 'sending'].includes(receipt?.status)) return 'pending';
  if (receipt?.status === 'unconfirmed') {
    item.awaiting = true;
    save();
    return 'paused';
  }
  if (receipt?.status !== 'done' || receipt.confirmed !== true) return 'failed';
  if (item.wav || item.index + 1 >= item.parts.length) return 'done';
  return enqueueNextPart(host, target, item, settings, save);
}

async function enqueueNextPart(host, target, item, settings, save) {
  item.index += 1;
  item.id = '';
  item.awaiting = false;
  item.startedAt = Date.now();
  save();
  item.id = await submitCoverPart(host, target, item, settings, save);
  save();
  return item.id ? 'pending' : 'failed';
}

function continuePrompt(item) {
  return '如果已收到这一段，可回复「继续翻唱 ' + item.coverId + '」发送下一段。';
}

const MANUAL_DELIVERIES = path.join(STATE_DIR, 'voice-deliveries-v2.json');
const CONTINUE_COVER = /^继续翻唱(?:\s+([a-z0-9][a-z0-9_-]{0,79}))?$/i;

async function startManualDelivery(host, settings, target, order, senderId) {
  const plan = await planCover(settings, order.id, false);
  if (plan.parts.length === 1) {
    const receipt = await sendCover(host, target.id, plan.parts[0], target);
    return Boolean(receipt?.id);
  }
  const rows = readJson(MANUAL_DELIVERIES, {});
  const key = JSON.stringify([target.id, order.id]);
  if (Object.hasOwn(rows, key)) return true;
  if (Object.keys(rows).length >= 50) throw error('cover_voice_queue_full');
  const item = { ...plan, target, senderId, index: 0, id: '', startedAt: Date.now() };
  rows[key] = item;
  const save = () => replaceState(MANUAL_DELIVERIES, rows);
  save();
  item.id = await submitCoverPart(host, target, item, settings, save);
  save();
  return Boolean(item.id);
}

async function advanceManualDeliveries(host, settings) {
  const rows = readJson(MANUAL_DELIVERIES, {});
  const save = () => replaceState(MANUAL_DELIVERIES, rows);
  for (const [key, item] of Object.entries(rows)) {
    if (item.awaiting && Date.now() - item.startedAt < 86400000) continue;
    let result;
    try { result = item.awaiting ? 'failed' : await advanceCoverDelivery(host, item.target, item, settings, save); }
    catch { continue; }
    if (result === 'paused' && item.index + 1 < item.parts.length) {
      try { await sendText(host, item.target.id, continuePrompt(item), item.target); }
      catch { /* 不重复发送提示。 */ }
      continue;
    }
    if (result !== 'pending') {
      delete rows[key];
      save();
    }
  }
}

async function continuePausedDelivery(host, settings, message, requested) {
  const target = { id: chatFor(message), name: nameFor(message), chatType: message.chatType };
  if (!message.senderId) return false;
  const rows = readJson(MANUAL_DELIVERIES, {});
  const candidates = Object.entries(rows).filter(([, row]) => row.awaiting && row.target.id === target.id
    && row.target.chatType === target.chatType && row.senderId === message.senderId && (!requested || row.coverId === requested));
  const state = readProactiveState();
  const active = state.pending;
  const matchesProactive = Boolean(active?.plan?.awaiting && active.target === target.id && active.chatType === target.chatType
    && (!requested || active.coverId === requested));
  if (candidates.length + Number(matchesProactive) !== 1) return false;
  if (matchesProactive) {
    const master = await host.call('persona.read@1', {});
    if (!master?.master?.wxids?.includes(message.senderId)) return false;
    active.plan.continueRequested = true;
    replaceState(PROACTIVE_STATE, state);
    return true;
  }
  const [key, row] = candidates[0];
  if (Date.now() - row.startedAt >= 86400000 || row.index + 1 >= row.parts.length) return false;
  const save = () => replaceState(MANUAL_DELIVERIES, rows);
  if (await enqueueNextPart(host, row.target, row, settings, save) === 'pending') return true;
  delete rows[key];
  save();
  return false;
}

function stageLibraryCover(settings, entry, target) {
  const root = dataRoot(settings);
  const id = require('node:crypto').randomUUID().replace(/-/g, '').slice(0, 16);
  const work = path.join(root, 'work', id);
  fs.mkdirSync(work, { recursive:true });
  fs.copyFileSync(entry.file, path.join(work, 'cover.wav'), fs.constants.COPYFILE_EXCL);
  const durationSec = waveDuration(path.join(work,'cover.wav'));
  const order = { id, status:'ready', hasAudio:true, song:entry.title,
    fullTrack: durationSec > 120, durationSec,
    audioPath:'work/' + id + '/cover.wav', chatType:target.chatType,
    group:{ id:target.id }, via:'breezeblue-proactive-v2', engine:'seedvc', createdAt:new Date().toISOString() };
  const orders = path.join(root, 'orders');
  fs.mkdirSync(orders, { recursive:true });
  fs.writeFileSync(path.join(orders, id + '.json'), JSON.stringify(order), { flag:'wx' });
  return order;
}

async function queueLiked(settings, opts, target, signal) {
  if (opts.proactiveLiked !== true || signal?.aborted) return null;
  const repo = path.dirname(path.dirname(cliPath(settings)));
  const fetcher = path.join(repo, 'tools', 'fetch_song.py');
  const python = settings.python || path.join(repo, 'engine', 'venv', 'Scripts', 'python.exe');
  const credentials = opts.neteaseCookies || path.join(repo, 'cookies.txt');
  if (![fetcher, python, credentials].every(file => path.isAbsolute(file) && fs.existsSync(file))) return null;
  const cache = path.join(dataRoot(settings), 'proactive-cache');
  fs.mkdirSync(cache, { recursive:true });
  const file = path.join(cache, require('node:crypto').randomUUID() + '.mp3');
  const selected = await new Promise(resolve => {
    execFile(python, [fetcher, '--liked', '--pick', 'random', '--out', file], {
      timeout:35000, signal, windowsHide:true, maxBuffer:1024*1024,
      env:{...process.env, BREEZE_COOKIES:credentials, PYTHONIOENCODING:'utf-8'},
    }, (err, stdout) => {
      if (err) return resolve(null);
      try { resolve(JSON.parse(String(stdout || '').trim().split(/\r?\n/).at(-1))); }
      catch { resolve(null); }
    });
  });
  if (!selected?.ok || !selected.title || path.resolve(selected.path || '') !== file || !fs.existsSync(file)
    || signal?.aborted) return null;
  const ffmpeg = path.join(settings.ffmpeg || path.join(repo, 'tools', 'ffmpeg'), 'ffmpeg.exe');
  if (!fs.existsSync(ffmpeg)) return null;
  const wav = file.replace(/\.mp3$/, '.wav');
  const converted = await new Promise(resolve => {
    execFile(ffmpeg, ['-nostdin','-n','-i',file,'-vn','-c:a','pcm_s16le',wav], {
      timeout:30000, signal, windowsHide:true, maxBuffer:1024*1024,
    }, err => resolve(!err));
  });
  if (!converted || signal?.aborted) return null;
  const title = String(selected.title).slice(0,100);
  if ((opts.proactivePlayedTitles || []).some(value => normName(value) === normName(title))) return null;
  const order = await runCover(settings, ['order','--via','breezeblue-proactive-v2','--song',title,
    '--group-id',target.id,'--group-name',target.name,'--chat-type',target.chatType,'--engine',settings.engine], 5000);
  if (!order?.ok || !/^[a-f0-9]{8}$/i.test(order.order?.id || '') || signal?.aborted) return null;
  return { order:order.order, source:wav, title };
}

async function runProactiveCover(host, settings, opts, now = Date.now(),
  listReady = () => runCover(settings, ['list', '--status', 'ready,delivered', '--limit', '500'], 10000), signal) {
  // 主动翻唱默认开启；只有用户显式保存 false 才关闭。没有收件名单时后面不会外发。
  if (opts.proactiveEnabled === false || settings.autoRender === false) return;
  const state = readProactiveState();
  if (state.migrationBlocked) return;
  const idleTime = (opts.proactiveIdleMinutes ?? 120) * 60000;
  let master, gateway, contacts, care, installed;
  try {
    master = await host.call('persona.read@1', {});
    gateway = await host.call('wechat.status@1', {});
    if (!gateway?.bridge?.online || !gateway.bridge.uia || gateway.bridge.accountGuard !== true
      || gateway.bridge.accountOk !== true || !gateway.bridge.accountWxid || !gateway.bridge.account) return;
    contacts = await host.call('contacts.list@1', {});
    care = await host.call('care.context@1', {});
    installed = await host.call('plugins.status@1', {});
  } catch { return; }
  if (installed?.items?.some(plugin => plugin.id === 'breeze-proactive') || contacts?.account !== gateway.bridge.accountWxid) return;
  const names = new Set(care?.whitelist || []);
  const privateIds = new Set(opts.proactivePrivateEnabled === false ? [] : opts.proactiveRecipientIds || []);
  const groupIds = new Set(opts.proactiveGroupIds || []);
  const rows = contacts?.items || [];
  const targets = rows.filter(row => {
    if (!row?.wxid || row.wxid === gateway.bridge.accountWxid || row.wxid === 'filehelper') return false;
    const name = String(row.remark || row.name || '').trim();
    if (!name || rows.some(other => other.wxid !== row.wxid
      && [other.name, other.remark, other.label].some(x => String(x || '').trim() === name))) return false;
    return row.isGroup === true
      ? groupIds.has(row.wxid) && /@chatroom$/i.test(row.wxid) && (names.has(row.wxid) || names.has(name))
      : privateIds.has(row.wxid) && (master?.master?.wxids || []).includes(row.wxid) && !/@chatroom$/i.test(row.wxid);
  }).map(row => ({ id:row.wxid, name:row.remark || row.name, chatType:row.isGroup ? 'group' : 'private' }));
  if (!state.lastTarget && state.cursor && targets.length > 1) {
    targets.push(...targets.splice(0, state.cursor % targets.length));
  }
  if (state.lastTarget && targets.length > 1) {
    const index = targets.findIndex(row => row.id === state.lastTarget);
    if (index >= 0) targets.push(...targets.splice(0, index + 1));
  }
  if (state.pending) {
    const active = state.pending;
    const target = targets.find(row => row.id === active.target);
    if (active.plan) {
      if (!target) {
        state.pending = null;
        replaceState(PROACTIVE_STATE, state);
        return;
      }
      if (opts.proactiveDryRun === true) return;
      const plan = active.plan;
      const save = () => replaceState(PROACTIVE_STATE, state);
      if (plan.awaiting) {
        if (now - plan.startedAt >= 86400000) {
          state.pending = null;
          save();
          return;
        }
        if (!plan.continueRequested || plan.index + 1 >= plan.parts.length) return;
        delete plan.continueRequested;
        try { await enqueueNextPart(host, target, plan, settings, save); }
        catch { /* 不尝试再次投递同一段。 */ }
        return;
      }
      let result;
      try { result = await advanceCoverDelivery(host, target, plan, settings, save, now); }
      catch { return; }
      if (result === 'pending') return;
      if (result === 'paused' && !plan.wav && plan.index + 1 < plan.parts.length) {
        try { await sendText(host, target.id, continuePrompt(plan), target); }
        catch { /* 不重发提示。 */ }
        return;
      }
      state.pending = null;
      save();
      if (['done', 'paused'].includes(result) && opts.proactiveFollowup !== false) {
        const configuredTitle = (opts.proactiveRecipientTitles || []).find(row => row?.id === target.id)?.title;
        const nickname = target.chatType === 'group' ? '大家'
          : String(configuredTitle || master?.ownerName || '主人').trim().slice(0, 30) || '主人';
        const song = '《' + String(active.title || '刚才那首歌').slice(0, 100) + '》';
        const followup = result === 'done' ? '我唱了' + song + '，' + nickname + '觉得好听吗？'
          : '我刚试着唱了' + song + '，' + nickname + '听到了吗？';
        try { await sendText(host, target.id, followup, target); } catch { /* 不重发搭话。 */ }
      }
      return;
    }

    if (!active.id || !targets.some(target => target.id === active.target)) {
      state.pending = null;
      replaceState(PROACTIVE_STATE, state);
      return;
    }
    if (opts.proactiveDryRun === true) return;
    let status;
    try { status = await host.call('message.status@1', { id:active.id }); } catch { return; }
    if (!['failed', 'canceled', 'unconfirmed', 'done'].includes(status?.status)
      && !(status?.status === 'unknown' && now - Number(state.lastAt || 0) >= 600000)) return;
    state.pending = null;
    // 未确认的投递也消耗目标+作品记录，避免下次把同一首再发一遍。
    replaceState(PROACTIVE_STATE, state);
    if (status.confirmed === true && opts.proactiveFollowup !== false) {
      try { await host.call('message.send@1', { chatId:active.target, chatType:active.chatType, name:active.name,
        text:active.title ? '刚才唱的《' + active.title + '》你喜欢吗？' : '刚才那首唱得还行吗？' }); } catch { /* 主动唱歌结果仍保留 */ }
    }
    return;
  }
  if (!targets.length) return;
  const lastInbound = Number(gateway.lastMessageAt || 0);
  if (lastInbound > 0 && now - lastInbound < idleTime) return;
  if (state.render && now - Number(state.render.at || 0) >= 30 * 60000) {
    state.render = null;
    replaceState(PROACTIVE_STATE, state);
  }
  const day = availableNow(opts, now, care?.timezone || 'Asia/Shanghai', state);
  if (!day) return;
  for (const target of targets) {
    let recent;
    const recentInput = { chatId:target.id, chatType:target.chatType, limit:1 };
    try { recent = await host.call('memory.recent@1', recentInput); }
    catch { continue; }
    const activity = Number(recent?.messages?.at(-1)?.ts);
    if (!(activity > 0) || now - activity < idleTime) continue;
    const exactRender = state.render?.target === target.id
      ? readJson(path.join(dataRoot(settings), 'orders', String(state.render.id || '') + '.json'), null) : null;
    const result = exactRender ? { orders:[exactRender] } : await listReady();
    const sent = Array.isArray(state.sent) ? state.sent : [];
    let library = null;
    try { library = libraryEntry(opts, target.id, sent, state); } catch { /* 本地曲库不可读则查看已完成订单 */ }
    const existing = (result?.orders || []).find(row => ['ready','delivered'].includes(row.status)
      && row.hasAudio === true && typeof row.id === 'string'
      && row.group?.id === target.id && row.chatType === target.chatType
      && !sent.includes(target.id + ':order:' + row.id)
      && !(state.likedTitles || []).some(value => normName(value) === normName(row.song)));
    if (opts.proactiveDryRun === true) continue;
    if (state.render && (state.render.target !== target.id || existing?.id !== state.render.id)) continue;
    if (!library && !existing) {
      if (state.render || !(opts.proactiveLiked === true)) continue;
      const busy = await runCover(settings, ['list','--status','pending,making','--limit','5'], 4000);
      if (!busy?.ok || busy.orders?.length) return;
      const queued = await queueLiked(settings, { ...opts, proactivePlayedTitles:state.likedTitles }, target, signal);
      if (!queued) return;
      state.render = { target:target.id, id:queued.order.id, title:queued.title, at:now };
      replaceState(PROACTIVE_STATE, state);
      startRender(settings, queued.order, queued.source);
      return;
    }
    const fromLibrary = library && !state.render;
    const song = fromLibrary ? stageLibraryCover(settings, library, target) : existing;
    if (state.render?.id === song.id) {
      state.likedTitles = [...(Array.isArray(state.likedTitles) ? state.likedTitles : []), state.render.title].slice(-1024);
      state.render = null;
    }
    const sendKey = target.id + (fromLibrary ? ':library:' + library.id : ':order:' + song.id);
    // 先保留额度和多次启动防重记录。请求返回前进程中断时也不会再投递这一首。
    state.pending = { target:target.id, name:target.name, chatType:target.chatType, title:song.song, coverId:song.id, id:'' };
    state.sent = [...sent, sendKey].slice(-1024);
    state.count = state.day === day ? Number(state.count || 0) + 1 : 1;
    state.day = day;
    state.lastAt = now;
    state.lastTarget = target.id;
    replaceState(PROACTIVE_STATE, state);
    try {
      const plan = { ...(await planCover(settings, song.id, true)), index: 0, id: '', startedAt: now };
      state.pending.plan = plan;
      const save = () => replaceState(PROACTIVE_STATE, state);
      save();
      plan.id = await submitCoverPart(host, target, plan, settings, save);
    } catch {
      // 未获回执时保留已经消耗的额度和防重记录。
    }
    if (!state.pending.plan?.id) state.pending = null;
    replaceState(PROACTIVE_STATE, state);
    return;
  }
}

module.exports.runProactiveCover = runProactiveCover;
