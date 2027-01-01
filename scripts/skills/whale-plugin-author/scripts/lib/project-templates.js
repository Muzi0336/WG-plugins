'use strict';

const { select } = require('../select-level');
const { registry, validateSchemaValue } = require('./pluginProtocol');
const object = properties => ({ type:'object', properties, additionalProperties:false });
const word = { type:'string', minLength:1, maxLength:64 };
const affixes = object({
  prefix: { type:'string', title:'前缀', maxLength:256 },
  suffix: { type:'string', title:'后缀', maxLength:256 },
});
const keywords = { type:'array', title:'触发关键词', description:'一项一个，匹配正文中的任意一项。空列表关闭匹配。',
  items:word, maxItems:24 };
const gate = object({ keywords });
const query = name => ({
  lookup: {
    description:'按关键词查询公开信息。不要发送聊天记录、账号或私密信息。',
    parameters:{ ...object({ [name]:word }), required:[name] },
  },
});
const manual = { provider:'tool.run@1', mode:'tool', scope:'manual', category:'utilities' };
const agent = { provider:'agent.tool@1', mode:'tool', scope:'agent', category:'models' };
const enhance = { mode:'enhance', scope:'all', category:'chat', settingsSchema:affixes };
const catalog = {
  'integer-tool': { ...manual, name:'统计文本字数', source:{ unit:'codepoints' },
    guide:'unit 可选 codepoints（Unicode 码点）或 bytes（UTF-8 字节）。换行也计入。' },
  'text-tool': { ...manual, name:'整理文本', source:{ trim:true, prefix:'', suffix:'' },
    guide:'trim 去除两端 ASCII 空白，再拼接 prefix 和 suffix。手动工具只能读取本次输入。' },
  'reply-gate': { provider:'chat.pre_reply@1', mode:'gate', scope:'all', category:'chat',
    name:'按关键词决定是否回复', source:{ keywords:['免回复'], onMatch:'skip' }, settingsSchema:gate,
    guide:'keywords 按字面匹配消息正文，区分大小写。onMatch 可选 skip（跳过）或 wake（唤醒），未命中时 pass。用户设置覆盖内置列表，空列表关闭匹配。' },
  'prompt-enhancer': { ...enhance, provider:'chat.prompt@1', name:'补充系统提示词',
    source:{ prefix:'', suffix:'\n请简明回答。' }, dataAccess:['model.prompt'] },
  'reply-enhancer': { ...enhance, provider:'chat.reply@1', name:'加工回复草稿',
    source:{ prefix:'', suffix:' 🌊' } },
  'before-send': { ...enhance, provider:'chat.before_send@1', name:'发送前补充文字',
    source:{ prefix:'', suffix:'（自动回复）' } },
  'agent-tool': { ...agent, name:'离线查询词条', agentTools:query('key'),
    source:{ answers:{ '蓝鲸':'一种须鲸' }, fallback:'没有对应词条' },
    guide:'在 answers 中填写精确匹配的词条，找不到时返回 fallback。调用 lookup，参数为 key。' },
  'host-tool': { ...manual, name:'手动读取鲸鲸状态', calls:['status.read@1'], template:'host-tool',
    guide:'手动运行时调用 status.read@1，返回版本和运行状态。' },
  'scheduled-task': { provider:'task.tick@1', mode:'schedule', scope:'all', intervalSeconds:60, category:'automation',
    name:'定时读取鲸鲸状态', calls:['status.read@1'], template:'scheduled-task',
    guide:'在 plugin.json 的 intervalSeconds 调整间隔。测试只触发一次定时回调。' },
  'http-tool': { ...manual, name:'手动联网查询', template:'http-tool', systemNeeds:['network'],
    settingsSchema:object({ allowQueries:{ type:'boolean', title:'允许联网查询', description:'默认关闭。启用后发送手动输入的查询词。' } }),
    guide:'在 plugin.js 填写实际固定服务地址和解析方式。默认关闭，只将手动输入的词发往该服务。说明数据去向和失败处理。' },
  'agent-tool-node': { ...agent, name:'联网 Agent 查询', template:'agent-tool-node', systemNeeds:['network'],
    agentTools:query('q'),
    settingsSchema:object({ [registry.agentTools.nodeConsentSetting]:{ type:'boolean', enum:[true], title:'联网 Agent 自动查询',
      description:'协议兼容字段，由宿主在获批的 Agent 调用中固定开启。' } }),
    guide:'使用 lookup 和 q。填入固定服务地址，说明查询词去向和不可信结果的使用限制。获批的 Agent 调用在聊天工具和联网功能开启时自动可用。' },
};

function definition(purpose) {
  if (!Object.hasOwn(catalog,purpose)) throw new Error('未知项目用途，请运行 author.js templates');
  const d = catalog[purpose];
  const kind = d.scope === 'agent' ? purpose : d.provider.startsWith('chat.') ? 'chat'
    : purpose === 'integer-tool' ? purpose : 'text-tool';
  const choice = select({ kind, providers:[d.provider], calls:d.calls || [], systemNeeds:d.systemNeeds || [] });
  if (!choice.level || Boolean(d.source) !== (choice.level < 4)) throw new Error('请核对工具与宿主的协议版本和权限');
  return { ...d, level:choice.level };
}

function templates() {
  return Object.keys(catalog).map(purpose => {
    const { name, level, provider, calls = [], systemNeeds = [] } = definition(purpose);
    return { purpose, name, level, provider, calls, systemNeeds, fullSystemPermissions:level === 4 };
  });
}

function manifestFor(id, d) {
  const { runtime, entry } = registry.levels[d.level];
  const descriptor = { mode:d.mode, scope:d.scope };
  if (d.intervalSeconds) descriptor.intervalSeconds = d.intervalSeconds;
  const manifest = { format:'whale-plugin/1', id, name:d.name, author:'请填写作者名', version:'1.0.0',
    minAppVersion:'4.10.0', description:d.name, level:d.level, entry, runtime,
    provides:{ [d.provider]:descriptor }, calls:d.calls || [] };
  for (const key of ['settingsSchema','agentTools','dataAccess']) if (d[key]) manifest[key] = d[key];
  return manifest;
}

function validateSource(source, d) {
  function check(ok, note) {
    if (!ok) throw new Error('src/main.json · ' + note);
  }
  check(source && typeof source === 'object' && !Array.isArray(source),'需要 JSON 对象');
  for (const key of Object.keys(source)) check(Object.hasOwn(d.source,key),'未知字段 ' + key);
  for (const key of Object.keys(d.source)) check(Object.hasOwn(source,key),'缺少 ' + key);
  if ('unit' in d.source) check(['bytes','codepoints'].includes(source.unit),'unit 应为 bytes 或 codepoints');
  if ('prefix' in d.source) {
    for (const k of ['prefix','suffix']) check(validateSchemaValue(source[k],affixes.properties[k]),k+' 应为最多 256 字的文本');
    if ('trim' in d.source) check(typeof source.trim === 'boolean','trim 应为 true 或 false');
  }
  if ('keywords' in d.source) {
    check(validateSchemaValue(source.keywords,keywords),'keywords 最多 24 项，每项 1 至 64 字');
    check(['skip','wake'].includes(source.onMatch),'onMatch 应为 skip 或 wake');
  }
  if ('answers' in d.source) {
    const valid = s => typeof s === 'string' && Buffer.byteLength(JSON.stringify({text:s})) <= registry.agentTools.maxOutputBytes;
    check(valid(source.fallback),'fallback 需要符合 Agent 输出大小限制的文本');
    const { answers } = source;
    check(answers && typeof answers === 'object' && !Array.isArray(answers),'answers 需要词条对象');
    for (const [key,value] of Object.entries(answers)) {
      check(validateSchemaValue(key,word) && valid(value),'answers 的键需 1 至 64 字，值需符合 Agent 输出大小限制');
    }
  }
}

function guide(id, d) {
  const trusted = d.level === 4 ? ' --trusted' : '';
  return [
    '# ' + d.name, '', '项目 ID 为 ' + id + '。投稿前请填写真实作者、名称、说明和兼容范围。',
    '', '## 修改功能', '',
    d.source ? '修改 src/main.json。plugin.wasm 是生成文件，构建工具在 .whale-dev 中。'
      : '修改 plugin.js 中的处理函数。启用需要完整系统权限，先审查源码和数据去向。',
    d.guide || '修改 prefix 和 suffix，用户设置可分别覆盖它们。超过接口字数上限时保留原文。',
    '', '在 plugin.json 中维护声明和设置控件，在 market.json 中改市场分类。使用 ' + d.provider + '，等级 ' + d.level + '。',
    d.dataAccess ? '请披露需要本轮系统提示词，未声明会话历史。' : '',
    d.level === 3 ? '需要用户同意读取聊天内容。请用合成样例。' : '',
    '', '## 本地验收', '',
    '同步修改 tests/cases.json 中的输入和预期结果。仅在自己信任的工程中运行 dev.js。',
    '使用 Node 18 或更高版本，市场检查还需要 Python 3.10 或更高版本。', '',
    '~~~sh', 'node dev.js locate main', 'node dev.js diagnose', 'node dev.js verify' + trusted,
    'node dev.js verify' + trusted + ' --out ' + id + '-1.0.0.zip', '~~~', '',
    '每次 verify 都检查最终 ZIP 里的入口。已有文件不会覆盖。投稿前用实际版本号命名。',
    '本地样例使用模拟宿主和网络，不代表客户端安装、真实服务或市场审核通过。', '',
  ].join('\n').replace(/\n{3,}/g,'\n\n');
}

module.exports = { templates, definition, manifestFor, validateSource, guide };
