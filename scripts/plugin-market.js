'use strict';

/**
 * whale-plugin/1 support for the market tooling (index-v5 + packaging helpers).
 *
 * Static only: this module reads manifests, package bytes and display files. It
 * never imports or executes plugin code. The authority for levels, capabilities,
 * schemas and limits is protocol.json, a copy of the host
 * src/services/pluginProtocolRegistry.json with its source commit/hash recorded.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { readZip } = require('./zip');
const marketCategories = require('./market-categories.json');

const ROOT = path.resolve(__dirname, '..');
const V5_INDEX = 'index-v5.json';
const PREFIX = 'https://raw.githubusercontent.com/Muzi0336/WG-plugins/main/packages/';
const DISPLAY_FILE = 'market.json';
const README_LIMIT = 64 * 1024;
const DISPLAY_LIMIT = 64 * 1024;
const MAX_IMAGES = 8;
const IMAGE_LIMIT = 2 * 1024 * 1024;
const IMAGE_MEDIA = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif' };
const VERSION = /^\d+\.\d+\.\d+(?:\.\d+)?$/;
const ID = /^[a-z][a-z0-9-]{0,47}$/;
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/;

const caches = new Map();

function readBytes(file) {
  return fs.readFileSync(file);
}

function decodeStrictUtf8(buffer, where) {
  const text = buffer.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(buffer)) throw new Error(`${where} 必须是 UTF-8 文本`);
  if (text.charCodeAt(0) === 0xfeff) throw new Error(`${where} 不允许 UTF-8 BOM`);
  return text;
}

function readJsonStrict(file, where = file) {
  const text = decodeStrictUtf8(readBytes(file), where);
  try {
    return JSON.parse(text);
  } catch (error) {
    throw new Error(`${where} 不是合法 JSON：${error.message}`);
  }
}

function sha256(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function loadProtocol(root = ROOT) {
  const key = path.resolve(root);
  if (!caches.has(key)) {
    const file = path.join(key, 'protocol.json');
    if (!fs.existsSync(file)) throw new Error('缺少 protocol.json：请从宿主仓库复制当前注册表');
    const document = readJsonStrict(file, 'protocol.json');
    if (!document || !document.registry || document.registry.format !== 'whale-plugin/1') {
      throw new Error('protocol.json 缺少有效的 whale-plugin/1 registry');
    }
    caches.set(key, document.registry);
  }
  return caches.get(key);
}

function levelPolicy(root, level) {
  const registry = loadProtocol(root);
  const policy = registry.levels[String(level)];
  if (!policy) throw new Error(`不支持的 level：${level}`);
  return policy;
}

function entryName(root, level) {
  return levelPolicy(root, level).entry;
}

function asObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function gitUpdatedAt(root, relative) {
  try {
    const output = execFileSync('git', ['-C', root, 'log', '-1', '--format=%cI', '--', relative], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'],
    });
    return output.trim() || null;
  } catch {
    return null;
  }
}

function inferMarketCategory(provides) {
  const hooks = Object.keys(provides ?? {});
  if (hooks.includes('task.tick@1') || hooks.some(hook => hook.startsWith('app.'))) return 'automation';
  if (['agent.tool@1', 'chat.generate@1', 'chat.search@1'].some(hook => hooks.includes(hook))) return 'models';
  if (hooks.includes('chat.received@1') && hooks.includes('chat.prompt@1')) return 'memory';
  if (hooks.some(hook => hook.startsWith('chat.'))) return 'chat';
  return 'utilities';
}

function displayFor(root, directory, manifest) {
  const pluginId = manifest.id;
  let meta = {};
  const metaFile = path.join(directory, DISPLAY_FILE);
  if (fs.existsSync(metaFile)) {
    const raw = readBytes(metaFile);
    if (raw.length > DISPLAY_LIMIT) throw new Error(`plugins/${pluginId}/${DISPLAY_FILE} 超过大小限制`);
    meta = readJsonStrict(metaFile, `plugins/${pluginId}/${DISPLAY_FILE}`);
    if (!asObject(meta)) throw new Error(`plugins/${pluginId}/${DISPLAY_FILE} 必须是对象`);
    for (const key of Object.keys(meta)) {
      if (!['readme', 'images', 'donation', 'category'].includes(key)) {
        throw new Error(`plugins/${pluginId}/${DISPLAY_FILE} 含未知字段 ${key}`);
      }
    }
  }
  const display = {};
  if (Object.hasOwn(meta, 'category') &&
      (manifest.kind === 'theme' || typeof meta.category !== 'string' ||
        !Object.hasOwn(marketCategories.categories, meta.category))) {
    throw new Error(`plugins/${pluginId}/${DISPLAY_FILE}: category 必须是允许的功能插件分类`);
  }
  if (manifest.kind !== 'theme') {
    display.category = meta.category ??
      (Object.hasOwn(marketCategories.existing, pluginId) ? marketCategories.existing[pluginId] :
        inferMarketCategory(manifest.provides));
  }
  const readmeName = meta.readme === undefined ? 'README.md' : meta.readme;
  if (typeof readmeName !== 'string' || !readmeName || /[/\\]/.test(readmeName)
    || readmeName === '..' || !readmeName.toLowerCase().endsWith('.md')) {
    throw new Error(`plugins/${pluginId}: readme 必须是插件目录内的 Markdown 文件名`);
  }
  const readmePath = path.join(directory, readmeName);
  if (fs.existsSync(readmePath)) {
    if (fs.lstatSync(readmePath).isSymbolicLink()) throw new Error(`plugins/${pluginId}/${readmeName} 不能是链接`);
    const raw = readBytes(readmePath);
    if (raw.length > README_LIMIT) throw new Error(`plugins/${pluginId}/${readmeName} 超过 64 KiB`);
    decodeStrictUtf8(raw, `plugins/${pluginId}/${readmeName}`);
    display.readme = {
      path: `plugins/${pluginId}/${readmeName}`,
      sha256: sha256(raw),
      bytes: raw.length,
    };
  }
  const images = meta.images === undefined ? [] : meta.images;
  if (!Array.isArray(images) || images.length > MAX_IMAGES || new Set(images).size !== images.length) {
    throw new Error(`plugins/${pluginId}: images 必须是不超过 ${MAX_IMAGES} 个的唯一路径数组`);
  }
  const rendered = [];
  for (const relative of images) {
    if (typeof relative !== 'string' || !relative || path.isAbsolute(relative)
      || relative.includes('\\') || relative.split('/').includes('..')) {
      throw new Error(`plugins/${pluginId}: 图片路径必须留在插件目录内：${relative}`);
    }
    const suffix = path.extname(relative).toLowerCase();
    if (!IMAGE_MEDIA[suffix]) throw new Error(`plugins/${pluginId}: 不支持的图片扩展名：${relative}`);
    const file = path.join(directory, relative);
    if (!fs.existsSync(file) || fs.lstatSync(file).isSymbolicLink()) {
      throw new Error(`plugins/${pluginId}: 图片不存在或为链接：${relative}`);
    }
    const raw = readBytes(file);
    if (raw.length > IMAGE_LIMIT) throw new Error(`plugins/${pluginId}: 图片超过 2 MiB：${relative}`);
    rendered.push({
      path: `plugins/${pluginId}/${relative}`,
      sha256: sha256(raw),
      bytes: raw.length,
      media: IMAGE_MEDIA[suffix],
    });
  }
  if (rendered.length) display.images = rendered;
  if (meta.donation !== undefined) {
    if (!asObject(meta.donation) || Object.keys(meta.donation).length !== 1
      || typeof meta.donation.afdian !== 'string') {
      throw new Error(`plugins/${pluginId}: donation 只能包含 afdian 字符串`);
    }
    display.donation = { afdian: meta.donation.afdian };
  }
  const updated = gitUpdatedAt(root, `plugins/${pluginId}/plugin.json`);
  if (updated) display.updatedAt = updated;
  return display;
}

function themeAssets(theme) {
  const assets = new Set();
  const add = value => {
    if (typeof value !== 'string' || !value || value.includes('\\') || value.includes(':') || value.includes('\0') || value.startsWith('/')
      || value.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('theme.json 含无效资源路径');
    assets.add(value);
  };
  const bg = theme?.background;
  if (bg?.image) add(bg.image);
  if (bg?.html) add(bg.html);
  if (bg?.script) add(bg.script);
  if (theme?.ui?.layout === 'full') {
    add(theme.ui.entry);
    if (theme.ui.script) add(theme.ui.script);
    for (const asset of theme.ui.assets || []) add(asset);
  }
  for (const surface of theme?.ui?.surfaces || []) {
    add(surface.entry);
    if (surface.script) add(surface.script);
  }
  return [...assets].sort();
}

function versionParts(value) {
  return String(value).split('.').map(part => Number(part) || 0);
}

function compareVersions(left, right) {
  const a = versionParts(left);
  const b = versionParts(right);
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    const delta = (a[index] || 0) - (b[index] || 0);
    if (delta) return delta;
  }
  return 0;
}

/** Build the index-v5 entry for one source directory, or null when it is not a v5 package. */
function entryFor(root, directory, onNodeEntry) {
  const manifestFile = path.join(directory, 'plugin.json');
  if (!fs.existsSync(manifestFile)) return null;
  const manifestStat = fs.lstatSync(manifestFile);
  if (manifestStat.isSymbolicLink() || !manifestStat.isFile()) throw new Error(`plugins/${directory.name}/plugin.json must be a regular file`);
  const sourceBytes = readBytes(manifestFile);
  const manifest = readJsonStrict(manifestFile, `plugins/${directory.name}/plugin.json`);
  if (!asObject(manifest) || manifest.format !== 'whale-plugin/1') return null;
  const pluginId = manifest.id;
  const version = manifest.version;
  if (typeof pluginId !== 'string' || !ID.test(pluginId) || RESERVED.test(pluginId)) {
    throw new Error(`plugins/${directory.name}: 插件 id 无效`);
  }
  const isTheme = manifest.kind === 'theme';
  if (isTheme && Object.hasOwn(manifest, 'level')) throw new Error(`plugins/${directory.name}: theme 不得声明 level`);
  if (!isTheme && Object.hasOwn(manifest, 'kind')) throw new Error(`plugins/${directory.name}: kind 只允许 theme`);
  if (!isTheme && (typeof manifest.level !== 'number' || !Number.isInteger(manifest.level) || manifest.level < 1 || manifest.level > 4)) {
    throw new Error(`plugins/${directory.name}: 普通插件 level 必须为 1–4`);
  }
  const policy = isTheme ? loadProtocol(root).themes : levelPolicy(root, manifest.level);
  if (manifest.runtime !== policy.runtime) throw new Error(`plugins/${directory.name}: runtime 与类型不匹配`);
  if (manifest.entry !== policy.entry) throw new Error(`plugins/${directory.name}: entry 与类型不匹配`);
  if (typeof version !== 'string' || !VERSION.test(version)) {
    throw new Error(`plugins/${directory.name}: version 无效`);
  }
  const zipName = `${pluginId}-${version}.zip`;
  const packageFile = path.join(root, 'packages', zipName);
  if (!fs.existsSync(packageFile)) return null; // source-only draft: not listed yet
  const packageBytes = readBytes(packageFile);
  const entries = readZip(packageBytes, { maxEntries: isTheme ? 64 : 2, maxBytes: loadProtocol(root).limits.maxPackageBytes });
  const byName = new Map(entries.map(entry => [entry.name, entry.data]));
  if (byName.size !== entries.length || !byName.has('plugin.json') || !byName.has(policy.entry)) {
    throw new Error(`packages/${zipName}: 清单或入口缺失/重复`);
  }
  if (!isTheme && byName.size !== 2) throw new Error(`packages/${zipName}: 插件 ZIP 只能包含清单和入口`);
  if (isTheme) {
    const themeFile = path.join(directory, 'theme.json');
    const themeStat = fs.lstatSync(themeFile);
    if (themeStat.isSymbolicLink() || !themeStat.isFile()) throw new Error(`plugins/${pluginId}/theme.json must be a regular file`);
    const theme = JSON.parse(byName.get('theme.json').toString('utf8'));
    const assets = themeAssets(theme);
    const packagedAssets = [...byName.keys()].filter(name => name.startsWith('background/') || name.startsWith('ui/'));
    const expected = new Set(['plugin.json', 'theme.json', ...packagedAssets]);
    if (expected.size !== byName.size || assets.some(name => !byName.has(name))
      || packagedAssets.length !== assets.length || packagedAssets.some(name => !assets.includes(name)))
      throw new Error(`packages/${zipName}: only declared resources and background/ui assets are allowed`);
    for (const asset of packagedAssets) {
      let disk = directory;
      const parts = asset.split('/');
      for (let index = 0; index < parts.length; index += 1) {
        disk = path.join(disk, parts[index]);
        let stat;
        try { stat = fs.lstatSync(disk); }
        catch { throw new Error(`plugins/${pluginId}: missing theme resource ${asset}`); }
        if (stat.isSymbolicLink() || (index < parts.length - 1 && !stat.isDirectory())
          || (index === parts.length - 1 && !stat.isFile())) {
          throw new Error(`plugins/${pluginId}: linked or invalid theme resource ${asset}`);
        }
      }
      if (!Buffer.from(fs.readFileSync(disk)).equals(byName.get(asset))) throw new Error(`packages/${zipName}: resource differs from source ${asset}`);
    }
    if (!Buffer.from(fs.readFileSync(path.join(directory, 'theme.json'))).equals(byName.get('theme.json')))
      throw new Error(`packages/${zipName}: theme.json 与源码不一致`);
  }
  const packagedManifest = byName.get('plugin.json');
  if (!Buffer.from(packagedManifest).equals(sourceBytes)) {
    throw new Error(`packages/${zipName}: 包内 plugin.json 必须与 plugins/${pluginId}/plugin.json 完全一致`);
  }
  if (manifest.level === 4) onNodeEntry?.(pluginId, byName.get(policy.entry));
  return {
    manifest,
    manifestSha256: sha256(packagedManifest),
    package: {
      path: `packages/${zipName}`,
      download: PREFIX + zipName,
      sha256: sha256(packageBytes),
      bytes: packageBytes.length,
    },
    display: displayFor(root, directory, manifest),
  };
}

/** Collect all whale-plugin/1 entries for index-v5.json. */
function collectV5(root = ROOT, onNodeEntry) {
  const plugins = path.join(root, 'plugins');
  const entries = [];
  const mappingFile = path.join(root, 'discussion-issues.json');
  const discussions = fs.existsSync(mappingFile) ? readJsonStrict(mappingFile) : {};
  if (!asObject(discussions) || Object.entries(discussions).some(([id, number]) =>
    !ID.test(id) || !Number.isInteger(number) || number <= 0 || number > 2147483647)
    || new Set(Object.values(discussions)).size !== Object.keys(discussions).length)
    throw new Error('discussion-issues.json 需要为每个插件指定不同的正整数 Issue 编号');
  if (!fs.existsSync(plugins)) return entries;
  const pluginsStat = fs.lstatSync(plugins);
  if (pluginsStat.isSymbolicLink() || !pluginsStat.isDirectory()) {
    throw new Error('plugins/ must be a real directory, not a link');
  }
  for (const name of fs.readdirSync(plugins).sort()) {
    const directory = path.join(plugins, name);
    const directoryStat = fs.lstatSync(directory);
    if (directoryStat.isSymbolicLink()) throw new Error(`plugins/${name}: plugin directory cannot be a link`);
    if (!directoryStat.isDirectory()) continue;
    const entry = entryFor(root, directory, onNodeEntry);
    // 群聊归属判断已内置。仍校验历史源码和包，只从可安装目录撤下。
    if (entry?.manifest.id === 'addressing-guard' && entry.manifest.version === '2.0.0') continue;
    if (entry) entries.push({ ...entry,
      ...(Object.hasOwn(discussions, entry.manifest.id) ? { DiscussionIssue: discussions[entry.manifest.id] } : {}) });
  }
  entries.sort((left, right) => left.manifest.id.localeCompare(right.manifest.id)
    || compareVersions(left.manifest.version, right.manifest.version));
  return entries;
}

module.exports = {
  V5_INDEX,
  PREFIX,
  DISPLAY_FILE,
  collectV5,
  compareVersions,
  themeAssets,
  entryName,
  loadProtocol,
  readJsonStrict,
  sha256,
};
