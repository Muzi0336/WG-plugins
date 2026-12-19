#!/usr/bin/env node
'use strict';

/**
 * 把插件目录打成 packages/<id>-<version>.zip。
 *
 *   node scripts/package.js plugins/my-plugin
 *
 * 为什么要有它：投稿只需要 plugins/ 和 packages/ 两个路径，但 Windows 上不一定有 zip 命令，
 * 手搓 ZIP 又容易多一层目录、把 .git 打进去。这个脚本按市场规则生成「根目录只有清单和入口」的包，
 * 顺便算好 SHA-256 打出来（目录条目由 CI 生成，这里的值用于核对）。
 *
 * 只生成 whale-plugin/1：入口由 protocol.json 的 level 决定。
 * 仅构建 whale-plugin/1 插件与主题包。
 *
 * 只做 store（不压缩）：文件都很小，确定性比压缩率重要，同一份源码永远打出一模一样的字节。
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { crc32, zipStore } = require('./zip');

const ROOT = path.resolve(__dirname, '..');

/** Windows 编辑器常给 UTF-8 加 BOM；JSON.parse 不认，先剥掉。 */
function stripBom(text) {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

function emit(zipName, bytes) {
  const target = path.join(ROOT, 'packages', zipName);
  const sha = crypto.createHash('sha256').update(bytes).digest('hex');
  if (fs.existsSync(target)) {
    const existing = crypto.createHash('sha256').update(fs.readFileSync(target)).digest('hex');
    if (existing !== sha) {
      console.error(`packages/${zipName} 已存在且内容不同。已发布的版本不要覆盖，请先升 Version。`);
      return 1;
    }
    // 内容一致就当作幂等：作者/agent 反复跑 submit 不应该报错。
    console.log(`✓ packages/${zipName} 已存在且内容一致（${bytes.length} 字节），跳过写入`);
    console.log('  SHA-256 ' + sha);
    return 0;
  }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, bytes);
  console.log(`✓ packages/${zipName}（${bytes.length} 字节）`);
  console.log('  SHA-256 ' + sha);
  console.log('  下一步：node scripts/build-index.js --check 看目录，然后提交这两个路径');
  return 0;
}

function packV5(directory, manifest) {
  const { loadProtocol } = require('./plugin-market');
  const registry = loadProtocol(ROOT);
  const isTheme = manifest.kind === 'theme';
  if (isTheme && Object.hasOwn(manifest, 'level')) {
    console.error('主题清单不得包含 level');
    return 1;
  }
  if (!isTheme && (Object.hasOwn(manifest, 'kind') || !Number.isInteger(manifest.level) || manifest.level < 1 || manifest.level > 4)) {
    console.error('普通插件必须使用 level 1-4；主题使用 kind=theme');
    return 1;
  }
  const policy = isTheme ? registry.themes : registry.levels[String(manifest.level)];
  if (!policy) { console.error('protocol.json 缺少对应的主题/插件策略'); return 1; }
  if (manifest.runtime !== policy.runtime || manifest.entry !== policy.entry) {
    console.error(`该类型必须使用 runtime=${policy.runtime}、entry=${policy.entry}`);
    return 1;
  }
  const manifestFile = path.join(directory, 'plugin.json');
  const entryFile = path.join(directory, policy.entry);
  const directoryStat = fs.lstatSync(directory);
  if (directoryStat.isSymbolicLink() || !directoryStat.isDirectory()) {
    console.error('插件项目目录不能是链接，且必须为目录');
    return 1;
  }
  if (!fs.existsSync(entryFile)) {
    console.error(`缺少 ${policy.entry}：先完成插件构建`);
    return 1;
  }
  for (const input of [manifestFile, entryFile]) {
    const inputStat = fs.lstatSync(input);
    if (inputStat.isSymbolicLink() || !inputStat.isFile()) {
      console.error(`包入口不能是链接或非普通文件：${path.basename(input)}`);
      return 1;
    }
  }
  const manifestBytes = fs.readFileSync(manifestFile);
  const entryBytes = fs.readFileSync(entryFile);
  const limits = registry.limits;
  if (manifestBytes.length > limits.maxManifestBytes) {
    console.error('plugin.json 超过清单大小限制');
    return 1;
  }
  if (entryBytes.length > policy.maxEntryBytes) {
    console.error(`${policy.entry} 超过该等级入口大小限制`);
    return 1;
  }
  const files = [
    { name: 'plugin.json', data: manifestBytes },
    { name: policy.entry, data: entryBytes },
  ];
  if (isTheme) {
    let theme;
    try { theme = JSON.parse(stripBom(entryBytes.toString('utf8'))); }
    catch { console.error('theme.json 不是合法 JSON'); return 1; }
    const { themeAssets } = require('./plugin-market');
    let assets;
    try { assets = themeAssets(theme); }
    catch (error) { console.error(error.message); return 1; }
    const declared = new Set(assets);
    const visit = relative => {
      const absolute = path.join(directory, relative);
      for (const item of fs.readdirSync(absolute, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        const name = `${relative}/${item.name}`;
        if (item.isSymbolicLink()) throw new Error(`主题资源不能是链接：${name}`);
        if (item.isDirectory()) visit(name);
        else if (item.isFile()) files.push({ name, data: fs.readFileSync(path.join(directory, name)) });
        else throw new Error(`不支持的主题资源类型：${name}`);
      }
    };
    try {
      for (const root of ['background', 'ui']) {
        const absolute = path.join(directory, root);
        if (!fs.existsSync(absolute)) continue;
        const rootStat = fs.lstatSync(absolute);
        if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
          throw new Error(`主题资源目录不能是链接或非目录：${root}`);
        }
        visit(root);
      }
      const packed = new Set(files.slice(2).map(file => file.name));
      if (packed.size !== declared.size || [...packed].some(name => !declared.has(name))) {
        throw new Error('主题目录只能包含 theme.json 声明的 background/ui 资源');
      }
      for (const name of declared) {
        if (!files.some(file => file.name === name)) throw new Error(`缺少声明资源：${name}`);
      }
      if (files.length - 2 > (registry.themes.maxAssets || 62)) throw new Error('主题资源数量超过协议限制');
    } catch (error) { console.error(error.message); return 1; }
  }
  const bytes = zipStore(files);
  if (bytes.length > limits.maxPackageBytes) {
    console.error('打包结果超过包大小限制');
    return 1;
  }
  return emit(`${manifest.id}-${manifest.version}.zip`, bytes);
}

function main(argv) {
  const dir = path.resolve(ROOT, argv[0] || '');
  const manifestFile = path.join(dir, 'plugin.json');
  if (!fs.existsSync(manifestFile)) {
    console.error('用法：node scripts/package.js plugins/<id>');
    console.error('找不到 ' + path.relative(ROOT, manifestFile));
    return 1;
  }
  const manifest = JSON.parse(stripBom(fs.readFileSync(manifestFile, 'utf8')));
  if (manifest.format === 'whale-plugin/1') {
    const required = manifest.kind === 'theme' ? ['id', 'version'] : ['id', 'version', 'level'];
    for (const key of required) {
      if (manifest[key] === undefined || manifest[key] === null || manifest[key] === '') {
        console.error('plugin.json 缺少 ' + key);
        return 1;
      }
    }
    return packV5(dir, manifest);
  }
  console.error('仅支持生成 whale-plugin/1 插件与主题包');
  return 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));

module.exports = { zipStore, crc32 };
