'use strict';

// 仅供作者主动指定 --source 并已审查源码的旧工程使用。静态命令不进入此文件。
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { registry } = require('./pluginProtocol');
const { compileRestricted } = require('./unifiedWasm');
const { check,fileAt } = require('./author-project');

function compareBuild(dir,manifest,options) {
  check(options.trusted,'自定义构建脚本会在本机运行，请先审查源码，再传 --trusted');
  check(manifest.level < 4 && ['js','c'].includes(options.source),'仅旧 Wasm 工程支持 --source js|c');
  const c = options.source === 'c', script = c ? 'build-c.js' : 'build.js';
  const names = c ? [script,'plugin.c'] : [script];
  if (!c && fileAt(dir,'wasm-builder.js')) names.push('wasm-builder.js');
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(),'whale-source-'));
  try {
    // 拷贝同一编译路线的文件，在空目录重建，防止编译器沿用旧产物。
    // 这只保护原来的文件，不隔离不可信脚本。不会执行 test.js 或任意命令字符串。
    for (const name of [...names,'plugin.json']) {
      const file = fileAt(dir,name);
      check(file && fs.statSync(file).size <= 1024*1024,'缺少或无法读取 '+name);
      fs.copyFileSync(file,path.join(scratch,name),fs.constants.COPYFILE_EXCL);
    }
    const env = { TEMP:scratch, TMP:scratch, TMPDIR:scratch };
    for (const key of ['SystemRoot','PATH','PATHEXT','CLANG']) if (process.env[key]) env[key]=process.env[key];
    const result = spawnSync(process.execPath,[script],{env,cwd:scratch,windowsHide:true,stdio:'ignore',timeout:30000});
    check(!result.error && result.status === 0,script+' 独立构建失败。'+
      (c ? '请检查 clang 的 wasm32 支持和 wasm-ld，保持原插件等级' : '检查构建脚本是否只依赖模板文件'));
    const generated = fileAt(scratch,manifest.entry);
    const limit = registry.levels[manifest.level].maxEntryBytes;
    check(generated && fs.statSync(generated).size <= limit, script+' 未生成有效的受限入口');
    const bytes = fs.readFileSync(generated);
    compileRestricted(bytes,manifest.level);
    const entry = fileAt(dir,manifest.entry);
    if (entry) {
      check(fs.statSync(entry).size <= limit && fs.readFileSync(entry).equals(bytes),
        manifest.entry+' 与 '+script+' 的新构建不一致，已保留旧文件。请确认源码并运行 node '+script);
    } else fs.writeFileSync(path.join(dir,manifest.entry),bytes,{flag:'wx'});
    return script;
  } finally {
    const item = fs.lstatSync(scratch,{throwIfNoEntry:false});
    if (item?.isDirectory() && !item.isSymbolicLink() && path.dirname(fs.realpathSync(scratch)) === fs.realpathSync(os.tmpdir())) {
      fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3});
    }
  }
}

module.exports = { compareBuild };
