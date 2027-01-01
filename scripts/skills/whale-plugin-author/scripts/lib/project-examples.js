'use strict';

// 预期值独立写入作者用例。构建不会根据当前插件行为重写断言。
const message = text => ({ platform:'wechat', chatType:'private', chatId:'sample', senderId:'sender', text });
const gate = text => ({ message:message(text), localWechat:false });
const lookup = key => ({ tool:'lookup', args:{key} });
const query = { tool:'lookup', args:{q:'鲸'} };
const status = { version:'4.10.0', running:true, pluginProtocol:'whale-plugin/1' };
const calls = [{ name:'status.read@1', input:{}, output:status }];

function casesFor(purpose) {
  switch (purpose) {
    case 'integer-tool': return [
      { name:'中文和表情', input:'鲸🌊', expected:2 },
      { name:'空串', input:'', expected:0 },
    ];
    case 'text-tool': return [
      { name:'清理两端空白', input:'  你好 🌊\n', expected:'你好 🌊' },
      { name:'保留中间空格', input:'a b', expected:'a b' },
      { name:'纯空白', input:'\t ', expected:'' },
    ];
    case 'reply-gate': return [
      { name:'命中内置词', input:gate('今天免回复'), expected:{action:'skip'} },
      { name:'普通消息', input:gate('下午好'), expected:{action:'pass'} },
      { name:'设置覆盖', input:gate('请稍候'), settings:{keywords:['稍候']}, expected:{action:'skip'} },
      { name:'关闭匹配', input:gate('今天免回复'), settings:{keywords:[]}, expected:{action:'pass'} },
      { name:'空词被拒绝', input:gate('下午好'), settings:{keywords:['']}, expectedError:'invalid_settings' },
    ];
    case 'prompt-enhancer':
    case 'reply-enhancer':
    case 'before-send': {
      const field = purpose === 'prompt-enhancer' ? 'system' : 'text';
      const input = { message:message('示例问题'), [field]:'示例' };
      if (purpose === 'reply-enhancer') input.system = '';
      const suffix = { 'prompt-enhancer':'\n请简明回答。', 'reply-enhancer':' 🌊', 'before-send':'（自动回复）' }[purpose];
      return [
        { name:'内置后缀', input, expected:{[field]:'示例'+suffix} },
        { name:'两端定制', input, settings:{ prefix:'「', suffix:'」' }, expected:{[field]:'「示例」'} },
        { name:'关闭后缀', input, settings:{suffix:''}, expected:{[field]:'示例'} },
      ];
    }
    case 'agent-tool': return [
      { name:'命中词条', input:lookup('蓝鲸'), expected:{text:'一种须鲸'} },
      { name:'未收录', input:lookup('未知'), expected:{text:'没有对应词条'} },
      { name:'空参数被拒绝', input:lookup(''), expectedError:'invalid_agent_args' },
    ];
    case 'host-tool': return [{ name:'读取运行状态', input:{}, calls, expected:status }];
    case 'scheduled-task': return [
      { name:'一次定时触发', input:{scheduledAt:1000, now:1001, settings:{}}, calls, expected:{} },
    ];
    case 'http-tool': {
      const settings = { allowQueries:true }, url = 'https://example.invalid/search?q=%E9%B2%B8';
      return [
        { name:'默认关闭', input:'鲸', expected:'联网查询未开启' },
        { name:'输入为空', input:'', settings, expected:'请输入 1 至 64 字的查询词' },
        { name:'查询成功', input:'鲸', settings, http:[{url,status:200,body:{title:'鲸类'}}], expected:'鲸类' },
        { name:'服务失败', input:'鲸', settings, http:[{url,status:503}], expected:'查询失败' },
      ];
    }
    case 'agent-tool-node': {
      const url = 'https://example.invalid/api?q=%E9%B2%B8';
      return [
        { name:'获批后自动查询', input:query, http:[{url,status:200,body:{items:['鲸类']}}],
          expected:{text:'{"untrusted":true,"items":["鲸类"]}'} },
        { name:'服务失败', input:query, http:[{url,status:500}], expected:{text:'查询失败'} },
      ];
    }
    default: throw new Error('此用途没有内置用例');
  }
}
function legacyCases(template) {
  switch (template) {
    case '1': return [{name:'UTF-8 字节数',input:'鲸',expected:3}];
    case '2': return [{name:'回显',input:'中文 🌊',expected:'中文 🌊'}];
    case '3': return [{name:'放行',input:gate('普通消息'),expected:{action:'pass'}}];
    case '4': return [{name:'添加前缀',input:{text:'鲸'},settings:{prefix:'蓝'},expected:{text:'蓝鲸'}}];
    case 'agent-tool': return [
      {name:'公制单位',input:{tool:'units',args:{metric:true}},expected:{text:'100 cm = 1 m'}},
      {name:'英制单位',input:{tool:'units',args:{metric:false}},expected:{text:'12 in = 1 ft'}},
    ];
    case 'agent-tool-node': return casesFor(template);
    default: throw new Error('缺少作者用例');
  }
}
module.exports = { casesFor, legacyCases };
