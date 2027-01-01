'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const core = require('./host-cli');
const { registry, parseStrict } = require('./pluginProtocol');
const { compileRestricted } = require('./unifiedWasm');
const { compileRules } = require('./rule-wasm');
const { definition, manifestFor, validateSource, guide } = require('./project-templates');
const { casesFor } = require('./project-examples');

const ROOT = path.resolve(__dirname,'../..');
const MARK = '.whale-dev/project.json', SOURCE = 'src/main.json', CASES = 'tests/cases.json';
const STAMP = '.whale-dev/build.json', FORMAT = 'whale-author/1';
const sha256 = data => crypto.createHash('sha256').update(data).digest('hex');
const json = value => JSON.stringify(value,null,2)+'\n';
const stat = file => fs.lstatSync(file,{throwIfNoEntry:false});

function check(ok, message) { if (!ok) throw new Error(message); }

function editableSettings(manifest) {
  const properties = { ...manifest.settingsSchema?.properties };
  if (manifest.level === 4 && manifest.provides?.[registry.agentTools.capability]) {
    delete properties[registry.agentTools.nodeConsentSetting];
  }
  return properties;
}

// 这里的相对路径来自工具自身。项目元数据不能指定读取路径或构建命令。
function fileAt(dir, relative) {
  let file = dir;
  for (const part of relative.split('/')) {
    check(part && part !== '.' && part !== '..' && !/[\\:]/.test(part), '项目文件路径无效');
    const item = stat(file);
    if (!item) return null;
    check(item.isDirectory() && !item.isSymbolicLink(),relative+' 需要普通项目目录');
    file = path.join(file,part);
  }
  const item = stat(file);
  if (!item) return null;
  check(item.isFile() && !item.isSymbolicLink(),relative+' 必须是普通文件');
  return file;
}

function readData(dir, relative, limit = 128*1024) {
  const file = fileAt(dir,relative);
  check(file, '缺少 '+relative);
  check(fs.statSync(file).size <= limit, relative+' 超出 '+limit+' 字节');
  try { return parseStrict(fs.readFileSync(file)); }
  catch { throw new Error(relative+' 应为 UTF-8 JSON，检查引号、逗号、重复键及嵌套深度'); }
}

function readManifest(dir) {
  const file = fileAt(dir,'plugin.json');
  check(file, '缺少 plugin.json，请选择项目根目录');
  check(fs.statSync(file).size <= registry.limits.maxManifestBytes, 'plugin.json 超出清单大小限制');
  return core.manifestFrom(fs.readFileSync(file));
}

function managed(dir, manifest) {
  if (!fileAt(dir,MARK)) {
    check(!(fileAt(dir,STAMP) || (fileAt(dir,'dev.js') && fileAt(dir,'.whale-dev/scripts/author.js'))),
      '缺少 '+MARK+'，请恢复作者工程的构建配置');
    return null;
  }
  const meta = readData(dir,MARK,4096);
  check(meta?.format === FORMAT && typeof meta.purpose === 'string',MARK+' 版本或用途无效');
  const d = definition(meta.purpose);
  if (d.source) {
    const expected = manifestFor(manifest.id,d);
    for (const key of ['level','runtime','entry','provides','calls','dataAccess','compat']) {
      check(isDeepStrictEqual(manifest[key],expected[key]),'plugin.json · '+key+' 与 '+meta.purpose+' 的构建规则不匹配');
    }
    // 声明的每个控件都必须被实际消费。标题和说明可自由编辑。
    const structural = value => JSON.parse(JSON.stringify(value,(key,v) =>
      ['title','description'].includes(key) && typeof v === 'string' ? undefined : v));
    for (const key of ['settingsSchema','agentTools']) {
      check(isDeepStrictEqual(structural([manifest[key]]),structural([expected[key]])),
        'plugin.json · '+key+' 与现有规则不匹配，请同步实现设置或改用自定义工程');
    }
  } else {
    check(manifest.level === 4 && Object.hasOwn(manifest.provides,d.provider),
      'plugin.json · 请保留 '+d.provider+' 或改用自定义工程');
  }
  return { ...d, purpose:meta.purpose };
}

function desired(dir, manifest, d) {
  const rules = readData(dir,SOURCE);
  validateSource(rules,d);
  const bytes = compileRules(manifest,rules);
  check(bytes.length <= registry.levels[d.level].maxEntryBytes,'src/main.json 编译后超过入口大小限制');
  compileRestricted(bytes,d.level);
  return bytes;
}

function assertCurrent(dir, result) {
  const { manifest,entries } = result;
  const d = managed(dir,manifest);
  if (d?.source) {
    const expected = desired(dir,manifest,d);
    check(expected.equals(entries[manifest.entry]),
      SOURCE+' 与 plugin.wasm 不一致，请运行 author.js build <项目> 或 verify 后再打包');
  }
  return d;
}

function replace(dir, relative, bytes) {
  const file = path.join(dir,relative);
  const tmp = file+'.'+crypto.randomUUID()+'.tmp';
  fs.writeFileSync(tmp,bytes,{flag:'wx'});
  try { fs.renameSync(tmp,file); }
  finally { if (stat(tmp)) fs.unlinkSync(tmp); }
}

function build(dir) {
  const manifest = readManifest(dir), d = managed(dir,manifest);
  check(d,'自定义工程请使用项目自身的编译命令，运行 author.js locate <项目> build 查看入口');
  if (!d.source) {
    const { entries } = core.inspect(dir,{syntax:true});
    return {ok:true, built:false, entry:manifest.entry, sha256:sha256(entries[manifest.entry]), executed:false};
  }
  const bytes = desired(dir,manifest,d);
  const existing = fileAt(dir,manifest.entry);
  const stamp = fileAt(dir,STAMP);
  if (existing) {
    check(fs.statSync(existing).size <= registry.levels[d.level].maxEntryBytes,'已有入口超出限制，请先备份');
    const current = fs.readFileSync(existing);
    check(current.equals(bytes) || (stamp && readData(dir,STAMP,4096)?.sha256 === sha256(current)),
      'plugin.wasm 曾被其他工具修改，请先将其另存并移出项目，构建已停止');
    if (!current.equals(bytes)) replace(dir,manifest.entry,bytes);
  } else fs.writeFileSync(path.join(dir,manifest.entry),bytes,{flag:'wx'});
  const hash = sha256(bytes);
  if (!stamp || readData(dir,STAMP,4096)?.sha256 !== hash) replace(dir,STAMP,json({sha256:hash}));
  return {ok:true, built:true, edit:SOURCE, entry:manifest.entry, sha256:hash, executed:false};
}

function save(dir, file, value) {
  const dest = path.join(dir,file);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,typeof value === 'string' || Buffer.isBuffer(value) ? value : json(value),{flag:'wx'});
}

function toolkit(dir) {
  // 仅复制离线构建和检查所需的固定工具。不会把作者脚本和样例放入插件 ZIP。
  const copy = file => save(dir,'.whale-dev/'+file,fs.readFileSync(path.join(ROOT,file)));
  for (const name of ['scripts/author.js','scripts/select-level.js','scripts/market-check.py',
    'assets/templates/2/wasm-builder.js']) copy(name);
  const { version,hostVersion,hostEpoch,contentHashes } = require('../../source.json');
  // 作者在本机放在工具目录旁的草稿和配置不属于可移交的工程。
  for (const file of Object.keys(contentHashes)) {
    if (/^scripts\/lib\/[a-zA-Z0-9_-]+\.(js|json|py)$/.test(file)) copy(file);
  }
  save(dir,'.whale-dev/source.json',{version,hostVersion,hostEpoch});
  save(dir,'dev.js', [
    "'use strict';",
    "const [command = 'inspect', ...args] = process.argv.slice(2);",
    "const project = ['inspect','locate','diagnose','build','simulate','verify','validate','test','trial','market-check','pack'];",
    "const extra = ['api','check-io','categories','doctor'];",
    "if (project.includes(command) || extra.includes(command)) {",
    "  const { run } = require('./.whale-dev/scripts/author');",
    "  run(project.includes(command) ? [command, __dirname, ...args] : [command, ...args]);",
    "} else console.log([...project,...extra].join(' | '));", '',
  ].join('\n'));
}

function create(dir,purpose,category) {
  const d = definition(purpose), id = path.basename(dir);
  const manifest = manifestFor(id,d);
  core.manifestFrom(Buffer.from(json(manifest)));
  fs.mkdirSync(path.dirname(dir),{recursive:true});
  fs.mkdirSync(dir);
  save(dir,'plugin.json',manifest);
  save(dir,MARK,{format:FORMAT,purpose});
  save(dir,'market.json',{readme:'README.md',images:[],category:category || d.category});
  save(dir,'README.md',guide(id,d));
  save(dir,CASES,casesFor(purpose));
  if (d.source) save(dir,SOURCE,d.source);
  else save(dir,'plugin.js',fs.readFileSync(path.join(ROOT,'assets/templates',d.template,'plugin.js')));
  toolkit(dir);
  const built = build(dir);
  return { ...built, directory:dir, kind:'plugin', purpose, level:d.level, provider:d.provider, calls:manifest.calls,
    fullSystemPermissions:d.level === 4, guide:'README.md', edit:d.source ? SOURCE : 'plugin.js',
    settings:Object.keys(editableSettings(manifest)), tests:CASES, marketCategory:category || d.category,
    next:d.source ? 'node dev.js verify' : '审查 plugin.js 后运行 node dev.js verify --trusted' };
}

module.exports = { fileAt, readData, readManifest, managed, assertCurrent, build, create, sha256, save,
  check, editableSettings, SOURCE, CASES, MARK };
