'use strict';

const { registry } = require('./pluginProtocol');
const core = require('./host-cli');
const { fileAt, readData, check, editableSettings, SOURCE, CASES } = require('./author-project');

function files(dir, manifest, managed) {
  if (!dir) return { edit:null, note:'ZIP 只包含发布文件，请回到源码工程修改' };
  const has = file => Boolean(fileAt(dir,file));
  const info = { tests:has(CASES) ? CASES : has('test.js') ? 'test.js' : null,
    guide:has('README.md') ? 'README.md' : null, market:has('market.json') ? 'market.json' : null };
  if (manifest.kind === 'theme') return { ...info, edit:'theme.json' };
  if (manifest.level === 4) return { ...info, edit:manifest.entry, build:null };
  if (managed?.source) return { ...info, edit:SOURCE, build:'node dev.js build' };
  const options = [];
  if (has('build.js')) options.push({source:'js', edit:'build.js', build:'node build.js'});
  if (has('plugin.c') && has('build-c.js')) options.push({source:'c', edit:'plugin.c', build:'node build-c.js'});
  if (options.length === 1) return { ...info,...options[0] };
  if (options.length > 1) return { ...info, edit:null, options,
    note:'有两条构建路径会写入同一份 plugin.wasm。核实使用的源码再通过 --source js 或 --source c 构建' };
  return { ...info, edit:null, note:'没有识别到源码构建入口，请按项目自己的构建说明操作' };
}

function inspect(dir, manifest, managed) {
  const source = files(dir, manifest, managed);
  const info = { ok:true, executed:false, installed:false, id:manifest.id, version:manifest.version,
    minAppVersion:manifest.minAppVersion, kind:manifest.kind || 'plugin', purpose:managed?.purpose,
    entry:manifest.entry, ...source };
  if (source.market) info.category = readData(dir,source.market)?.category;
  if (manifest.kind === 'theme') return info;
  const { level,permissionName,nodeAccessConfirmationRequired,chatConsentRequired,dataAccess,routes,calls } = core.trial(manifest);
  return { ...info, level, permissionName, nodeAccessConfirmationRequired, chatConsentRequired, dataAccess, routes,calls,
    settings:Object.keys(editableSettings(manifest)), agentTools:Object.keys(manifest.agentTools || {}),
    requiredSettings:(manifest.settingsSchema?.required || []).filter(key => Object.hasOwn(editableSettings(manifest),key)),
    ...(level === 4 && manifest.agentTools ? { automaticQueries:'批准 agent.tool@1 并开启聊天工具和联网后自动可用' } : {}),
    authorizationGranted:false,
    next:managed ? 'node dev.js verify'+(level === 4 ? ' --trusted' : '') : source.note || source.build || 'author.js diagnose <项目>' };
}

function locate(dir, manifest, managed, target = 'main') {
  check(dir,'locate 需要源码工程目录');
  const source = files(dir,manifest,managed);
  const result = {ok:true, executed:false, target, edit:source.edit, tests:source.tests, build:source.build,
    ...(source.note ? { note:source.note, options:source.options } : {})};
  if (target === 'main' || target === 'build') return result;
  if (target === 'manifest') return { ...result, edit:'plugin.json' };
  if (['tests','market','guide'].includes(target)) {
    check(source[target], '尚未找到 '+({tests:CASES,market:'market.json',guide:'README.md'})[target]);
    return { ...result, edit:source[target] };
  }
  if (manifest.kind === 'theme') {
    if (['colors','dialog','background','ui'].includes(target)) return {...result,edit:'theme.json',field:target};
    return { ...result, ...require('../theme-dev').locateFeature(dir,target) };
  }
  if (target === 'settings' || target.startsWith('settings.')) {
    const properties = editableSettings(manifest);
    const key = target.slice('settings.'.length);
    if (key === registry.agentTools.nodeConsentSetting && manifest.level === 4 && manifest.agentTools) {
      return { ...result, edit:null, note:'宿主在已获批准的 Agent 调用中固定开启，无可编辑开关' };
    }
    if (target !== 'settings') check(Object.hasOwn(properties,key),'未声明此设置，可用字段为 '+Object.keys(properties).join(', '));
    return { ...result, edit:'plugin.json', field:'settingsSchema.properties'+(key ? '.'+key : ''),
      schema:key ? properties[key] : properties, consumer:source.edit,
      ...(Object.keys(properties).length ? {} : { note:managed?.source ? '此规则不使用宿主设置，请修改 '+source.edit
        : '尚未声明设置，请同步实现读取逻辑及用例' }) };
  }
  const tool = target.startsWith('agentTools.') && target.slice('agentTools.'.length);
  if (tool && Object.hasOwn(manifest.agentTools || {},tool)) {
    return { ...result, edit:'plugin.json',field:'agentTools.'+tool, consumer:source.edit, schema:manifest.agentTools[tool] };
  }
  const provider = Object.hasOwn(manifest.provides,target);
  check(provider || manifest.calls.includes(target),
    '未声明该接口。可定位 main、settings、tests、market、manifest 或 '+[...Object.keys(manifest.provides),...manifest.calls].join(', '));
  const rule = (provider ? registry.providers : registry.calls)[target];
  return { ...result, declaration:'plugin.json',field:provider ? 'provides.'+target : 'calls',
    inputSchema:rule.inputSchema, outputSchema:rule.outputSchema, requiresConsent:rule.requiresConsent,
    details:'author.js api '+target };
}

module.exports = { files, inspect, locate };
