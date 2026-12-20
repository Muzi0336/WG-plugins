'use strict';

/**
 * 接话窗口（followup-window）—— whale-plugin/1 3 级受限 Wasm 参考实现。
 *
 * 输入信封 {capability, input, settings, state}；输出与 plugin.wasm 逐字节一致：
 *   chat.reply@1      → {state:{left,interrupted}, text:<input.text>}
 *   chat.pre_reply@1  → {action:'pass'|'wake', state?}
 * 状态由宿主按「插件 + 会话」隔离保存，插件每次把完整 state 交回去。
 */

const TURNS = 3;
const WINDOW_MS = 180000;
const MAX_TEXT_BYTES = 900;      // ≈300 个汉字
const MAX_QUESTION_BYTES = 240;  // ≈80 个汉字

/** 纯捧场，不值得为它再开一轮 */
const ACKS = [
  '好', '好的', '好滴', '好吧', '嗯', '嗯嗯', '哦', '行', '可以', '收到',
  '谢谢', '谢了', '哈哈', '哈哈哈', '哈', '666', '牛', '厉害', 'ok',
];

/** 明确的「还在跟我说」信号 */
const CUES = [
  '为啥', '为什么', '怎么', '咋', '啥意思', '什么意思', '然后', '还有',
  '继续', '不对', '不是', '所以', '帮我', '再来', '换个', '说说', '解释',
  '行不行', '可以吗', '能不能', '是不是', '对不对', '什么', '哪',
  '多少', '如何', '看看', '看下', '给我', '发我', '人呢', '在吗',
  '刚才', '刚刚', '你说', '你刚', '觉得', '认为', '咋办', '怎么办',
];

/** 句首连接词：接着上句往下说 */
const CONNECTIVES = ['然后', '还有', '所以', '可是', '但是', '不过', '对了', '不是'];

const ASK_VERBS = ['帮', '说', '看', '发', '来'];
const QUESTION_MARKS = ['?', '？', '吗', '呢', '吧'];

const bytes = (text) => Buffer.byteLength(text, 'utf8');

function wake(left) {
  return { action: 'wake', state: { left: Math.max(0, left - 1), interrupted: false, following: true } };
}

function pass(state) {
  return state ? { action: 'pass', state } : { action: 'pass' };
}

function isAck(text) {
  const t = String(text).trim().toLowerCase();
  return ACKS.includes(t);
}

function endsWithQuestion(text) {
  const t = String(text).trim();
  return t.endsWith('?') || t.endsWith('？');
}

function hasCue(text) {
  const t = String(text);
  for (const cue of CUES) if (t.includes(cue)) return true;
  if (t.includes('你') || t.includes('您')) {
    if (QUESTION_MARKS.some((m) => t.includes(m))) return true;
    if (ASK_VERBS.some((v) => t.includes(v))) return true;
  }
  return CONNECTIVES.some((c) => t.startsWith(c));
}

/**
 * @param {object} envelope 原生信封 {capability, input, settings, state}
 * @returns {{action?:string, state?:object, text?:string}}
 */
function decide(envelope) {
  const capability = String(envelope?.capability || '');
  const input = envelope?.input || {};
  const st = envelope?.state || {};
  const msg = input.message || {};
  const left = Number.isInteger(st.left) ? st.left : 0;
  const interrupted = st.interrupted === true;
  const last = input.lastBot || null;

  // 被插件唤醒的回复沿用扣减后的额度，普通回复开启新窗口。
  if (capability === 'chat.reply@1') {
    const replyLeft = st.following === true ? left : TURNS;
    return {
      state: { left: replyLeft, interrupted: false },
      text: typeof input.text === 'string' ? input.text : '',
    };
  }

  if (!last || !last.targetId) return pass();
  if (msg.atMe === true) return pass({ left: TURNS, interrupted: false });
  if (String(msg.senderId || '') !== String(last.targetId)) return pass({ left, interrupted: true });
  if (interrupted || left <= 0) return pass();

  const now = Number(input.now) || 0;
  const at = Number(last.at) || 0;
  if (!at || now - at > WINDOW_MS) return pass();

  if (Array.isArray(msg.mentionedNames) && msg.mentionedNames.length) {
    return pass({ left, interrupted: true });
  }

  const text = String(msg.text || '');
  if (!text || bytes(text) > MAX_TEXT_BYTES) return pass();
  if (/^https?:\/\//i.test(text)) return pass();
  if (isAck(text)) return pass();
  if (endsWithQuestion(last.text) && bytes(text) <= MAX_QUESTION_BYTES) return wake(left);
  if (hasCue(text)) return wake(left);
  return pass();
}

module.exports = { decide, ACKS, CUES, CONNECTIVES, TURNS, WINDOW_MS, MAX_TEXT_BYTES, MAX_QUESTION_BYTES };
