'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');

// 让协议同步、模板同步、跨仓检查和安装器遵守同一规则。
// Git 会转换文本换行。媒体文件中相同的字节必须保持原样。
const binary = name => /\.(?:png|jpe?g|gif|webp|avif|ico|mp4|webm|ttf|otf|woff2?|wasm)$/i.test(name);
const canonical = (name, bytes) => binary(name) ? bytes : bytes.toString('utf8').replace(/\r\n/g,'\n');
function inventory(directory, prefix = '') {
  return fs.readdirSync(directory, {withFileTypes:true}).flatMap(entry => {
    if (entry.name==='__pycache__'||entry.name==='.git'||entry.name.endsWith('.pyc')) return [];
    const name = prefix+entry.name;
    if (entry.isSymbolicLink()) throw new Error('skill symlink forbidden: '+name);
    if (entry.isDirectory()) return inventory(path.join(directory,entry.name),name+'/');
    return ['source.json','installation.json'].includes(name) ? [] : [name];
  }).sort();
}
function skillHashes(directory) {
  const contentHashes = {}, binaryHashes = {};
  for (const name of inventory(directory)) {
    const body = canonical(name,fs.readFileSync(path.join(directory,name)));
    const hashes = binary(name) ? binaryHashes : contentHashes;
    hashes[name] = createHash('sha256').update(body).digest('hex');
  }
  return {contentHashes, binaryHashes};
}
module.exports = {canonical,inventory,skillHashes};
