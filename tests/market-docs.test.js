'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.resolve(__dirname, '..');
const read = name => fs.readFileSync(path.join(root, name), 'utf8').replace(/\r\n/g, '\n');
const walk = directory => fs.readdirSync(path.join(root, directory), { withFileTypes: true })
  .flatMap(item => item.isDirectory() ? walk(`${directory}/${item.name}`)
    : item.name.endsWith('.md') ? [`${directory}/${item.name}`] : []);
const docs = ['README.md', 'AGENTS.md', '.github/pull_request_template.md',
  ...walk('docs'), ...walk('examples'), ...walk('security'), ...walk('plugins')];
const registry = JSON.parse(read('protocol.json')).registry;

const skill = 'scripts/skills/whale-plugin-author';
const authorGuide = skill + '/references/authoring.md';

test('制作指南只随 Skill 维护，市场保留 Skill 和投稿入口', () => {
  for (const name of ['README.md', 'AGENTS.md', 'docs/submission.md', 'docs/sticker-packs.md']) {
    assert.ok(read(name).includes(skill + '/SKILL.md'), name);
  }
  for (const name of ['README.md', 'AGENTS.md']) {
    assert.ok(read(name).includes('docs/submission.md'), name);
  }
  for (const name of ['authoring', 'adaptation', 'node-plugins']) {
    // 已发布插件和归档说明仍指向旧地址。兼容页只允许一条直达 Skill 的链接。
    const oldPath = 'docs/' + name + '.md';
    if (fs.existsSync(path.join(root, oldPath))) {
      assert.equal(read(oldPath).trim(), '[whale-plugin-author](../' + skill + '/references/' + name + '.md)');
    }
    assert.ok(read(skill + '/SKILL.md').includes('references/' + name + '.md'), name);
    assert.match(read(skill + '/references/' + name + '.md'), /whale-plugin\/1/);
  }
  assert.match(read(authorGuide), /scripts\/author\.js init/);
  assert.doesNotMatch(read(authorGuide), /Copy-Item|scripts\/submit\.js|examples\/whale-plugin-v5/);
  for (const name of ['README.md', 'AGENTS.md', '.github/pull_request_template.md', ...walk('docs'), ...walk('examples')]) {
    assert.doesNotMatch(read(name), /scripts\/author\.js\s+(?:init|pack|sticker-pack)|exports\.providers\s*=|assets\/templates\/|^#{1,4} (?:插件创作|从图片到资源包|从可安装示例开始)/m, name);
  }
});

test('市场文档有长期入口，旧链接仅供历史说明使用', () => {
  for (const name of walk('docs')) {
    if (['docs/authoring.md', 'docs/adaptation.md', 'docs/node-plugins.md'].includes(name)) {
      assert.ok(docs.some(file => file.startsWith('plugins/') && read(file).includes(name)), name);
      continue;
    }
    assert.ok(read('README.md').includes(name) || read('AGENTS.md').includes(name),
      `${name} 没有长期入口；一次性发布说明不要放进 docs/`);
  }
});

test('全部现行及归档入口不再教授历史 API 投稿', () => {
  for (const name of docs.filter(name => name !== 'README.md')) {
    const text = read(name);
    assert.doesNotMatch(text, /\bApi\s+[1-4]\b/i, name);
    assert.doesNotMatch(text, /docs\/api4\.md|legacy-catalog\.md|PENDING_REAL_IMAGE/, name);
  }
});

test('本地 Markdown 链接均指向存在的文件或目录', () => {
  for (const name of docs) {
    const markdown = read(name).replace(/```[\s\S]*?```/g, '');
    for (const match of markdown.matchAll(/!?\[[^\]]*\]\(([^\s)]+)\)/g)) {
      const target = match[1].split('#')[0];
      if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      assert.ok(fs.existsSync(path.resolve(root, path.dirname(name), decodeURIComponent(target))), `${name}: ${target}`);
    }
  }
});

test('作者指南的 JSON 清单来自当前注册表约束', () => {
  const blocks = [...read(authorGuide).matchAll(/```json\n([\s\S]*?)```/g)];
  const manifests = blocks.flatMap(block => { try { return [JSON.parse(block[1])]; } catch { return []; } })
    .filter(value => value && value.format === 'whale-plugin/1');
  assert.ok(manifests.length >= 1);
  const manifest = manifests[0];
  for (const required of registry.manifest.required) assert.ok(Object.hasOwn(manifest, required), required);
  for (const key of Object.keys(manifest)) assert.ok(registry.manifest.allowed.includes(key), key);
  const level = registry.levels[manifest.level];
  assert.equal(manifest.runtime, level.runtime);
  assert.equal(manifest.entry, level.entry);
  for (const [name, descriptor] of Object.entries(manifest.provides)) {
    assert.ok(level.providers.includes(name));
    assert.ok(registry.providers[name].modes.includes(descriptor.mode));
    assert.ok(registry.providers[name].scopes.includes(descriptor.scope));
  }
  for (const name of manifest.calls) assert.ok(level.calls.includes(name));
});

test('Skill 的独立主题模板符合当前注册表约束', () => {
  const templateManifest = JSON.parse(read('scripts/skills/whale-plugin-author/assets/templates/theme/plugin.json'));
  const theme = JSON.parse(read('scripts/skills/whale-plugin-author/assets/templates/theme/theme.json'));
  assert.equal(templateManifest.minAppVersion, registry.themes.minAppVersion);
  assert.ok(Object.hasOwn(templateManifest, 'kind') && !Object.hasOwn(templateManifest, 'level'));
  assert.deepEqual(Object.keys(theme.ui.chrome).sort(), ['controls', 'navigation', 'topBar', 'typography']);
  assert.deepEqual(Object.keys(theme.ui.chrome.navigation).sort(),
    ['groupLabels', 'icons', 'itemStyle', 'labels', 'layout', 'showLabels', 'width']);
  assert.deepEqual(Object.keys(theme.ui.chrome.typography).sort(),
    ['body', 'brand', 'caption', 'code', 'control', 'dialog', 'icon', 'input', 'label',
      'menu', 'navigation', 'navigationGroup', 'table', 'title', 'tooltip', 'value']);
  assert.deepEqual(Object.keys(theme.ui.chrome.controls).sort(),
    ['button', 'checkbox', 'chip', 'dropdown', 'input', 'progress', 'slider', 'switch']);
  assert.deepEqual(Object.keys(theme.ui.chrome.navigation.labels).sort(),
    ['bridge', 'diagnostics', 'moments', 'persona', 'plugins', 'reminders',
      'settings', 'status', 'stickers', 'voice']);
  assert.deepEqual(Object.keys(theme.ui.chrome.navigation.icons).sort(),
    Object.keys(theme.ui.chrome.navigation.labels).sort());
  assert.equal(new Set(theme.ui.chrome.topBar.actions).size,
    theme.ui.chrome.topBar.actions.length);
});

test('validate workflow checks protocol against its host source commit', () => {
  const workflow = read('.github/workflows/validate.yml');
  assert.match(workflow, /校验 protocol\.json 与宿主来源提交一致/);
  assert.match(workflow, /HOST_REPO = 'https:\/\/github\.com\/Banan1cee\/whale_girl'/);
  assert.match(workflow, /HOST_RAW = 'https:\/\/raw\.githubusercontent\.com\/Banan1cee\/whale_girl'/);
  assert.match(workflow, /HOST_PATH = 'src\/services\/pluginProtocolRegistry\.json'/);
  assert.match(workflow, /host_registry != registry/);
});

test('表情包文档与工作流保留可信 base 并清除已退役目录', () => {
  const guide = read('docs/sticker-packs.md');
  for (const token of [
    'whale-sticker-pack/1', 'whale-sticker-catalog/1', 'submit-sticker-pack.js',
    'node scripts/build-index.js --root', 'python validate.py --root',
    '0.0.0', '999999999.0.1', 'source": "pack"', 'index-stickers.json',
  ]) assert.ok(guide.includes(token), token);

  const validate = read('.github/workflows/validate.yml');
  assert.match(validate, /rm -f "\$RUNNER_TEMP\/market\/index\.json"/);
  assert.match(validate, /sticker-packs/);
  assert.match(validate, /index-stickers\.json/);

  const index = read('.github/workflows/index.yml');
  assert.match(index, /git add -- discussion-issues\.json index\*\.json/);
  assert.match(index, /git diff --cached --quiet/);
  assert.match(index, /sticker-packs\/\*\*/);

  const selftest = read('.github/workflows/security-selftest.yml');
  assert.match(selftest, /tests\/sticker-packs\.test\.js/);
});

test('1-4 级接口矩阵没有孤立 provider，主题独立于等级', () => {
  const levels = registry.levels;
  assert.deepEqual(Object.keys(levels).sort(), ['1', '2', '3', '4']);
  const providers = registry.providers;
  const covered = new Set();
  for (const levelName of Object.keys(levels).sort()) {
    const level = levels[levelName];
    assert.ok(Array.isArray(level.providers), levelName + ' providers');
    assert.equal(new Set(level.providers).size, level.providers.length, levelName + ' duplicate provider');
    if (['1', '2', '3'].includes(levelName)) assert.deepEqual(level.calls, []);
    for (const provider of level.providers) {
      assert.ok(Object.hasOwn(providers, provider), `${levelName}: missing provider ${provider}`);
      const rule = providers[provider];
      assert.ok(Array.isArray(rule.modes) && rule.modes.length > 0, provider + ' modes');
      assert.ok(Array.isArray(rule.scopes) && rule.scopes.length > 0, provider + ' scopes');
      assert.ok(rule.inputSchema && rule.outputSchema, provider + ' schemas');
      covered.add(provider);
    }
    for (const call of level.calls) assert.ok(Object.hasOwn(registry.calls, call), `${levelName}: missing call ${call}`);
  }
  assert.deepEqual([...covered].sort(), Object.keys(providers).sort(), 'every provider must be reachable from a level');
  const agentLevels = Object.entries(levels)
    .filter(([, level]) => level.providers.includes(registry.agentTools.capability))
    .map(([name]) => Number(name)).sort();
  assert.deepEqual(agentLevels, registry.agentTools.levels.slice().sort());
  assert.deepEqual(registry.themes.providers, []);
  assert.deepEqual(registry.themes.calls, []);
  assert.deepEqual(registry.themes.dataAccess, []);
});

test('安全说明与当前 pin 状态一致，不将合成隔离写成真实业务验收', () => {
  const pin = JSON.parse(read('security/plugin-runtime.json'));
  assert.ok(['verified', 'pending'].includes(pin.harness.state));
  const record = pin.verification && pin.verification.bootstrap_record;
  if (pin.harness.state === 'verified') assert.match(record || '', /^security\/verification\/.+\.json$/);
  for (const name of ['security/README.md', 'security/GATE.md']) {
    const text = read(name);
    assert.match(text, new RegExp('`' + pin.harness.state + '`'));
    if (record) assert.ok(text.includes(record.replace(/^security\//, '')), name + ' must cite ' + record);
    assert.match(text, /不.*(?:保证|证明).*无害|不.*安全/);
    if (pin.harness.state === 'pending') assert.match(text, /不能.*(?:复用|套用)|旧提交/);
  }
});
