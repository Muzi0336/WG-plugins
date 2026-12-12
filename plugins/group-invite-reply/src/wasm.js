'use strict';

/*
 * group-invite-reply 的三级 Wasm 没有宿主调用能力。输入信封固定为：
 * {capability,input,settings,state}，这里按宿主 JSON.stringify 的字段形状扫描，
 * 只实现本插件需要的字符串、布尔值和名单判断，不执行任意 JavaScript。
 */

const BLOCK = 0x02;
const LOOP = 0x03;
const IF = 0x04;
const ELSE = 0x05;
const END = 0x0b;
const BR = 0x0c;
const BR_IF = 0x0d;
const RETURN = 0x0f;
const CALL = 0x10;
const LOCAL_GET = 0x20;
const LOCAL_SET = 0x21;
const GLOBAL_SET = 0x24;
const I32_LOAD8_U = 0x2d;
const I32_CONST = 0x41;
const EQZ = 0x45;
const I32_EQ = 0x46;
const I32_NE = 0x47;
const I32_LT_S = 0x48;
const I32_GT_S = 0x4a;
const I32_LE_S = 0x4c;
const I32_GE_S = 0x4e;
const I32_ADD = 0x6a;
const I32_SUB = 0x6b;
const I32_AND = 0x71;
const I32_OR = 0x72;

class Code {
  constructor() {
    this.bytes = [];
    this.patches = [];
  }

  u8(...values) {
    for (const value of values) this.bytes.push(value & 0xff);
    return this;
  }

  uleb(value) {
    let n = value >>> 0;
    do {
      let b = n & 0x7f;
      n >>>= 7;
      if (n) b |= 0x80;
      this.bytes.push(b);
    } while (n);
    return this;
  }

  sleb(value) {
    let n = value | 0;
    let more = true;
    while (more) {
      let b = n & 0x7f;
      n >>= 7;
      more = !((n === 0 && (b & 0x40) === 0) || (n === -1 && (b & 0x40) !== 0));
      if (more) b |= 0x80;
      this.bytes.push(b);
    }
    return this;
  }

  i32(value) {
    this.bytes.push(I32_CONST);
    return this.sleb(value);
  }

  localGet(index) {
    this.bytes.push(LOCAL_GET);
    return this.uleb(index);
  }

  localSet(index) {
    this.bytes.push(LOCAL_SET);
    return this.uleb(index);
  }

  globalGet(index) {
    this.bytes.push(0x23);
    return this.uleb(index);
  }

  globalSet(index) {
    this.bytes.push(GLOBAL_SET);
    return this.uleb(index);
  }

  call(name) {
    this.bytes.push(CALL, 0);
    this.patches.push({ pos: this.bytes.length - 1, name });
    return this;
  }

  op(code) {
    this.bytes.push(code);
    return this;
  }

  load8() {
    return this.u8(I32_LOAD8_U, 0, 0);
  }

  br(depth) {
    this.bytes.push(BR);
    return this.uleb(depth);
  }

  brIf(depth) {
    this.bytes.push(BR_IF);
    return this.uleb(depth);
  }

  ret() {
    return this.op(RETURN);
  }

  if_(then, otherwise) {
    this.u8(IF, 0x40);
    then(this);
    if (otherwise) {
      this.u8(ELSE);
      otherwise(this);
    }
    return this.u8(END);
  }

  block(fn) {
    this.u8(BLOCK, 0x40);
    fn(this);
    return this.u8(END);
  }

  loop(fn) {
    this.u8(LOOP, 0x40);
    fn(this);
    return this.u8(END);
  }
}

function packConstants() {
  const parts = [];
  const table = {};
  let offset = 0;
  const put = (name, text) => {
    const bytes = Buffer.from(text, 'utf8');
    table[name] = { ptr: offset, len: bytes.length };
    parts.push(bytes);
    offset += bytes.length;
  };

  put('platform', '"platform":');
  put('chatType', '"chatType":');
  put('chatId', '"chatId":');
  put('groups', '"groups":');
  put('atMe', '"atMe":');
  put('replyToBot', '"replyToBot":');
  put('text', '"text":');
  put('enabled', '"enabled":');
  put('phrases', '"phrases":');
  put('mentionedNames', '"mentionedNames":');
  put('wechat', 'wechat');
  put('group', 'group');
  put('pass', '{"action":"pass"}');
  put('skip', '{"action":"skip"}');
  put('wake', '{"action":"wake"}');
  return { data: Buffer.concat(parts), table };
}

function functionType(params, result) {
  return [0x60, params.length, ...params, ...(result === null ? [0] : [1, result])];
}

class ModuleBuilder {
  constructor(constants) {
    this.constants = constants;
    this.functions = [];
    this.types = [
      functionType([], 0x7f),
      functionType([0x7f], 0x7f),
      functionType([0x7f], null),
      functionType([0x7f, 0x7f], 0x7f),
      functionType([0x7f, 0x7f, 0x7f], 0x7f),
      functionType([0x7f, 0x7f, 0x7f, 0x7f], 0x7f),
      functionType([0x7f, 0x7f, 0x7f, 0x7f, 0x7f], 0x7f),
      functionType([0x7f, 0x7f], null),
    ];
  }

  add(name, type, locals, body) {
    const code = new Code();
    body(code);
    this.functions.push({ name, type, locals, code });
    return this;
  }

  constant(name) {
    return this.constants.table[name];
  }

  emitConstant(code, name) {
    const item = this.constant(name);
    code.i32(item.ptr).i32(item.len).call('emitRange');
    return code;
  }

  assemble(debug = false) {
    const index = Object.create(null);
    index.input_size = 0;
    index.input_byte = 1;
    index.output_byte = 2;
    this.functions.forEach((fn, i) => { index[fn.name] = i + 3; });
    for (const fn of this.functions) {
      for (const patch of fn.code.patches) fn.code.bytes[patch.pos] = index[patch.name];
    }

    const importDefs = [
      ['input_size', 0],
      ['input_byte', 1],
      ['output_byte', 2],
    ];
    const imports = importDefs.map(([name, type]) => {
      const module = Buffer.from('whale_plugin');
      const field = Buffer.from(name);
      return [...lea(module.length), ...module, ...lea(field.length), ...field, 0x00, type];
    });
    const bodies = this.functions.map(fn => {
      const groups = [];
      for (const type of fn.locals) {
        const last = groups[groups.length - 1];
        if (last && last.type === type) last.count++;
        else groups.push({ count: 1, type });
      }
      const locals = [...lea(groups.length), ...groups.flatMap(group => [group.count, group.type])];
      const body = [...locals, ...fn.code.bytes, END];
      return [...lea(body.length), ...body];
    });
    const data = this.constants.data;
    const dataSegment = [0x00, 0x41, 0x00, 0x0b, ...lea(data.length), ...data];
    const exports = [[...lea(3), ...utf8('run'), 0x00, index.run]];
    if (debug) {
      for (const fn of this.functions) {
        if (fn.name === 'run') continue;
        exports.push([...lea(Buffer.byteLength(fn.name)), ...utf8(fn.name), 0x00, index[fn.name]]);
      }
    }
    return Buffer.from([
      0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
      ...section(0x01, vec(this.types)),
      ...section(0x02, vec(imports)),
      ...section(0x03, vec(this.functions.map(fn => [fn.type]))),
      ...section(0x05, vec([[0x01, 0x01, 0x01]])),
      ...section(0x06, vec([[0x7f, 0x01, 0x41, 0x00, 0x0b]])),
      ...section(0x07, vec(exports)),
      ...section(0x0a, vec(bodies)),
      ...section(0x0b, vec([dataSegment])),
    ]);
  }
}

function lea(value) {
  const out = [];
  let n = value >>> 0;
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return out;
}

function utf8(text) {
  return [...Buffer.from(text, 'utf8')];
}

function vec(items) {
  return [...lea(items.length), ...items.flat()];
}

function section(id, payload) {
  return [id, ...lea(payload.length), ...payload];
}

function build(debug = false) {
  const constants = packConstants();
  const b = new ModuleBuilder(constants);
  const K = name => b.constant(name);
  const pass = e => b.emitConstant(e, 'pass').i32(0).ret();

  // 3: matchRange(inputPos, memoryPtr, len) -> i32
  b.add('matchRange', 4, [0x7f], e => {
    e.i32(0).localSet(3);
    e.block(out => out.loop(loop => {
      loop.localGet(3).localGet(2).op(I32_GE_S).brIf(1);
      loop.localGet(0).localGet(3).op(I32_ADD).call('input_byte');
      loop.localGet(1).localGet(3).op(I32_ADD).load8();
      loop.op(I32_NE).if_(t => t.i32(0).ret());
      loop.localGet(3).i32(1).op(I32_ADD).localSet(3);
      loop.br(0);
    }));
    e.i32(1);
  });

  // 4: findSub(start, memoryPtr, len) -> i32
  b.add('findSub', 4, [0x7f], e => {
    e.localGet(0).localSet(3);
    e.block(out => out.loop(loop => {
      loop.localGet(3).localGet(2).op(I32_ADD).call('input_size').op(I32_GT_S).brIf(1);
      loop.localGet(3).localGet(1).localGet(2).call('matchRange').if_(t => t.localGet(3).ret());
      loop.localGet(3).i32(1).op(I32_ADD).localSet(3);
      loop.br(0);
    }));
    e.i32(-1);
  });

  // 5: skipSpaces(pos) -> i32
  b.add('skipSpaces', 1, [0x7f, 0x7f], e => {
    e.localGet(0).localSet(1);
    e.block(out => out.loop(loop => {
      loop.localGet(1).call('input_byte').localSet(2);
      loop.localGet(2).i32(32).op(I32_EQ);
      loop.localGet(2).i32(9).op(I32_EQ).op(I32_OR);
      loop.localGet(2).i32(10).op(I32_EQ).op(I32_OR);
      loop.localGet(2).i32(13).op(I32_EQ).op(I32_OR);
      loop.op(EQZ).brIf(1);
      loop.localGet(1).i32(1).op(I32_ADD).localSet(1);
      loop.br(0);
    }));
    e.localGet(1);
  });

  // 6: findKey(memoryPtr, len) -> value start after colon
  b.add('findKey', 3, [0x7f], e => {
    e.i32(0).localGet(0).localGet(1).call('findSub').localSet(2);
    e.localGet(2).i32(-1).op(I32_EQ).if_(t => t.i32(-1).ret());
    e.localGet(2).localGet(1).op(I32_ADD).call('skipSpaces');
  });

  // 7: extractString(memoryPtr, len) -> content pos; global 0 = escaped byte length
  b.add('extractString', 3, [0x7f, 0x7f, 0x7f, 0x7f], e => {
    e.localGet(0).localGet(1).call('findKey').localSet(2);
    e.localGet(2).i32(-1).op(I32_EQ).if_(t => t.i32(-1).ret());
    e.localGet(2).call('input_byte').i32(34).op(I32_NE).if_(t => t.i32(-1).ret());
    e.localGet(2).i32(1).op(I32_ADD).localSet(3);
    e.localGet(3).localSet(4);
    e.block(out => out.loop(loop => {
      loop.localGet(4).call('input_byte').localSet(5);
      loop.localGet(5).i32(-1).op(I32_EQ).if_(t => t.i32(-1).ret());
      loop.localGet(5).i32(34).op(I32_EQ).if_(t => {
        t.localGet(4).localGet(3).op(I32_SUB).globalSet(0);
        t.localGet(3).ret();
      });
      loop.localGet(5).i32(92).op(I32_EQ).if_(
        t => t.localGet(4).i32(2).op(I32_ADD).localSet(4),
        u => u.localGet(4).i32(1).op(I32_ADD).localSet(4),
      );
      loop.br(0);
    }));
    e.i32(-1);
  });

  // 8: extractBool(memoryPtr, len) -> 1 true, 2 false, 0 missing/other
  b.add('extractBool', 3, [0x7f, 0x7f], e => {
    e.localGet(0).localGet(1).call('findKey').localSet(2);
    e.localGet(2).i32(-1).op(I32_EQ).if_(t => t.i32(0).ret());
    e.localGet(2).call('input_byte').localSet(3);
    e.localGet(3).i32(116).op(I32_EQ).if_(t => t.i32(1).ret());
    e.localGet(3).i32(102).op(I32_EQ).if_(t => t.i32(2).ret());
    e.i32(0);
  });

  // 9: arrayNonEmpty(memoryPtr, len) -> i32
  b.add('arrayNonEmpty', 3, [0x7f, 0x7f], e => {
    e.localGet(0).localGet(1).call('findKey').localSet(2);
    e.localGet(2).i32(-1).op(I32_EQ).if_(t => t.i32(0).ret());
    e.localGet(2).call('input_byte').i32(91).op(I32_NE).if_(t => t.i32(0).ret());
    e.localGet(2).i32(1).op(I32_ADD).call('skipSpaces').localSet(2);
    e.localGet(2).call('input_byte').i32(93).op(I32_NE);
  });

  // 10: rangeEq(inputPosA, inputPosB, len) -> i32
  b.add('rangeEq', 4, [0x7f], e => {
    e.i32(0).localSet(3);
    e.block(out => out.loop(loop => {
      loop.localGet(3).localGet(2).op(I32_GE_S).brIf(1);
      loop.localGet(0).localGet(3).op(I32_ADD).call('input_byte');
      loop.localGet(1).localGet(3).op(I32_ADD).call('input_byte');
      loop.op(I32_NE).if_(t => t.i32(0).ret());
      loop.localGet(3).i32(1).op(I32_ADD).localSet(3);
      loop.br(0);
    }));
    e.i32(1);
  });

  // 11: emitRange(memoryPtr, len)
  b.add('emitRange', 7, [0x7f], e => {
    e.i32(0).localSet(2);
    e.block(out => out.loop(loop => {
      loop.localGet(2).localGet(1).op(I32_GE_S).brIf(1);
      loop.localGet(0).localGet(2).op(I32_ADD).load8().call('output_byte');
      loop.localGet(2).i32(1).op(I32_ADD).localSet(2);
      loop.br(0);
    }));
  });

  // 12: wsLenAt(inputPos) -> UTF-8 byte length of a supported whitespace code point
  b.add('wsLenAt', 1, [0x7f], e => {
    e.localGet(0).call('input_byte').localSet(1);
    for (const value of [32, 9, 10, 13, 11, 12]) {
      e.localGet(1).i32(value).op(I32_EQ).if_(t => t.i32(1).ret());
    }
    // JSON.stringify 将垂直制表符编码为六字节的 \u000b。
    e.localGet(1).i32(92).op(I32_EQ).if_(t => {
      t.i32(1);
      for (const [i, byte] of Buffer.from('u000b').entries()) {
        t.localGet(0).i32(i + 1).op(I32_ADD).call('input_byte').i32(byte).op(I32_EQ).op(I32_AND);
      }
      t.if_(u => u.i32(6).ret());
    });
    for (const value of [110, 114, 116, 102]) {
      e.localGet(1).i32(92).op(I32_EQ);
      e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(value).op(I32_EQ).op(I32_AND)
        .if_(t => t.i32(2).ret());
    }
    e.localGet(1).i32(0xc2).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(0xa0).op(I32_EQ).op(I32_AND)
      .if_(t => t.i32(2).ret());
    e.localGet(1).i32(0xe3).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(0x80).op(I32_EQ).op(I32_AND);
    e.localGet(0).i32(2).op(I32_ADD).call('input_byte').i32(0x80).op(I32_EQ).op(I32_AND)
      .if_(t => t.i32(3).ret());
    e.localGet(1).i32(0xe1).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(0x9a).op(I32_EQ).op(I32_AND);
    e.localGet(0).i32(2).op(I32_ADD).call('input_byte').i32(0x80).op(I32_EQ).op(I32_AND)
      .if_(t => t.i32(3).ret());
    e.localGet(1).i32(0xe2).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(0x80).op(I32_EQ).op(I32_AND);
    e.localGet(0).i32(2).op(I32_ADD).call('input_byte').localSet(1);
    e.localGet(1).i32(0x80).op(I32_GE_S);
    e.localGet(1).i32(0x8a).op(I32_LE_S).op(I32_AND).op(I32_AND)
      .if_(t => t.i32(3).ret());
    e.localGet(0).call('input_byte').i32(0xe2).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(0x80).op(I32_EQ).op(I32_AND);
    e.localGet(1).i32(0xa8).op(I32_EQ);
    e.localGet(1).i32(0xa9).op(I32_EQ).op(I32_OR);
    e.localGet(1).i32(0xaf).op(I32_EQ).op(I32_OR).op(I32_AND)
      .if_(t => t.i32(3).ret());
    e.localGet(0).call('input_byte').i32(0xe2).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(0x81).op(I32_EQ).op(I32_AND);
    e.localGet(1).i32(0x9f).op(I32_EQ).op(I32_AND)
      .if_(t => t.i32(3).ret());
    e.localGet(0).call('input_byte').i32(0xef).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(0xbb).op(I32_EQ).op(I32_AND);
    e.localGet(1).i32(0xbf).op(I32_EQ).op(I32_AND)
      .if_(t => t.i32(3).ret());
    e.i32(0);
  });

  // 13: trimLeft(pos, len) -> new pos
  b.add('trimLeft', 3, [0x7f, 0x7f, 0x7f], e => {
    e.localGet(0).localSet(2);
    e.localGet(0).localGet(1).op(I32_ADD).localSet(3);
    e.block(out => out.loop(loop => {
      loop.localGet(2).localGet(3).op(I32_GE_S).brIf(1);
      loop.localGet(2).call('wsLenAt').localSet(4);
      loop.localGet(4).op(EQZ).if_(t => t.localGet(2).ret());
      loop.localGet(2).localGet(4).op(I32_ADD).localSet(2);
      loop.br(0);
    }));
    e.localGet(2);
  });

  // 14: trimRight(pos, len) -> new len
  b.add('trimRight', 3, [0x7f, 0x7f], e => {
    e.localGet(0).localGet(1).op(I32_ADD).localSet(2);
    e.block(out => out.loop(loop => {
      loop.localGet(2).localGet(0).op(I32_LE_S).brIf(1);
      loop.localGet(2).i32(1).op(I32_SUB).call('input_byte').localSet(3);
      for (const value of [32, 9, 10, 13, 11, 12]) {
        loop.localGet(3).i32(value).op(I32_EQ).if_(t => {
          t.localGet(2).i32(1).op(I32_SUB).localSet(2);
          t.br(1);
        });
      }
      loop.localGet(2).localGet(0).op(I32_SUB).i32(2).op(I32_GE_S);
      loop.localGet(2).i32(2).op(I32_SUB).call('input_byte').i32(0xc2).op(I32_EQ).op(I32_AND);
      loop.localGet(3).i32(0xa0).op(I32_EQ).op(I32_AND).if_(t => {
        t.localGet(2).i32(2).op(I32_SUB).localSet(2);
        t.br(1);
      });
      loop.localGet(2).localGet(0).op(I32_SUB).i32(3).op(I32_GE_S);
      loop.localGet(2).i32(3).op(I32_SUB).call('input_byte').i32(0xe3).op(I32_EQ).op(I32_AND);
      loop.localGet(2).i32(2).op(I32_SUB).call('input_byte').i32(0x80).op(I32_EQ).op(I32_AND);
      loop.localGet(3).i32(0x80).op(I32_EQ).op(I32_AND).if_(t => {
        t.localGet(2).i32(3).op(I32_SUB).localSet(2);
        t.br(1);
      });
      loop.localGet(2).localGet(0).op(I32_SUB).i32(2).op(I32_GE_S).if_(t => {
        t.localGet(2).i32(2).op(I32_SUB).call('wsLenAt').localSet(3);
        t.localGet(3).i32(2).op(I32_EQ).if_(u => {
          u.localGet(2).i32(2).op(I32_SUB).localSet(2);
          u.br(2);
        });
      });
      loop.localGet(2).localGet(0).op(I32_SUB).i32(3).op(I32_GE_S).if_(t => {
        t.localGet(2).i32(3).op(I32_SUB).call('wsLenAt').localSet(3);
        t.localGet(3).i32(3).op(I32_EQ).if_(u => {
          u.localGet(2).i32(3).op(I32_SUB).localSet(2);
          u.br(2);
        });
      });
      loop.localGet(2).localGet(0).op(I32_SUB).i32(6).op(I32_GE_S).if_(t => {
        t.localGet(2).i32(6).op(I32_SUB).call('wsLenAt').i32(6).op(I32_EQ).if_(u => {
          u.localGet(2).i32(6).op(I32_SUB).localSet(2);
          u.br(2);
        });
      });
      loop.br(1);
    }));
    e.localGet(2).localGet(0).op(I32_SUB);
  });

  // 15: stripTailPunct(pos, len) -> new len
  b.add('stripTailPunct', 3, [0x7f, 0x7f, 0x7f, 0x7f, 0x7f, 0x7f], e => {
    e.localGet(0).localGet(1).op(I32_ADD).localSet(2);
    e.block(out => out.loop(loop => {
      loop.localGet(2).localGet(0).op(I32_LE_S).brIf(1);
      loop.i32(0).localSet(6);
      loop.localGet(2).i32(1).op(I32_SUB).call('input_byte').localSet(3);
      loop.localGet(3).i32(33).op(I32_EQ);
      loop.localGet(3).i32(63).op(I32_EQ).op(I32_OR).if_(t => {
        t.localGet(2).i32(1).op(I32_SUB).localSet(2);
        t.i32(1).localSet(6);
      });
      loop.localGet(6).op(EQZ);
      loop.localGet(2).localGet(0).op(I32_SUB).i32(3).op(I32_GE_S).op(I32_AND).if_(t => {
        t.localGet(2).i32(3).op(I32_SUB).call('input_byte').localSet(3);
        t.localGet(2).i32(2).op(I32_SUB).call('input_byte').localSet(4);
        t.localGet(2).i32(1).op(I32_SUB).call('input_byte').localSet(5);
        t.localGet(3).i32(0xe3).op(I32_EQ);
        t.localGet(4).i32(0x80).op(I32_EQ).op(I32_AND);
        t.localGet(5).i32(0x82).op(I32_EQ).op(I32_AND).if_(u => {
          u.localGet(2).i32(3).op(I32_SUB).localSet(2);
          u.i32(1).localSet(6);
        });
        t.localGet(6).op(EQZ).if_(u => {
          u.localGet(3).i32(0xef).op(I32_EQ);
          u.localGet(4).i32(0xbc).op(I32_EQ).op(I32_AND);
          u.localGet(5).i32(0x81).op(I32_EQ);
          u.localGet(5).i32(0x9f).op(I32_EQ).op(I32_OR).op(I32_AND).if_(v => {
            v.localGet(2).i32(3).op(I32_SUB).localSet(2);
            v.i32(1).localSet(6);
          });
        });
      });
      loop.localGet(6).op(EQZ).brIf(1);
      loop.br(0);
    }));
    e.localGet(2).localGet(0).op(I32_SUB);
  });

  // 16: separatorLen(inputPos, mode) -> byte length; mode 0 uses whitespace too
  b.add('separatorLen', 3, [0x7f], e => {
    e.localGet(0).call('input_byte').localSet(2);
    for (const value of [44, 13, 10]) {
      e.localGet(2).i32(value).op(I32_EQ).if_(t => t.i32(1).ret());
    }
    e.localGet(2).i32(0xef).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').i32(0xbc).op(I32_EQ).op(I32_AND);
    e.localGet(0).i32(2).op(I32_ADD).call('input_byte').i32(0x8c).op(I32_EQ).op(I32_AND)
      .if_(t => t.i32(3).ret());
    e.localGet(2).i32(92).op(I32_EQ);
    e.localGet(0).i32(1).op(I32_ADD).call('input_byte').localSet(2);
    e.localGet(2).i32(110).op(I32_EQ);
    e.localGet(2).i32(114).op(I32_EQ).op(I32_OR).op(I32_AND)
      .if_(t => t.i32(2).ret());
    e.localGet(1).op(EQZ).if_(t => {
      t.localGet(0).call('wsLenAt').localSet(2);
      t.localGet(2).if_(u => u.localGet(2).ret());
    });
    e.i32(0);
  });

  // 17: tokenMatches(setPos, start, end, targetPos, targetLen) -> i32
  b.add('tokenMatches', 6, [0x7f, 0x7f, 0x7f, 0x7f], e => {
    e.localGet(0).localGet(1).op(I32_ADD).localSet(5);
    e.localGet(2).localGet(1).op(I32_SUB).localSet(6);
    e.localGet(6).op(EQZ).if_(t => t.i32(0).ret());
    e.localGet(5).localGet(6).call('trimLeft').localSet(7);
    e.localGet(6).localGet(7).localGet(5).op(I32_SUB).op(I32_SUB).localSet(6);
    e.localGet(7).localGet(6).call('trimRight').localSet(6);
    e.localGet(6).localGet(4).op(I32_NE).if_(t => t.i32(0).ret());
    e.localGet(7).localGet(3).localGet(4).call('rangeEq');
  });

  // 18: splitContains(setPos, setLen, targetPos, targetLen, mode) -> i32
  b.add('splitContains', 6, [0x7f, 0x7f, 0x7f, 0x7f, 0x7f], e => {
    e.i32(0).localSet(5);
    e.i32(0).localSet(6);
    e.block(out => out.loop(loop => {
      loop.localGet(5).localGet(1).op(I32_GE_S).if_(t => {
        t.localGet(6).localGet(5).op(I32_LT_S).if_(u => {
          u.localGet(0).localGet(6).localGet(5).localGet(2).localGet(3)
            .call('tokenMatches').if_(v => v.i32(1).ret());
        });
        t.i32(0).ret();
      });
      loop.localGet(0).localGet(5).op(I32_ADD).localGet(4).call('separatorLen').localSet(7);
      loop.localGet(7).op(EQZ).if_(t => {
        t.localGet(5).i32(1).op(I32_ADD).localSet(5);
        t.br(1);
      });
      loop.localGet(6).localGet(5).op(I32_LT_S).if_(t => {
        t.localGet(0).localGet(6).localGet(5).localGet(2).localGet(3)
          .call('tokenMatches').if_(u => u.i32(1).ret());
      });
      loop.localGet(5).localGet(7).op(I32_ADD).localSet(5);
      loop.block(skip => skip.loop(inner => {
        inner.localGet(0).localGet(5).op(I32_ADD).localGet(4).call('separatorLen').localSet(7);
        inner.localGet(7).op(EQZ).brIf(1);
        inner.localGet(5).localGet(7).op(I32_ADD).localSet(5);
        inner.br(0);
      }));
      loop.localGet(5).localSet(6);
      loop.br(0);
    }));
    e.i32(0);
  });

  // 19: run() -> i32
  b.add('run', 0, new Array(20).fill(0x7f), e => {
    e.i32(K('enabled').ptr).i32(K('enabled').len).call('extractBool').localSet(0);
    e.localGet(0).i32(2).op(I32_EQ).if_(pass);

    e.i32(K('platform').ptr).i32(K('platform').len).call('extractString').localSet(1);
    e.localGet(1).i32(-1).op(I32_EQ).if_(pass);
    e.localGet(1).i32(K('wechat').ptr).i32(K('wechat').len).call('matchRange').op(EQZ).if_(pass);

    e.i32(K('chatType').ptr).i32(K('chatType').len).call('extractString').localSet(2);
    e.localGet(2).i32(-1).op(I32_EQ).if_(pass);
    e.localGet(2).i32(K('group').ptr).i32(K('group').len).call('matchRange').op(EQZ).if_(pass);

    e.i32(K('groups').ptr).i32(K('groups').len).call('extractString').localSet(3);
    e.localGet(3).i32(-1).op(I32_EQ).if_(pass);
    e.globalGet(0).localSet(4);

    e.i32(K('chatId').ptr).i32(K('chatId').len).call('extractString').localSet(5);
    e.localGet(5).i32(-1).op(I32_EQ).if_(pass);
    e.globalGet(0).localSet(6);
    e.localGet(3).localGet(4).localGet(5).localGet(6).i32(1).call('splitContains').op(EQZ).if_(pass);

    e.i32(K('atMe').ptr).i32(K('atMe').len).call('extractBool').i32(1).op(I32_EQ).if_(pass);
    e.i32(K('replyToBot').ptr).i32(K('replyToBot').len).call('extractBool').i32(1).op(I32_EQ).if_(pass);
    e.i32(K('mentionedNames').ptr).i32(K('mentionedNames').len).call('arrayNonEmpty').if_(pass);

    e.i32(K('text').ptr).i32(K('text').len).call('extractString').localSet(10);
    e.localGet(10).i32(-1).op(I32_EQ).if_(pass);
    e.globalGet(0).localSet(11);
    e.localGet(10).localGet(11).call('trimLeft').localSet(14);
    e.localGet(11).localGet(14).localGet(10).op(I32_SUB).op(I32_SUB).localSet(11);
    e.localGet(14).localSet(10);
    e.localGet(10).localGet(11).call('trimRight').localSet(11);
    e.localGet(10).localGet(11).call('stripTailPunct').localSet(11);
    e.localGet(10).localGet(11).call('trimRight').localSet(11);
    e.localGet(11).op(EQZ).if_(pass);

    e.i32(K('phrases').ptr).i32(K('phrases').len).call('extractString').localSet(12);
    e.localGet(12).i32(-1).op(I32_EQ).if_(pass);
    e.globalGet(0).localSet(13);
    e.localGet(12).localGet(13).localGet(10).localGet(11).i32(1).call('splitContains').if_(t => {
      b.emitConstant(t, 'wake').i32(0).ret();
    });
    pass(e);
  });

  return b.assemble(debug);
}

function run(wasmBytes, payload) {
  const input = Buffer.from(JSON.stringify(payload), 'utf8');
  const output = [];
  const instance = new WebAssembly.Instance(new WebAssembly.Module(wasmBytes), {
    whale_plugin: {
      input_size: () => input.length,
      input_byte: index => index >= 0 && index < input.length ? input[index] : -1,
      output_byte: value => output.push(value & 0xff),
    },
  });
  if (instance.exports.run() !== 0) throw new Error('plugin.wasm run returned non-zero');
  return JSON.parse(Buffer.from(output).toString('utf8'));
}

module.exports = { build, run };
