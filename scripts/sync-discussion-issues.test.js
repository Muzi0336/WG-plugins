'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { syncDiscussions } = require('./sync-discussion-issues');

const plugin = (Id, Name = Id) => ({ Id, Name });
const botIssue = (number, id) => ({
  number,
  user: { login: 'github-actions[bot]' },
  body: '<!-- whale-market-discussion:' + id + ' -->\n说明',
});
const ownerIssue = (number, id) => ({
  ...botIssue(number, id),
  user: { login: 'Muzi0336' },
});

test('已有评论沿用原编号，新插件只开一个帖，同一 ID 升级复用', () => {
  const existing = { old: 47 };
  const created = [];
  const catalog = [plugin('old', '改名后'), plugin('new', '新插件'), plugin('new', '升级后')];
  const create = (issue) => { created.push(issue); return { number: 60 }; };
  assert.deepEqual(syncDiscussions(catalog, existing, [botIssue(47, 'old')], create), { old: 47, new: 60 });
  assert.equal(created.length, 1);
  assert.match(created[0].body, /^<!-- whale-market-discussion:new -->/);
  assert.deepEqual(existing, { old: 47 });
});

test('当前仓库不存在的旧映射会重新创建，不继续沿用失效编号', () => {
  const created = [];
  const result = syncDiscussions([plugin('old'), plugin('new')], { old: 47, new: 48 }, [], (issue) => {
    created.push(issue);
    return { number: 60 + created.length };
  });
  assert.deepEqual(result, { old: 61, new: 62 });
  assert.equal(created.length, 2);
});

test('有效标记可替换失效映射，避免重复开帖', () => {
  assert.deepEqual(
    syncDiscussions([plugin('old')], { old: 47 }, [botIssue(70, 'old')], () => assert.fail()),
    { old: 70 },
  );
});

test('仓库 owner 运行手动同步时复用其创建的讨论帖', () => {
  assert.deepEqual(syncDiscussions([plugin('new')], { new: 61 }, [ownerIssue(61, 'new')], () => assert.fail()), { new: 61 });
});

test('Issue 已创建但目录提交失败时，重跑找回同一个编号', () => {
  const previousRun = { ...botIssue(61, 'new'), state: 'closed' };
  assert.deepEqual(syncDiscussions([plugin('new')], {}, [previousRun], () => assert.fail()), { new: 61 });
});

test('忽略 PR 和普通用户创建的仿冒标记', () => {
  const pull = { ...botIssue(60, 'new'), pull_request: {} };
  const imitation = { ...botIssue(61, 'new'), user: { login: 'someone-else' } };
  assert.deepEqual(syncDiscussions([plugin('new')], {}, [pull, imitation], () => ({ number: 62 })), { new: 62 });
});

test('重复标记或编号归属冲突时停下来，避免把入口绑错', () => {
  assert.throws(() => syncDiscussions([plugin('new')], {}, [botIssue(60, 'new'), botIssue(61, 'new')], () => assert.fail()), /多个/);
  assert.throws(() => syncDiscussions([plugin('new')], { old: 60 }, [botIssue(60, 'new')], () => assert.fail()), /已被使用/);
});

// v5 与旧目录会共用 ID，自动评论入口必须读出两种清单格式并复用已有讨论。
test('v5 清单识别与旧目录混排时沿用同一个讨论帖', () => {
  const created = [];
  const catalog = [
    { manifest: { id: 'new-v5', name: '新版插件' } },
    plugin('new-v5', '旧版插件'),
    { manifest: { id: 'old-v5', name: '已有新版' } },
  ];
  const result = syncDiscussions(catalog, { 'old-v5': 70 }, [botIssue(70, 'old-v5')], (issue) => {
    created.push(issue);
    return { number: 71 };
  });
  assert.deepEqual(result, { 'old-v5': 70, 'new-v5': 71 });
  assert.equal(created.length, 1);
  assert.equal(created[0].title, '插件讨论｜新版插件');
});
