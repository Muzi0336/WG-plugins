#!/usr/bin/env node
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
const core = require('./lib/host-cli');
const { parseStrict, validateThemeManifest } = require('./lib/pluginProtocol');
const { nodeEntryWarning } = require('./lib/node-entry-warning');
const registry = require('./lib/pluginProtocolRegistry.json');
const { categories } = require('./lib/market-categories.json');
const project = require('./lib/author-project');
const ROOT = path.resolve(__dirname,'..');
const sdkTemplates = { 'theme-color': 'color', 'theme-dialog': 'dialog', 'theme-workspace': 'workspace', 'theme-startup': 'startup',
 'theme-selfdraw': 'selfdraw', 'theme-whalehaus': 'whalehaus' };
const themeTemplates = ['theme', 'theme-partial', 'theme-full', ...Object.keys(sdkTemplates)];
const initUsage = `init <new-dir> <${themeTemplates.join('|')}|1..4|agent-tool|agent-tool-node> [--category <id>] [--source js|c]`;
function check(c,m) { if (!c) throw new Error(m); }
function destination(target) {
 check(target, 'Missing target');
 const dest = path.resolve(target), id = path.basename(dest);
 check(!fs.lstatSync(dest, {throwIfNoEntry:false}), 'Destination exists; refusing overwrite');
 check(/^[a-z][a-z0-9-]{0,47}$/.test(id)&&!/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/.test(id),
  'Directory basename must be a valid plugin id，使用小写字母开头，后接小写字母、数字或短横线，最长 48 位');
 return dest;
}
function initOptions(args, numeric, isTheme) {
 const options = {};
 for (let i = 1; i < args.length; i += 2) {
  const key = args[i], value = args[i+1];
  check(['--category','--source'].includes(key) && value && !Object.hasOwn(options,key), initUsage);
  if (key === '--source') check(numeric && ['js','c'].includes(value), 'Only init 1..3 supports --source js|c');
  if (key === '--category') {
   check(!isTheme, 'theme projects have their own market type');
   check(Object.hasOwn(categories, value), 'unknown market category; run author.js categories');
  }
  options[key] = value;
 }
 return { category: options['--category'], useC: options['--source'] === 'c' };
}
function toolAvailable(name, args = ['--version']) {
 const r=spawnSync(name,args,{encoding:'utf8',stdio:'ignore',windowsHide:true,timeout:5000});
 return !r.error && r.status === 0;
}
function marketPython() {
 // 与实际验收使用同一个解释器。作者显式选择的解释器不可被系统默认值悄悄替代。
 const choices = process.env.PYTHON ? [process.env.PYTHON] : ['python','python3'];
 return choices.find(bin => toolAvailable(bin,['-I','-B','-c','import sys;sys.exit(sys.version_info < (3,10))']));
}
const needPython = '需要 Python 3.10 或更高版本，可设置 PYTHON 指向解释器';
function marketCheck(directory) {
 const python = marketPython();
 check(python,'market-check failed · '+needPython);
 const result = spawnSync(python, ['-I','-B','-X','utf8',path.join(__dirname,'market-check.py'),directory],
  { cwd:__dirname, encoding:'utf8', stdio:['ignore','pipe','pipe'], windowsHide:true, timeout:30000 });
 check(!result.error && result.status === 0, 'market-check failed · '+(result.error
  ? needPython
  : result.stderr.trim().split(/\r?\n/).at(-1)?.slice(0,300) || '请检查市场资料'));
 return { ...JSON.parse(result.stdout), officialReview: false };
}

function inspectThemeEntries(entries, directoryId = null) {
 const manifest=validateThemeManifest(entries['plugin.json'], {entryBytes:entries['theme.json']});
 check((!directoryId||manifest.id===directoryId||directoryId==='theme')&&/^[a-z][a-z0-9-]{0,47}$/.test(manifest.id),'theme id must match directory basename');
 const theme=parseStrict(entries['theme.json']);
 check(theme.schema===1&&theme.id===manifest.id,'theme schema/id mismatch');
 require('./theme-dev').validatePermissions(theme);
 const refs = new Set();
 const add = value => {
  // Flutter 只接收这些包内路径字符。作者项目的父目录仍可含中文和空格。
  check(typeof value === 'string' && /^[A-Za-z0-9._/-]+$/.test(value)
    && value.split('/').every(part => part && part !== '.' && part !== '..'),
    'unsafe theme asset path: use ASCII letters, digits, dot, underscore, hyphen and /');
  check(value.startsWith('background/') || value.startsWith('ui/'), 'theme assets must be under background/ or ui/');
  refs.add(value);
 };
 if(theme.background){for(const key of ['image','html','script'])if(theme.background[key])add(theme.background[key]);}
 if(theme.ui?.layout==='full'){add(theme.ui.entry);if(theme.ui.script)add(theme.ui.script);}
 for(const asset of theme.ui?.assets||[])add(asset);
 for(const surface of theme.ui?.surfaces||[]){add(surface.entry);if(surface.script)add(surface.script);}
 const assetNames=Object.keys(entries).filter(name=>name!=='plugin.json'&&name!=='theme.json');
 check(assetNames.length===refs.size&&assetNames.every(name=>refs.has(name)),'declared theme resources must exactly match package files');
 const assets={};for(const name of assetNames){check(name.split('/').every(x=>x&&x!=='.'&&x!=='..'),'unsafe theme package path');check(entries[name].length>0&&entries[name].length<=(name===theme.background?.image?5*1024*1024:2*1024*1024),'theme asset size exceeds limit');assets[name]=entries[name];}
 return {manifest,entries:Object.entries(entries).map(([name,data])=>({name,data})),theme,assets};
}
function inspectTheme(directory) {
 const entries={};
 for(const name of ['plugin.json','theme.json']){const file=path.join(directory,name);const stat=fs.lstatSync(file);check(stat.isFile()&&!stat.isSymbolicLink(),`${name} must be a regular file`);entries[name]=fs.readFileSync(file);}
 for(const root of ['background','ui']){const rootPath=path.join(directory,root);if(!fs.existsSync(rootPath))continue;const rootStat=fs.lstatSync(rootPath);check(!rootStat.isSymbolicLink()&&rootStat.isDirectory(),'theme resource roots must be real directories');const visit=rel=>{const abs=path.join(directory,...rel.split('/'));for(const item of fs.readdirSync(abs,{withFileTypes:true})){const name=rel+'/'+item.name;check(!item.isSymbolicLink(),'theme symlinks are forbidden');if(item.isDirectory())visit(name);else{check(item.isFile(),'unsupported theme resource');entries[name]=fs.readFileSync(path.join(directory,...name.split('/')));}}};if(fs.existsSync(path.join(directory,root)))visit(root);}
 return inspectThemeEntries(entries,path.basename(directory));
}

function main([cmd,target,...args]) {
 check(Number(process.versions.node.split('.')[0])>=18,'Node >=18 required');
 if(['--help','-h'].includes(cmd))return {
  start:'node scripts/author.js templates',
  commands:['templates','create <new-dir> <purpose> [--category <id>]','inspect <dir-or-zip>',
   'locate <dir> [main|settings|settings.<key>|tests|market|build|接口名|主题功能 ID]','diagnose <dir-or-zip>',
   'build <dir>','simulate <dir-or-zip> [--cases <file>] [--trusted]',
   'verify <dir> [--out <new.zip>] [--cases <file>] [--trusted] [--source js|c]',
   'doctor','api [name]','check-io <name> <input.json> [output.json]',
   'theme list [keyword]','theme dialogs [group]','theme inspect <feature-id>','theme locate <dir> <feature-id>',
   'theme serve <dir> [port]','sticker-pack <project.json>','sticker-check <id>-<version>.zip',
   'select <requirements.json>',initUsage,'categories','validate/test/trial <dir-or-zip>',
   'pack <dir> --out <new.zip>','market-check <dir>'],
  execution:'模拟与功能插件验收会执行入口，--trusted 仅用于审查过的代码。诊断、常规打包及市场自检不执行插件。',
 };
 if(cmd==='templates') {
  check(!target,'templates takes no arguments');
  return { plugins:require('./lib/project-templates').templates(), themes:themeTemplates, resources:['sticker-pack'] };
 }
 if(cmd==='create') {
  if (themeTemplates.includes(args[0])) return main(['init',target,...args]);
  if (args[0] === 'sticker-pack') {
   check(args.length === 1,'create <dir> sticker-pack');
   return require('./stickers').initialize(destination(target));
  }
  const {category} = initOptions(args,false,false);
  return project.create(destination(target),args[0],category);
 }
 if(cmd==='build') {
  check(target && !args.length,'build <dir>');
  return project.build(path.resolve(target));
 }
 if(['inspect','locate','diagnose','simulate','verify'].includes(cmd)) {
  check(target,cmd+' <dir-or-zip>');
  return require('./lib/project-commands').command(cmd,path.resolve(target),args,
   {marketCheck,inspectTheme,inspectThemeEntries});
 }
 if(cmd==='api') {
  check(!args.length,'api [name]');
  return require('./lib/interfaces').describe(target);
 }
 if(cmd==='check-io') {
  check(target && args.length>=1 && args.length<=2,'check-io <name> <input.json> [output.json]');
  return require('./lib/interfaces').checkIO(target,...args);
 }
 if(cmd==='theme') {
  check((['list','dialogs'].includes(target) && args.length<=1) || (target==='inspect' && args.length===1) ||
   (target==='locate' && args.length===2) || (target==='serve' && args.length>=1 && args.length<=2),
   'theme list [keyword] | theme dialogs [group] | theme inspect <feature-id> | theme locate <dir> <feature-id> | theme serve <dir> [port]');
  // 复用启动器作者工具的参数解析、输出和预览生命周期。
  return require('./theme-dev').run([target,...args]);
 }
 if(cmd==='categories') {
  check(!target,'categories takes no arguments');
  return { categories };
 }
 if(cmd==='sticker-pack'||cmd==='sticker-check'){
  check(target&&args.length===0,cmd+' <file>');
  return require('./stickers')(cmd,path.resolve(target));
 }
 if(cmd==='select') {check(target&&args.length===0,'select <requirements.json>');return require('./select-level').select(JSON.parse(fs.readFileSync(target,'utf8')));}
 if(cmd==='doctor') {
  const tools={node:true,python:Boolean(marketPython()),clang:toolAvailable(process.env.CLANG || 'clang'),
    'wasm-ld':toolAvailable('wasm-ld')};
  return {ok:tools.python,tools,wasmReady:true,verifyReady:tools.python,
    cWasmToolchainAvailable:tools.clang&&tools['wasm-ld'],
    note:tools.python ? '规则项目无需 C 编译器。编译 C 源码时才需检查 clang 与 wasm-ld。' :
      needPython+'。规则构建和离线模拟仍可使用。'};
 }
 if(cmd==='init') {
  const agentTool=args[0]==='agent-tool',agentToolNode=args[0]==='agent-tool-node',isTheme=themeTemplates.includes(args[0]),level=agentTool?2:agentToolNode?4:Number(args[0]);
  const numeric = ['1','2','3'].includes(args[0]);
  check(isTheme || numeric || args[0]==='4' || agentTool || agentToolNode, initUsage);
  const {category,useC} = initOptions(args,numeric,isTheme);
  const dest=destination(target), id=path.basename(dest);
  if (isTheme && Object.hasOwn(sdkTemplates, args[0])) {
   const dev = require('./theme-dev');
   fs.mkdirSync(path.dirname(dest), {recursive:true});
   dev.initialize(dest,sdkTemplates[args[0]]);
   return {ok:true,directory:dest,kind:'theme',sdk:dev.developerCatalog().sdk,
    ...(['theme-selfdraw','theme-whalehaus'].includes(args[0])?{guide:'README.md',
     edit:args[0]==='theme-whalehaus'?'ui/pages/':'ui/app.js'}:{}),
    next:args[0]==='theme-color'?'theme.json colors':'node .whale-dev/theme-dev.js serve . 4173'};
  }
  const template=isTheme?args[0]:agentTool?'agent-tool':agentToolNode?'agent-tool-node':String(level);
  // 两个编译器写入同一个入口。每个新项目只保留实际使用的那条构建路径。
  const omit = useC ? ['build.js','wasm-builder.js'] : ['build-c.js','plugin.c'];
  fs.cpSync(path.join(ROOT,'assets/templates',template),dest,{recursive:true,errorOnExist:true,force:false,
   filter: file => !numeric || !omit.includes(path.basename(file))});
  if (numeric) {
   const guide = path.join(dest, 'README.md');
   const line = useC ? '编辑 plugin.c 后运行 node build-c.js，需要支持 wasm32 的 clang 和 wasm-ld。'
    : '编辑 build.js 后运行 node build.js，直接用 Node 生成 Wasm。';
   fs.writeFileSync(guide, fs.readFileSync(guide,'utf8').replace(/^构建：.*$/m,line));
  }
  const mf=path.join(dest,'plugin.json'), m=JSON.parse(fs.readFileSync(mf,'utf8'));m.id=id;m.name=id;fs.writeFileSync(mf,JSON.stringify(m,null,2)+'\n');
  if (!isTheme) project.save(dest,project.CASES,require('./lib/project-examples').legacyCases(template));
  if(isTheme){const f=path.join(dest,'theme.json'),t=JSON.parse(fs.readFileSync(f,'utf8'));t.id=id;t.name=m.name;fs.writeFileSync(f,JSON.stringify(t,null,2)+'\n');}
  if (category !== undefined) {
   const marketFile = path.join(dest, 'market.json');
   const display = JSON.parse(fs.readFileSync(marketFile, 'utf8'));
   fs.writeFileSync(marketFile, JSON.stringify({ ...display, category }, null, 2) + '\n');
  }
  const edit = isTheme ? 'theme.json' : level === 4 ? 'plugin.js' : useC ? 'plugin.c' : 'build.js';
  const next = isTheme ? 'theme.json and declared assets' : level === 4 ? 'node test.js'
   : 'node ' + (useC ? 'build-c.js' : 'build.js') + ' && node test.js';
  return {ok:true,directory:dest,edit,...(isTheme?{kind:'theme'}:{level,...(agentTool?{kind:'agent-tool'}:agentToolNode?{kind:'agent-tool-node'}:{})}),...(category?{marketCategory:category}:{}),next};
 }
 check(['validate','test','trial','pack','market-check'].includes(cmd),'请运行 author.js --help 查看命令，用 templates 选择用途');
 check(target,'Missing target');
 check(cmd==='pack' ? args.length===2&&args[0]==='--out' : args.length===0,'Unexpected arguments');
 const isDirectory=fs.statSync(path.resolve(target)).isDirectory();
 if (isDirectory && cmd==='pack' && !fs.existsSync(path.join(target,'plugin.json')) && fs.existsSync(path.join(target,'project.json'))) {
  return require('./lib/project-commands').command('verify',path.resolve(target),args,{});
 }
 const themeEntries=isDirectory?null:core.readZip(fs.readFileSync(path.resolve(target)));
 const themeCandidate=isDirectory?(fs.existsSync(path.join(path.resolve(target),'plugin.json'))&&parseStrict(fs.readFileSync(path.join(path.resolve(target),'plugin.json'))).kind==='theme'):(themeEntries&&parseStrict(themeEntries['plugin.json']).kind==='theme');
 if(themeCandidate){
  const result=isDirectory?inspectTheme(path.resolve(target)):inspectThemeEntries(themeEntries);
  if(cmd==='trial')return {ok:true,id:result.manifest.id,kind:'theme',executed:false,installed:false};
  if(cmd==='market-check')return marketCheck(path.resolve(target));
  if(cmd==='pack'){const out=path.resolve(args[1]);check(out.endsWith('.zip'),'Output must end with .zip');const bytes=core.packZip(Object.fromEntries(result.entries.map(({name,data})=>[name,data])));fs.writeFileSync(out,bytes,{flag:'wx'});return {ok:true,file:out,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};}
  return {ok:true,id:result.manifest.id,kind:'theme',executed:false,assets:result.entries.length-2};
 }
 const result=core.inspect(path.resolve(target),{syntax:cmd!=='validate',projectOnly:['pack','market-check'].includes(cmd)});
 if(isDirectory && ['pack','market-check'].includes(cmd))project.assertCurrent(path.resolve(target),result);
 const warning=result.manifest.level===4 && nodeEntryWarning(result.entries[result.manifest.entry]);
 const diagnostics=warning ? {warnings:[warning]} : {};
 if(cmd==='trial') return {...core.trial(result.manifest),...diagnostics};
 if(cmd==='market-check') return {...marketCheck(path.resolve(target)),...diagnostics};
 if(cmd==='pack') {const out=path.resolve(args[1]);check(out.endsWith('.zip'),'Output must end with .zip');const bytes=core.packZip(result.entries);fs.writeFileSync(out,bytes,{flag:'wx'});return {ok:true,...diagnostics,file:out,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')};}
 return {ok:true,id:result.manifest.id,executed:false,syntaxChecked:cmd==='test',...diagnostics};
}
function run(args) {
 try {const result=main(args);if(result!==undefined)console.log(JSON.stringify(result,null,2));
  if (result?.ok === false) process.exitCode=1;
 }
 catch(e){console.error(e.message);process.exitCode=1;}
}
if(require.main===module) run(process.argv.slice(2));
module.exports={main,run};
