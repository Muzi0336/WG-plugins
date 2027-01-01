'use strict';

// 改为服务方公开的固定 HTTPS 地址，并同步修改 tests/cases.json 里的预期请求。
const ENDPOINT = 'https://example.invalid/search';

exports.providers = {
  'tool.run@1': async (input, { settings, signal }) => {
    if (settings.allowQueries !== true) return '联网查询未开启';
    if (typeof input !== 'string' || !input.trim() || [...input].length > 64) return '请输入 1 至 64 字的查询词';
    const url = ENDPOINT + '?q=' + encodeURIComponent(input);
    const response = await fetch(url, { signal, redirect:'error' });
    if (!response.ok) return '查询失败';
    const data = await response.json();
    return typeof data.title === 'string' ? data.title.slice(0, 256) : '没有结果';
  },
};
