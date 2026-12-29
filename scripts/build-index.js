#!/usr/bin/env node
'use strict';

/**
 * 从插件源码目录和 packages/ 自动生成市场目录。
 *
 * 为什么要有它：以前投稿要手改 index*.json，两个人同时提 PR 必然冲突，目录和包也容易对不上。
 * 现在作者只需要提交两样东西：
 *   plugins/<id>/plugin.json   插件清单
 *   packages/<id>-<version>.zip  固定版本的安装包
 * 生成人设 index-personas.json、whale-plugin/1 的 index-v5.json 与纯数据
 * 表情包 index-stickers.json；旧可执行目录冻结。
 *
 * 用法：
 *   node scripts/build-index.js              # 写入仓库根目录的三个当前目录文件
 *   node scripts/build-index.js --out <dir>  # 写到别处（PR 校验用，不动工作区）
 *   node scripts/build-index.js --check      # 只检查目录是否与源码同步，漂移则退出码 1
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const pluginMarket = require('./plugin-market');
const stickerPacks = require('./sticker-packs');
const { readZip } = require('./zip');

const ROOT = path.resolve(__dirname, '..');

/** Windows 编辑器常给 UTF-8 加 BOM；JSON.parse 不认，先剥掉。 */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}
const PREFIX = 'https://raw.githubusercontent.com/Muzi0336/WG-plugins/main/packages/';
const PERSONA = 'index-personas.json';
const RETIRED_CATALOGS = ['index.json', 'index-v2.json', 'index-v3.json', 'index-v4.json'];
const V5_INDEX = pluginMarket.V5_INDEX;
const STICKER_INDEX = stickerPacks.STICKER_INDEX;
const MAX_PACKAGE_BYTES = 16 * 1024 * 1024;

function readJson(file) {
  return JSON.parse(stripBom(fs.readFileSync(file, 'utf8')));
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function versionKey(value) {
  return String(value).split('.').map((part) => Number(part) || 0);
}

function compareVersions(left, right) {
  const a = versionKey(left);
  const b = versionKey(right);
  return a.reduce((acc, part, index) => acc || part - (b[index] || 0), 0);
}

function manifestFromPackage(file) {
  const entries = readZip(fs.readFileSync(file), { maxEntries: 64, maxBytes: MAX_PACKAGE_BYTES });
  const manifests = entries.filter((entry) => entry.name === 'plugin.json');
  if (manifests.length !== 1) throw new Error(`${path.basename(file)} 必须包含唯一的 plugin.json`);
  return JSON.parse(stripBom(manifests[0].data.toString('utf8')));
}

/** 扫描市场数据，返回 { 目录文件名: 条目数组或目录对象 }。 */
function collect(root = ROOT, onNodeEntry) {
  const out = {
    [PERSONA]: [],
    [V5_INDEX]: pluginMarket.collectV5(root, onNodeEntry),
    [STICKER_INDEX]: stickerPacks.collectStickerCatalog(root),
  };
  const plugins = path.join(root, 'plugins');
  if (!fs.existsSync(plugins)) return out;
  const mappingFile = path.join(root, 'discussion-issues.json');
  const discussions = fs.existsSync(mappingFile) ? readJson(mappingFile) : {};
  for (const name of fs.readdirSync(plugins).sort()) {
    const source = path.join(plugins, name, 'plugin.json');
    if (!fs.existsSync(source)) continue;
    const manifest = readJson(source);
    // 人设是独立纯数据格式，不作为旧可执行插件重新上架。
    if (manifest.Api !== 1 || manifest.Kind !== 'persona') continue;
    const zipFile = path.join(root, 'packages', `${manifest.Id}-${manifest.Version}.zip`);
    if (!fs.existsSync(zipFile)) continue;
    if (!isDeepStrictEqual(manifestFromPackage(zipFile), manifest))
      throw new Error(`plugins/${name} 与安装包清单不一致`);
    out[PERSONA].push({ ...manifest,
      ...(Object.hasOwn(discussions, manifest.Id) ? { DiscussionIssue: discussions[manifest.Id] } : {}),
      Download: PREFIX + path.basename(zipFile), Sha256: sha256(zipFile) });
  }
  return out;
}

function serialize(value) {
  return JSON.stringify(value, null, 2) + '\n';
}

function itemCount(value) {
  if (Array.isArray(value)) return value.length;
  return value && Array.isArray(value.items) ? value.items.length : 0;
}

function main(argv) {
  const rootIndex = argv.indexOf('--root');
  const root = rootIndex >= 0 ? path.resolve(argv[rootIndex + 1]) : ROOT;
  const outIndex = argv.indexOf('--out');
  const outDir = outIndex >= 0 ? path.resolve(argv[outIndex + 1]) : root;
  const check = argv.includes('--check');
  // 投稿只提示本次作品，CI 扫描完整目录。诊断不参与目录序列化和包签名。
  const warningIndex = argv.indexOf('--warn-plugin');
  const catalogs = collect(root, (id, entry) => {
    if (warningIndex >= 0 && argv[warningIndex + 1] !== id) return;
    const { nodeEntryWarning } = require('./skills/whale-plugin-author/scripts/lib/node-entry-warning');
    const warning = nodeEntryWarning(entry);
    if (warning) console.warn(`[预警] ${id} ${warning.message}`);
  });

  let drift = [];
  for (const [file, value] of Object.entries(catalogs)) {
    const text = serialize(value);
    const target = path.join(outDir, file);
    if (check) {
      // 工作区可能是 CRLF（Windows 检出），比较前统一成 LF，别把换行差异当成目录漂移。
      const raw = fs.existsSync(target) ? fs.readFileSync(target, 'utf8') : null;
      const current = raw === null ? null : raw.replace(/\r\n/g, '\n');
      if (current !== text) drift.push(file);
      continue;
    }
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, text, 'utf8');
    console.log(`✓ ${file}：${itemCount(value)} 条`);
  }

  if (!check) {
    for (const file of RETIRED_CATALOGS) {
      const target = path.join(outDir, file);
      if (fs.existsSync(target)) fs.unlinkSync(target);
    }
  } else {
    drift.push(...RETIRED_CATALOGS.filter((file) => fs.existsSync(path.join(outDir, file))));
  }

  if (check && drift.length) {
    console.error('目录与市场数据不同步：' + drift.join('、'));
    console.error('运行 node scripts/build-index.js 重新生成后再提交。');
    return 1;
  }
  if (check) console.log('目录已和源码同步。');
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { collect, serialize, PREFIX, PERSONA, V5_INDEX, STICKER_INDEX };
