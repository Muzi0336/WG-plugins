'use strict';

// 仅预警。协议的入口大小上限仍由清单校验器执行。
const ENTRY_WARNING = 1024 * 1024;
const BASE64_WARNING = 256 * 1024;
const MIN_SEGMENT = 4096;

// 在已读取的入口字节上单次扫描。避免为大图片再复制源码、解码或保留匹配内容。
const alphabet = new Uint8Array(256);
for (const byte of Buffer.from('ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/')) {
  alphabet[byte] = 1;
}

function nodeEntryWarning(entry) {
  if (entry.length < BASE64_WARNING) return null;
  let base64Bytes = 0;
  let segments = 0;
  let start = 0;
  for (let i = 0; i <= entry.length; i++) {
    if (alphabet[entry[i]]) continue;
    // 等号仅可能在末尾补齐，避免把注释分隔线算作资源。
    const padding = entry[i] !== 61 ? 0 : entry[i + 1] === 61 ? 2 : 1;
    const bytes = i - start + padding;
    if (bytes >= MIN_SEGMENT) {
      segments++;
      base64Bytes += bytes;
    }
    start = i + 1;
  }
  if (entry.length < ENTRY_WARNING && base64Bytes < BASE64_WARNING) return null;
  const message = `plugin.js 共 ${entry.length} 字节，疑似 Base64 长片段 ${segments} 段、共 ${base64Bytes} 字节。`
    + '加载和编译可能占用较多内存，请精简入口、压缩内嵌资源，并在隔离环境验证。';
  return { code: 'node_entry_memory', entryBytes: entry.length, base64Bytes, segments, message };
}

module.exports = { nodeEntryWarning };
