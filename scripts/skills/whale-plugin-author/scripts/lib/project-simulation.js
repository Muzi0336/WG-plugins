'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { compileFunction } = require('node:vm');
const { isDeepStrictEqual } = require('node:util');
const { registry, validateSettings } = require('./pluginProtocol');
const { matchesSchema } = require('./capabilitySchema');
const { compileRestricted, executeRestricted } = require('./unifiedWasm');
const { readZip, manifestFrom } = require('./host-cli');
const { fileAt, readData, check, CASES, sha256 } = require('./author-project');

const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
const own = (value,key) => Object.hasOwn(value,key);
const agent = registry.agentTools;
const size = value => Buffer.byteLength(JSON.stringify(value));
const allowed = ['name','provider','input','settings','expected','expectedError','calls','http','state'];
const errors = ['invalid_settings','invalid_agent_args','invalid_input'];

function prepare(manifest, sample) {
  check(isObject(sample) && own(sample,'input') && Object.keys(sample).every(k => allowed.includes(k)),
    '检查 input 或未知字段');
  check(own(sample,'expected') !== own(sample,'expectedError'),'每条用例需要 expected 或 expectedError 二选一');
  if (own(sample,'expectedError')) check(errors.includes(sample.expectedError),'不支持这个 expectedError');
  const names = Object.keys(manifest.provides);
  const name = sample.provider ?? (names.length === 1 ? names[0] : null);
  check(typeof name === 'string' && names.includes(name),'provider 必须在 plugin.json 中声明');
  const spec = registry.providers[name];
  const { input, state = {}, calls = [], http = [] } = sample;
  let { settings = {} } = sample;
  check(isObject(state) && size(state) <= 8192,'state 应为不超过 8 KiB 的对象');
  check(Array.isArray(calls) && calls.length <= registry.limits.maxCallsPerInvocation && Array.isArray(http) && http.length <= 64,
    'calls 和 http 需要受限的模拟请求数组');
  let rejection = '';
  try { validateSettings(settings,manifest.settingsSchema); }
  catch { rejection = 'invalid_settings'; }
  if (!rejection && (size(input) > registry.limits.maxInvocationBytes || !matchesSchema(input,spec.inputSchema))) {
    rejection = 'invalid_input';
  }
  if (!rejection && name === agent.capability) {
    if (manifest.level === 4) settings = { ...settings, [agent.nodeConsentSetting]:true };
    else settings = {};
    if (!own(manifest.agentTools,input.tool) || size(input.args) > agent.maxArgsBytes ||
      !matchesSchema(input.args,manifest.agentTools[input.tool].parameters)) rejection = 'invalid_agent_args';
  }
  if (rejection || own(sample,'expectedError')) {
    check(rejection && sample.expectedError === rejection, '输入或 settings 与预期不一致，实际为 '+(rejection || '允许执行'));
    check(!calls.length && !http.length,'预期被拒绝的输入不能发起调用');
  } else {
    check(matchesSchema(sample.expected,spec.outputSchema),'expected 不符合 '+spec.outputSchema);
  }
  return { name, input, settings, state, calls, http, spec, rejection };
}

// 只模拟显式列出的响应。在插件捕获异常或漏掉 await 时也要报告多余请求。
function fixtures(manifest, { calls,http }) {
  let called = 0, fetched = 0, fault;
  function reject(message) { fault = message; throw Error('fixture_mismatch'); }
  function call(name, input) {
    const row = calls[called++], spec = registry.calls[name];
    if (!manifest.calls.includes(name) || !spec || spec.enabled === false || row?.name !== name ||
      !isDeepStrictEqual(row.input,input) || !matchesSchema(input,spec.inputSchema) ||
      !matchesSchema(row.output,spec.outputSchema)) reject('calls 与声明、参数或响应不匹配');
    return Promise.resolve(structuredClone(row.output));
  }
  function fetch(url, init = {}) {
    const row = http[fetched++];
    if (!row || String(url) !== row.url || (init.method || 'GET').toUpperCase() !== (row.method || 'GET') ||
      !Number.isInteger(row.status) || row.status < 200 || row.status > 599 ||
      !isDeepStrictEqual(init.body,row.requestBody)) reject('http 请求与离线样例不匹配，已阻止请求');
    // 使用原生 Response 保留读取流、响应头和重复消费的真实语义。只在内存中构造它。
    const body = row.body === undefined ? null :
      typeof row.body === 'string' ? row.body : JSON.stringify(row.body);
    const headers = row.headers || { 'content-type':typeof row.body === 'string' ? 'text/plain' : 'application/json' };
    try { return Promise.resolve(new Response(body,{ status:row.status, headers })); }
    catch { reject('http 样例的状态码、响应头或响应正文无效'); }
  }
  return { call,fetch, get fault() { return fault; }, confirm() {
    check(!fault, fault);
    check(called === calls.length,'calls 中的预期调用没有发生');
    check(fetched === http.length,'http 中的预期请求没有发生');
  } };
}

async function nodeProvider(bytes, row, mock) {
  // 这是已受信任作者代码的离线夹具。进程超时和注入 fetch 都不能隔离恶意 Node 代码。
  const exports = {}, module = { exports };
  const unavailable = () => { throw Error('unsupported_module'); };
  globalThis.fetch = mock.fetch;
  const load = compileFunction(new TextDecoder('utf-8',{fatal:true}).decode(bytes).replace(/^#![^\r\n]*/,''),
    ['exports','require','module','__filename','__dirname'],{filename:'plugin.js'});
  load.call(exports, exports, unavailable, module, 'plugin.js','.');
  const providers = module.exports?.providers;
  if (!providers || !own(providers,row.name) || typeof providers[row.name] !== 'function') throw Error('missing_provider');
  const context = Object.freeze({ settings:row.settings, state:row.state,
    signal:new AbortController().signal, host:Object.freeze({ call:mock.call }) });
  const result = await providers[row.name](row.input,context);
  return JSON.parse(JSON.stringify(result === undefined ? null : result));
}

function projectInput(row, manifest) {
  if (!['chat.prompt@1','chat.reply@1','chat.before_send@1','chat.generate@1'].includes(row.name)) return;
  const grants = manifest.dataAccess || [];
  const system = grants.includes('model.prompt') || grants.includes('system-prompt');
  const history = grants.includes('chat.history') || grants.includes('conversation-history');
  const trim = (obj, depth) => {
    if (!isObject(obj) || depth > 3) return;
    if (!system) delete obj.system;
    if (!history) delete obj.history;
    for (const key of ['output','previous']) trim(obj[key],depth+1);
  };
  trim(row.input,0);
  if (row.name === 'chat.generate@1' && !history && Array.isArray(row.input.turns)) row.input.turns = [];
}

async function execute(manifest, bytes, sample, row, wasm) {
  const mock = fixtures(manifest,row);
  projectInput(row,manifest);
  let value;
  try {
    value = wasm ? executeRestricted(wasm,manifest.level,row.name,row.input,row.settings,manifest.compat,row.state)
      : await nodeProvider(bytes,row,mock);
  } catch {
    throw Error(mock.fault || (wasm ? 'plugin.wasm 运行失败，请核对输入、输出大小及导入'
      : 'plugin.js 执行失败，检查 providers 导出和处理函数，离线夹具不加载其他模块'));
  }
  mock.confirm();
  check(matchesSchema(value,row.spec.outputSchema),'输出不符合 '+row.spec.outputSchema);
  check(size(value) <= (row.name === agent.capability ? agent.maxOutputBytes : registry.limits.maxInvocationBytes),
    '输出过大');
  check(isDeepStrictEqual(value,sample.expected),'实际结果与 expected 不符，请核对源码、输入和预期');
}

async function worker() {
  const { zip, samples } = JSON.parse(fs.readFileSync(0,'utf8'));
  const entries = readZip(Buffer.from(zip,'base64'));
  const manifest = manifestFrom(entries['plugin.json']), bytes = entries[manifest.entry];
  const wasm = manifest.level < 4 ? compileRestricted(bytes,manifest.level) : null;
  const cases = [];
  for (const [index, sample] of samples.entries()) {
    try {
      const row = prepare(manifest,sample);
      if (!row.rejection) await execute(manifest,bytes,sample,row,wasm);
      cases.push({ index:index+1, provider:row.name, passed:true, executed:!row.rejection,
        ...(row.rejection ? { expectedError:row.rejection } : {}),
        hostCalls:row.calls.length, httpRequests:row.http.length });
    } catch (error) {
      return {ok:false, index:index+1, error:error.message};
    }
  }
  return {ok:true, cases, entrySha256:sha256(bytes)};
}

function samplesFor(dir, file) {
  const name = file ? path.basename(file) : CASES;
  const parent = file ? path.dirname(path.resolve(file)) : dir;
  check(parent && fileAt(parent,name),'缺少 '+CASES+'，请提供 --cases <合成用例.json>');
  const samples = readData(parent,name,2*1024*1024);
  check(Array.isArray(samples) && samples.length > 0 && samples.length <= 100,'用例文件应有 1 至 100 条用例');
  return { name, samples };
}

function simulate({zip,manifest,dir,managed,options}) {
  check(managed?.source || options.trusted,
    '执行 Node 或自定义入口前请先审查源码并显式传 --trusted。离线模拟不提供安全沙箱');
  const {name,samples} = samplesFor(dir,options.cases);
  // 不传作者的环境凭据、Node 预加载参数或真实宿主。子进程直接读取将交付的 ZIP 快照。
  const env = { LANG:'C.UTF-8' };
  for (const key of ['SystemRoot','TEMP','TMP','TMPDIR']) if (process.env[key]) env[key]=process.env[key];
  const result = spawnSync(process.execPath,[__filename,'--run-cases'],{
    input:JSON.stringify({ zip:zip.toString('base64'), samples }), encoding:'utf8', windowsHide:true,
    stdio:['pipe','pipe','ignore'], env, timeout:10000, killSignal:'SIGKILL', maxBuffer:512*1024,
  });
  check(result.error?.code !== 'ETIMEDOUT','用例运行超时，检查循环、未完成的 Promise 或拆分用例');
  let report;
  try { report = JSON.parse(result.stdout); } catch {}
  check(result.status === 0 && report,'执行进程未完成，请检查 '+manifest.entry+' 和用例');
  check(report.ok,name+' 第 '+report.index+' 条 · '+report.error);
  check(report.cases.length === samples.length && report.cases.some(item => item.executed),
    name+' 至少需要一个成功执行入口的用例');
  const untested = Object.keys(manifest.provides).filter(p => !report.cases.some(c => c.executed && c.provider===p));
  return { ...report, executed:true, installed:false, authorizationGranted:false, untestedProviders:untested,
    scope:'离线样例，仅模拟已声明的宿主调用和 fetch。未验证客户端授权、真实网络或消息收发' };
}

if (require.main === module && process.argv[2] === '--run-cases') {
  const write = process.stdout.write.bind(process.stdout);
  console.log = console.info = console.debug = () => {};
  worker().then(value => write(JSON.stringify(value))).catch(() => { process.exitCode = 1; });
}

module.exports = { simulate, samplesFor, prepare };
