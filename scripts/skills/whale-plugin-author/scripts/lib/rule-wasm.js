'use strict';

// 只编译内置规则。作者的 JSON 只会成为常量，不能添加指令、导入或宿主能力。
const { u, i } = require('../../assets/templates/2/wasm-builder');
const { limits } = require('./pluginProtocolRegistry.json');
const DATA = limits.maxInvocationBytes + 16;
const int = value => [0x41, i(value)];
const get = slot => [0x20, u(slot)];
const set = (slot, value) => [value, 0x21, u(slot)];
const op = code => (left, right) => [left, right, code];
const add = op(0x6a), sub = op(0x6b), and = op(0x71), or = op(0x72);
const eq = op(0x46), ne = op(0x47), lt = op(0x49), gt = op(0x4b), le = op(0x4d);
const zero = x => [x, 0x45];
const inc = (slot, delta = 1) => set(slot, add(get(slot), int(delta)));
const byte = (ptr, offset = 0) => [ptr, 0x2d, 0, u(offset)];
const ret = value => [value, 0x0f];
const when = (test, yes, no) => [test, 0x04, 0x40, yes, no ? [0x05, no] : [], 0x0b];
const choose = (test, yes, no) => [yes, no, test, 0x1b];
const loop = (test, body) => [0x02, 0x40, 0x03, 0x40, zero(test), 0x0d, 1, body, 0x0c, 0, 0x0b, 0x0b];
const string = s => [u(Buffer.byteLength(s)), Array.from(Buffer.from(s))];
const vector = items => [u(items.length), items];
function sizeOf(parts) {
  const bytes = parts.flat(Infinity);
  return [u(bytes.length), bytes];
}

function assembler(level) {
  const types = [], imports = [], functions = [], bodies = [], data = [];
  const signature = (args, result) => {
    types.push([0x60, u(args), Array(args).fill(0x7f), result ? [1, 0x7f] : [0]]);
    return u(types.length - 1);
  };
  function define(args, locals, body, result = true) {
    const index = imports.length + functions.length;
    const type = signature(args, result);
    if (typeof body === 'string') imports.push([string('whale_plugin'), string(body), 0, type]);
    else {
      functions.push(type);
      bodies.push(sizeOf([locals ? [1, u(locals), 0x7f] : [0], body, 0x0b]));
    }
    return (...values) => [values, 0x10, u(index)];
  }
  function constant(text) {
    const offset = DATA + data.length;
    for (const b of Buffer.from(text)) data.push(b);
    data.push(0);
    return int(offset);
  }
  const size = define(0, 0, 'input_size'), read = define(1, 0, 'input_byte');
  const emit = level > 1 ? define(1, 0, 'output_byte', false) : null;
  function finish(locals, body) {
    const run = imports.length + functions.length;
    define(0, locals, body);
    const pages = Math.ceil((DATA + data.length) / 65536);
    const section = (id, items) => [id, sizeOf(vector(items))];
    return Buffer.from([
      0, 97, 115, 109, 1, 0, 0, 0,
      section(1, types), section(2, imports), section(3, functions),
      section(5, [[1, u(pages), u(pages)]]),
      section(7, [[string('run'), 0, u(run)]]), section(10, bodies),
      section(11, [[0, int(DATA), 0x0b, u(data.length), data]]),
    ].flat(Infinity));
  }
  return { define, constant, size, read, emit, finish };
}

// 输入从 1 开始，0 表示字段缺失。宿主用 JSON.stringify 编码紧凑信封。
// 逐层找键并跳过完整值，避免把发送者、历史、state 或转义串误当作消息正文。
function envelope({ define, constant, emit }) {
  const p = get(0), q = get(1), n = get(2);
  const is = (ptr, code) => eq(byte(ptr), int(code));
  const next = define(1, 0, [
    when(is(p, 92), ret(add(p, choose(is(add(p,int(1)), 117), int(6), int(2))))),
    add(p, int(1)),
  ]);
  const endString = define(1, 0, [
    inc(0), loop(ne(byte(p), int(34)), set(0, next(p))), p,
  ]);
  const skip = define(1, 1, [
    // q 为未闭合括号数。只在完整值的边界识别分隔符，嵌套结构无需递归。
    loop(byte(p), [
      when(is(p, 34), set(0, endString(p)), [
        when(and(zero(q), or(is(p, 44), or(is(p, 125), is(p, 93)))), ret(p)),
        when(or(is(p,123), is(p,91)), inc(1)),
        when(or(is(p,125), is(p,93)), inc(1,-1)),
      ]),
      inc(0),
    ]), p,
  ]);
  const same = define(3, 0, [
    loop(n, [
      when(ne(byte(p), byte(q)), ret(int(0))), inc(0), inc(1), inc(2,-1),
    ]), int(1),
  ]);
  const field = define(2, 1, [
    when(or(zero(is(p,123)), zero(is(q,34))), ret(int(0))),
    inc(0),
    loop(is(p,34), [
      set(2, add(endString(p),int(2))),
      when(same(p, q, sub(sub(n,p),int(1))), ret(n)),
      set(0, skip(n)),
      when(is(p,44), inc(0)),
    ]),
    int(0),
  ]);
  const member = (object, name) => field(object, constant(JSON.stringify(name)));
  const input = member(int(1),'input'), settings = member(int(1),'settings');
  const fallback = define(2, 0, choose(p, p, q));
  const option = (name, value) => fallback(member(settings, name), constant(JSON.stringify(value)));
  const write = define(2, 0, [loop(lt(p,q), [emit(byte(p)), inc(0)])], false);
  const literal = text => {
    const ptr = constant(text);
    return write(ptr, add(ptr, int(Buffer.byteLength(text))));
  };
  const inside = ptr => write(add(ptr,int(1)), endString(ptr));
  return { next, endString, same, field, member, input, option, fallback, literal, inside };
}

function count(wasm, source) {
  const pos = get(0), total = get(1), end = get(2);
  if (source.unit === 'bytes') return wasm.finish(0, wasm.size());
  return wasm.finish(3, [
    set(2, wasm.size()),
    loop(lt(pos,end), [
      when(ne(and(wasm.read(pos),int(192)),int(128)), inc(1)),
      inc(0),
    ]), total,
  ]);
}

function textTool(wasm, source) {
  const pos = get(0), end = get(1);
  const space = c => or(eq(c,int(32)), and(gt(c,int(8)), lt(c,int(14))));
  const write = wasm.define(2, 0, loop(lt(pos,end), [wasm.emit(byte(pos)), inc(0)]), false);
  function literal(text) {
    const ptr = wasm.constant(text);
    return write(ptr, add(ptr, int(Buffer.byteLength(text))));
  }
  const extra = Buffer.byteLength(source.prefix) + Buffer.byteLength(source.suffix);
  return wasm.finish(2, [
    set(1, wasm.size()),
    source.trim ? [
      loop(lt(pos,end), [when(zero(space(wasm.read(pos))), [0x0c,2]), inc(0)]),
      loop(lt(pos,end), [when(zero(space(wasm.read(sub(end,int(1))))), [0x0c,2]), inc(1,-1)]),
    ] : [],
    when(gt(sub(end,pos),int(limits.maxInvocationBytes-extra)), ret(int(1))),
    literal(source.prefix),
    loop(lt(pos,end), [wasm.emit(wasm.read(pos)), inc(0)]),
    literal(source.suffix), int(0),
  ]);
}

function replyGate(wasm, json, source) {
  const { endString, next, member, input, option, same, literal } = json;
  const pos = get(0), end = get(1), needle = get(2), length = get(3);
  const contains = wasm.define(3, 1, [
    set(3, sub(endString(needle), add(needle,int(1)))),
    when(zero(length), ret(int(0))), inc(2),
    loop(le(add(pos,length),end), [
      when(same(pos,needle,length), ret(int(1))),
      set(0,next(pos)),
    ]), int(0),
  ]);
  const text = member(member(input,'message'),'text');
  return [
    set(0,text), when(zero(pos),[literal('{"action":"pass"}'),ret(int(0))]),
    set(1,endString(pos)), inc(0),
    set(2,add(option('keywords',source.keywords),int(1))),
    loop(eq(byte(needle),int(34)), [
      when(contains(pos,end,needle), [literal(JSON.stringify({action:source.onMatch})), ret(int(0))]),
      set(2,add(endString(needle),int(1))),
      when(eq(byte(needle),int(44)),inc(2)),
    ]),
    literal('{"action":"pass"}'),
  ];
}

function enhance(wasm, json, source, name, max) {
  const { next, member, input, option, inside, literal } = json;
  const p = get(0), n = get(1);
  // 与协议校验器一致，按 Unicode 码点计数。过长时原样保留，不截断用户内容。
  const length = wasm.define(1, 1, [
    inc(0), loop(ne(byte(p),int(34)), [
      when(ne(and(byte(p),int(192)),int(128)),inc(1)),
      set(0,next(p)),
    ]), n,
  ]);
  const text = get(0), prefix = get(1), suffix = get(2);
  return [
    set(0,member(input,name)), when(zero(text),ret(int(1))),
    set(1,option('prefix',source.prefix)), set(2,option('suffix',source.suffix)),
    literal('{"'+name+'":"'),
    when(le(add(length(text),add(length(prefix),length(suffix))),int(max)),
      [inside(prefix), inside(text), inside(suffix)], inside(text)),
    literal('"}'),
  ];
}

function lookup(wasm, json, source) {
  const { field, member, input, fallback, literal, inside } = json;
  const key = member(member(input,'args'),'key');
  const value = field(wasm.constant(JSON.stringify(source.answers)), key);
  return [literal('{"text":"'), inside(fallback(value,wasm.constant(JSON.stringify(source.fallback)))), literal('"}')];
}

function compileRules(manifest, source) {
  const wasm = assembler(manifest.level);
  const [provider] = Object.keys(manifest.provides);
  if (provider === 'tool.run@1') return manifest.level === 1 ? count(wasm,source) : textTool(wasm,source);
  const json = envelope(wasm);
  let body;
  switch (provider) {
    case 'chat.pre_reply@1': body = replyGate(wasm,json,source); break;
    case 'chat.prompt@1': body = enhance(wasm,json,source,'system',64000); break;
    case 'chat.reply@1':
    case 'chat.before_send@1': body = enhance(wasm,json,source,'text',16000); break;
    case 'agent.tool@1': body = lookup(wasm,json,source); break;
    default: throw new Error('规则模板无法生成此入口，请核对 plugin.json 的 provides');
  }
  const pos = get(0), end = get(1);
  return wasm.finish(3, [
    set(1,wasm.size()),
    loop(lt(pos,end), [
      add(pos,int(1)), wasm.read(pos), 0x3a, 0, 0, inc(0),
    ]),
    body, int(0),
  ]);
}

module.exports = { compileRules };
