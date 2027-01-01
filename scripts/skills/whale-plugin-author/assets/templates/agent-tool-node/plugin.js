'use strict';

const DEFAULT_ENDPOINT = 'https://example.invalid/api';

exports.providers = {
  'agent.tool@1': async ({ tool, args }, { signal } = {}) => {
    if (tool !== 'lookup') return { text: '未知工具' };
    const url = DEFAULT_ENDPOINT + '?q=' + encodeURIComponent(args.q);
    const response = await fetch(url, { signal, redirect:'error' });
    if (!response.ok) return { text: '查询失败' };
    const data = await response.json();
    return { text: JSON.stringify({ untrusted: true, items: Array.isArray(data.items) ? data.items.slice(0, 5) : [] }) };
  },
};
