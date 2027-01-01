'use strict';

const assert = require('node:assert/strict');
const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { main } = require('../scripts/skills/whale-plugin-author/scripts/author');
const { readZip } = require('../scripts/skills/whale-plugin-author/scripts/lib/host-cli');

const host = process.env.WHALE_CONTRACT_HOST;
const skip = host ? false : '设置 WHALE_CONTRACT_HOST，使用配套的鲸鲸运行时';
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const message = { platform:'wechat', chatType:'private', chatId:'example', senderId:'sender', text:'约好免回复' };
const status = { version:'4.10.0', running:true, pluginProtocol:'whale-plugin/1' };

function fixture(t) {
  const { UnifiedPluginRuntime } = require(path.resolve(host,'src/services/unifiedPluginRuntime'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(),'whale-verified-'));
  const dataDir = path.join(root,'isolated'), calls = [];
  const runtime = new UnifiedPluginRuntime({dataDir, logger:null,
    hostCall:async (name,input) => { calls.push({name,input}); return status; }});
  t.after(async () => {
    await runtime.stop();
    fs.rmSync(root,{recursive:true,force:true,maxRetries:5});
  });
  function install(purpose,settings = {},edit) {
    const dir = path.join(root,purpose), out = dir+'.zip';
    const made = main(['create',dir,purpose]);
    if (edit) edit(dir);
    const report = main(['verify',dir,...(made.level===4 ? ['--trusted'] : []),'--out',out]);
    const bytes = fs.readFileSync(out);
    assert.equal(report.sha256,hash(bytes));
    const entries = readZip(bytes), manifest = JSON.parse(entries['plugin.json']);
    assert.equal(report.entrySha256,hash(entries[manifest.entry]));
    return loadPackage(bytes,settings,report.sha256);
  }
  function loadPackage(bytes,settings,expectedHash) {
    assert.equal(hash(bytes),expectedHash);
    const entries = readZip(bytes), manifest = JSON.parse(entries['plugin.json']);
    assert.deepEqual(Object.keys(entries).sort(),['plugin.json',manifest.entry].sort());
    const folder = path.join(dataDir,'plugins',manifest.id);
    fs.mkdirSync(path.join(folder,'data'),{recursive:true});
    for (const [name,data] of Object.entries(entries)) fs.writeFileSync(path.join(folder,name),data);
    const full = manifest.level===4;
    const grant = {epoch:randomUUID(),packageHash:hash(bytes),manifestHash:hash(entries['plugin.json']),
      entryHash:hash(entries[manifest.entry]),enabled:true,level:manifest.level,
      fullAccess:full,nodeFullConfirmed:full,chatConfirmed:manifest.level===3,
      approvedCalls:manifest.calls,approvedProviders:Object.keys(manifest.provides),
      approvedDataAccess:manifest.dataAccess || [],settings};
    const file = path.join(folder,'grant.json');
    fs.writeFileSync(file,JSON.stringify(grant));
    const flow = runtime.read(manifest.id);
    assert.ok(flow,manifest.id+' needs to load in the paired host');
    assert.equal(flow.packageHash,expectedHash);
    return {flow, file, grant};
  }
  return {install,loadPackage,calls,runtime};
}

test('作者包由真实受限 worker 执行，配置覆盖、重新读取和撤权立即生效', {skip}, async t => {
  const {install,runtime} = fixture(t);
  for (const [purpose,input,expected] of [
    ['integer-tool','鲸🌊',2],
    ['text-tool','  鲸🌊\n','鲸🌊'],
    ['prompt-enhancer',{message,system:'说明'},{system:'说明\n请简明回答。'}],
    ['reply-enhancer',{message,system:'会被过滤',text:'草稿'},{text:'草稿 🌊'}],
    ['before-send',{message,text:'正文'},{text:'正文（自动回复）'}],
    ['agent-tool',{tool:'lookup',args:{key:'蓝鲸'}},{text:'一种须鲸'}],
  ]) {
    const {flow} = install(purpose);
    const provider = flow.hooks[0];
    const options = {chatId:message.chatId,agentConsent:id => id===flow.id};
    assert.deepEqual(await runtime.invoke(flow,provider,input,options),expected,purpose);
  }
  const {flow,file,grant} = install('reply-gate');
  const invoke = current => runtime.invoke(current,'chat.pre_reply@1',{message,localWechat:false},{chatId:message.chatId});
  assert.deepEqual(await invoke(flow),{action:'skip'});
  fs.writeFileSync(file,JSON.stringify({...grant,settings:{keywords:[]}}));
  await assert.rejects(invoke(flow),{code:'grant_revoked'});
  assert.deepEqual(await invoke(runtime.read(flow.id)),{action:'pass'});
  fs.writeFileSync(file,JSON.stringify({...grant,enabled:false}));
  assert.equal(runtime.read(flow.id),null);
});

test('从作者 ZIP 启动真实 Node worker，手动、定时及已授权的旧联网入口分别执行', {skip}, async t => {
  const {install,runtime,calls} = fixture(t);
  const manual = install('host-tool').flow;
  const tick = install('scheduled-task').flow;
  const http = install('http-tool').flow;
  assert.deepEqual(await runtime.invoke(manual,'tool.run@1',{}),status);
  assert.deepEqual(await runtime.invoke(tick,'task.tick@1',{scheduledAt:1,now:2,settings:{}}),{});
  assert.equal(await runtime.invoke(http,'tool.run@1','示例'),'联网查询未开启');
  assert.deepEqual(calls,[{name:'status.read@1',input:{}},{name:'status.read@1',input:{}}]);

  // 模拟早期插件自己的开关判断。此处理函数只返回合成参数，不需要任何真实网络。
  const {flow} = install('agent-tool-node',{allowAgentQueries:false},dir => {
    const file = path.join(dir,'plugin.json');
    const manifest = JSON.parse(fs.readFileSync(file));
    manifest.settingsSchema.properties.allowAgentQueries = {type:'boolean'};
    fs.writeFileSync(file,JSON.stringify(manifest));
    fs.writeFileSync(path.join(dir,'plugin.js'),[
      "exports.providers = {'agent.tool@1': async ({args},{settings}) => {",
      "  if (settings.allowAgentQueries !== true) throw Error('disabled');",
      "  return {text:args.q};",
      "}};",
    ].join('\n'));
    fs.writeFileSync(path.join(dir,'tests/cases.json'),JSON.stringify([
      {input:{tool:'lookup',args:{q:'样例'}},settings:{allowAgentQueries:false},expected:{text:'样例'}},
    ]));
  });
  const {listAgentPluginTools} = require(path.resolve(host,'src/services/agentPluginTools'));
  const bot = {pluginRuntime:runtime,config:{agentTools:{enabled:true,webSearch:true}}};
  const [tool] = listAgentPluginTools(bot);
  assert.equal(tool?.name,'plugin_'+flow.id+'_lookup');
  assert.equal(await tool.execute({q:'旧配置'}),'旧配置');
  bot.config.agentTools.webSearch = false;
  assert.deepEqual(listAgentPluginTools(bot),[]);
  await assert.rejects(tool.execute({q:'撤权后'}),{code:'agent_plugin_not_consented'});
});

test('两个既有市场包兼容旧关闭值，联网前的参数校验和表情授权仍然生效', {skip}, async t => {
  const {loadPackage,runtime,calls} = fixture(t);
  const {listAgentPluginTools} = require(path.resolve(host,'src/services/agentPluginTools'));
  const bot = {pluginRuntime:runtime,config:{agentTools:{enabled:true,webSearch:true}}};
  // 只运行已核对的固定版本。带空格的合成值在两个包里都先于 fetch 被拒绝。
  for (const [id,sha,query] of [
    ['gengwiki','960de930f8542751c2c8a23b27f43bc03ab25f9560b88ef9f28f552114a255fd','search_memes'],
    ['gengwiki-companion','fe4b9627be98e7e6c4fd7b166b41c9b134d2a280e2e98623f3f73b102c7008b6','search_people'],
  ]) {
    const bytes = fs.readFileSync(path.join(__dirname,'../packages',id+'-1.0.0.zip'));
    const settings = {allowAgentQueries:false,apiKey:'invalid offline fixture'};
    if (id==='gengwiki-companion') settings.allowStickerSend = false;
    const {file} = loadPackage(bytes,settings,sha);
    const run = async name => {
      const tool = listAgentPluginTools(bot).find(item => item.name==='plugin_'+id+'_'+name);
      assert.ok(tool,name);
      const result = JSON.parse(await tool.execute({q:'示例'}));
      return id==='gengwiki' ? result.code : result.error.code;
    };
    assert.equal(await run(query),'unauthorized');
    if (id==='gengwiki-companion') assert.equal(await run('search_stickers'),'sticker_send_disabled');
    assert.deepEqual(JSON.parse(fs.readFileSync(file)).settings,settings);
  }
  assert.deepEqual(calls,[]);
});
