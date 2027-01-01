'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { registry, parseStrict } = require('./pluginProtocol');
const core = require('./host-cli');
const project = require('./author-project');
const { files, inspect, locate } = require('./project-locate');
const { simulate, samplesFor, prepare } = require('./project-simulation');
const { nodeEntryWarning } = require('./node-entry-warning');
const { check, sha256, readData, fileAt, CASES } = project;

function optionsFor(cmd,args) {
  const opts = {};
  if (cmd === 'locate') {
    check(args.length <= 1,'locate <dir> [main|settings|tests|market|接口名|主题功能 ID]');
    return { topic:args[0] };
  }
  const choices = cmd === 'verify' ? ['--trusted','--out','--cases','--source']
    : cmd === 'simulate' ? ['--trusted','--cases'] : [];
  for (let i=0;i<args.length;i++) {
    const arg = args[i], key = arg.slice(2);
    check(choices.includes(arg) && !Object.hasOwn(opts,key),cmd+' 参数无效或重复 '+arg);
    if (arg === '--trusted') opts.trusted = true;
    else {
      const value = args[++i];
      check(value && !value.startsWith('--'),arg+' 缺少参数值');
      opts[key] = value;
    }
  }
  if (opts.out) {
    opts.out = path.resolve(opts.out);
    check(opts.out.endsWith('.zip'),'--out 应为 .zip');
    check(!fs.lstatSync(opts.out,{throwIfNoEntry:false}),'输出文件已存在，换一个新的 ZIP 文件名');
    check(fs.lstatSync(path.dirname(opts.out)).isDirectory(),'--out 需要已存在的输出目录');
  }
  return opts;
}

function readTarget(target) {
  const stat = fs.lstatSync(target);
  check(stat.isDirectory() || stat.isFile(),'只接受普通项目目录或 ZIP 文件');
  const dir = stat.isDirectory() ? target : null;
  check(dir || stat.size <= registry.limits.maxPackageBytes,'ZIP 超出大小限制');
  const zip = dir ? null : fs.readFileSync(target);
  if (dir && !fileAt(dir,'plugin.json') && fileAt(dir,'project.json')) return {dir, sticker:true};
  let entries = null;
  if (zip) {
    try { entries = core.readZip(zip); }
    catch (error) {
      if (zip.includes('manifest.json') && zip.includes('semantics.json') && zip.includes('vectors.json')) {
        return {dir:null, sticker:true};
      }
      throw error;
    }
  }
  const data = dir ? readData(dir,'plugin.json',registry.limits.maxManifestBytes) : parseStrict(entries['plugin.json']);
  if (data?.kind === 'theme') return { dir, zip, entries, theme:true, manifest:data };
  const manifest = dir ? project.readManifest(dir) : core.manifestFrom(entries['plugin.json']);
  const managed = dir ? project.managed(dir,manifest) : null;
  return {dir, zip, entries, manifest, managed};
}

function preflight(dir,manifest) {
  if (!dir || !fileAt(dir,CASES)) return {};
  const { samples } = samplesFor(dir);
  const covered = new Set();
  for (const [index,sample] of samples.entries()) {
    try {
      const row = prepare(manifest,sample);
      if (!row.rejection) covered.add(row.name);
    } catch (error) {
      throw new Error(CASES+' 第 '+(index+1)+' 条 · '+error.message);
    }
  }
  check(covered.size,'tests/cases.json 缺少能进入实际处理函数的样例');
  return { sampleCount:samples.length, untestedProviders:Object.keys(manifest.provides).filter(p => !covered.has(p)) };
}

function output(zip, opts) {
  const info = {bytes:zip.length, sha256:sha256(zip)};
  if (opts.out) {
    fs.writeFileSync(opts.out,zip,{flag:'wx'});
    info.file = opts.out;
  }
  return info;
}

function themeCommand(cmd,data,opts,tools) {
  const {dir,zip,entries} = data;
  check(cmd !== 'simulate','主题需要用浏览器预览并在可见的鲸鲸窗口实际操作，不能用功能插件样例代替');
  check(!opts.trusted && !opts.cases && !opts.source,'主题只做静态验证，无需运行插件');
  const result = dir ? tools.inspectTheme(dir) : tools.inspectThemeEntries(entries);
  const {manifest} = result;
  if (cmd === 'locate') return locate(dir,manifest,null,opts.topic);
  const info = { ...inspect(dir,manifest,null), assets:result.entries.length-2, permissions:result.theme.permissions || [],
    scope:'主题资源和权限静态检查。请另做可见窗口中的鼠标点击、操作结果和重载验收' };
  if (cmd === 'inspect') return info;
  const market = dir ? tools.marketCheck(dir) : null;
  const payload = zip || core.packZip(Object.fromEntries(result.entries.map(({name,data}) => [name,data])));
  tools.inspectThemeEntries(core.readZip(payload));
  return { ...info, market, ...output(payload,opts) };
}

function stickerCommand(cmd,dir,target,opts) {
  const stickers = require('../stickers');
  check(cmd !== 'simulate' && !opts.trusted && !opts.cases && !opts.source,'表情资源包只包含数据，无需模拟执行');
  const base = {ok:true,kind:'sticker-pack',executed:false,installed:false};
  if (!dir) {
    check(cmd !== 'locate','locate 需要表情资源包源码目录');
    return {...base,...stickers('sticker-check',target)};
  }
  const file = 'project.json';
  const meta = readData(dir,file,3*1024*1024);
  check(meta && Array.isArray(meta.images),'project.json · images 需要图片和含义列表');
  if (cmd === 'locate') {
    const field = opts.topic || 'images';
    check(field==='main' || Object.hasOwn(meta,field),'project.json 没有该字段');
    return {...base,edit:file,field:field==='main' ? 'images' : field};
  }
  if (cmd === 'inspect') return { ...base,edit:file,id:meta.id,version:meta.version,imageCount:meta.images.length };
  try {
    return { ...base,...stickers('sticker-pack',path.join(dir,file),{dryRun:!opts.out,out:opts.out}) };
  } catch (error) { throw new Error('project.json · '+error.message); }
}

function pluginCommand(cmd,data,target,opts,tools) {
  const {dir,manifest,managed} = data;
  if (cmd === 'locate') return locate(dir,manifest,managed,opts.topic);
  if (cmd === 'inspect' && dir) return { ...inspect(dir,manifest,managed),scope:'声明与编辑位置，使用 diagnose 检查当前入口' };
  const source = files(dir,manifest,managed);
  let buildSource;
  if (cmd === 'verify') {
    check(!opts.source || !managed,'--source 仅用于旧 Wasm 工程，规则工程从 src/main.json 构建');
    check(managed?.source || opts.trusted,
      '入口会在本地执行，请先审查源码并显式传 --trusted。只做静态检查可用 diagnose');
    if (source.options && !opts.source) throw new Error(source.note);
    if (!managed && source.source && !opts.source) {
      throw new Error('核对 '+source.edit+' 后传 --source '+source.source+' 复核独立构建，或使用 simulate 只运行现有入口');
    }
    if (managed?.source) {
      project.build(dir);
      buildSource = project.SOURCE;
    } else if (opts.source) buildSource = require('./legacy-build').compareBuild(dir,manifest,opts);
  }
  if (cmd === 'diagnose' && source.options) throw new Error(source.note);
  if (dir && !fileAt(dir,manifest.entry)) throw Error('缺少 '+manifest.entry+'，'+(source.build || source.note || '请先构建'));
  const result = core.inspect(target,{syntax:true});
  check(isDeepStrictEqual(result.manifest,manifest),'检查期间 plugin.json 被修改，请重新验收');
  if (dir) {
    const current = project.assertCurrent(dir,result);
    check(current?.purpose === managed?.purpose,'检查期间作者工程配置被修改，请重新验收');
  }
  const entry = result.entries[manifest.entry];
  const warning = manifest.level === 4 && nodeEntryWarning(entry);
  const info = { ...inspect(dir,manifest,managed), ...(warning ? { warnings:[warning] } : {}) };
  if (cmd === 'inspect') return info;
  const zip = data.zip || core.packZip(result.entries);
  const snapshot = core.readZip(zip);
  check(snapshot[manifest.entry]?.equals(entry) && snapshot['plugin.json']?.equals(result.entries['plugin.json']),
    '项目与 ZIP 字节不一致');
  const market = cmd !== 'simulate' && dir ? tools.marketCheck(dir) : null;
  if (cmd === 'diagnose') return { ...info, market, ...preflight(dir,manifest), ...output(zip,opts),
    scope:'静态检查通过，未执行插件，未验证业务结果' };
  const report = simulate({zip,manifest,dir,managed,options:opts});
  check(report.entrySha256 === sha256(entry),'实际运行的入口摘要与包内文件不一致');
  if (cmd === 'verify') check(!report.untestedProviders.length,
    'tests/cases.json 缺少接口的执行样例 '+report.untestedProviders.join(', '));
  return { ...info, market, ...report, buildSource, ...output(zip,opts) };
}

function issue(message) {
  const map = [
    [/^project\.json/,'project.json','核对图片文件名、格式、含义和版本号'],
    [/src\/main\.json/, 'src/main.json','检查规则字段与类型，确认后重新 build'],
    [/cases\.json/, CASES,'根据接口核对 input、settings 和 expected，保留能成功执行的样例'],
    [/--source|plugin\.wasm/, 'plugin.wasm','用 locate <目录> build 找到对应源码，确认后重新构建'],
    [/plugin\.js/,'plugin.js','检查 UTF-8、语法和 providers 导出'],
    [/market-check|market\.json/,'market.json','核对 Python 环境、分类、README 和图片路径'],
    [/theme\.json|theme asset|主题/,'theme.json','对照声明逐个检查资源名、路径与权限'],
    [/\.whale-dev/ ,'.whale-dev/project.json','核对工程用途及工具版本'],
  ];
  const [,file,action] = map.find(([pattern]) => pattern.test(message)) ||
    [null,'plugin.json','检查目标目录、清单、接口和权限，运行 author.js api 核对可用能力'];
  return {file, message, action};
}

function command(cmd,target,args,tools) {
  const opts = optionsFor(cmd,args);
  try {
    const data = readTarget(target);
    check(cmd !== 'verify' || data.dir,'verify 需要作者项目目录。已有 ZIP 请用 diagnose 或 simulate --cases 核对');
    if (data.sticker) return stickerCommand(cmd,data.dir,target,opts);
    return data.theme ? themeCommand(cmd,data,opts,tools) : pluginCommand(cmd,data,target,opts,tools);
  } catch (error) {
    if (cmd !== 'diagnose') throw error;
    return {ok:false, executed:false, installed:false, issues:[issue(error.message)]};
  }
}

module.exports = { command, output };
