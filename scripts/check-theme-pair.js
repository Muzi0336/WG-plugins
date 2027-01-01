'use strict';

// 两个 PR 同时审阅时，主线与配套分支各自必须是完整快照。
// 不能将任一版本的主题工具和另一版本的发送权限混用。
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const {isDeepStrictEqual: same} = require('node:util');
const {check, checkout} = require('./check-host-contract');
const {themeSnapshot} = require('./sync-theme-sdk');
const {services} = require('./sync-plugin-protocol');

function checkCatalogHints(previous, candidate) {
  // 两份 SDK 仍分开逐文件验过。跨版本只允许这项设置的提示文案不同。
  function contract(text) {
    const value = JSON.parse(text);
    const rows = value.fields.filter(row => row.path === 'agentTools.plugins');
    assert.equal(rows.length, 1, 'host contract drift: agentTools.plugins');
    assert.equal(typeof rows[0].hint, 'string', 'host contract drift: agentTools.plugins hint');
    delete rows[0].hint;
    return value;
  }
  assert.deepEqual(contract(previous),contract(candidate),'host contract drift: theme catalog');
}

// 41e91667 的三份主题原文件。配套 SDK 仍由 check 逐文件核对。
const reviewed = {
  'scripts/theme-dev.js':'b0f92633a311024bddea83664500fe33e3baa757638df9639115eef0e693cd3f',
  'references/theme-self-draw.md':'03670c1e43a3eb3ca134470e0d598859d72a8caca32c697926ab1e806640f157',
  'assets/theme-dev/catalog.json':'df4e0fd0802657d1105160c46cab66efe9c657a677d61e329492fce775532624',
};

// 仅这次合并同时调整了发图、翻唱、WAV 和已弃用调用。固定两端完整注册表，
// 防止把新增权限或其他字段变化误当成同一批改动。
const registryFile = 'src/services/pluginProtocolRegistry.json';
const reviewedRegistry = {
  main: '4ecebbc188bb2a3b151f9b8e39f8f16369bd210a64228fe4c8cd7fddd6e823a4',
  paired: 'a34ad9a3905b0b6e24de1eeafcd760a0802a784365f6b209ae60e4c12e284ea1',
};
const digest = content => createHash('sha256').update(content).digest('hex');

function checkPair(root, main, paired) {
  const candidate = check(root, paired);
  const current = themeSnapshot(main.read, main.list).files;
  const next = themeSnapshot(paired.read, paired.list).files;
  if (same(current, next)) return {main:check(root,main), candidate};
  const pkg = JSON.parse(main.read('package.json'));
  assert.equal(pkg.version,candidate.hostVersion,'host contract drift: version');
  assert.equal(pkg.updateEpoch ?? 1,candidate.hostEpoch,'host contract drift: epoch');
  for (const [side, host] of [['main',main], ['paired',paired]]) {
    assert.equal(digest(host.read(registryFile)), reviewedRegistry[side],
      'host contract drift: ' + side + ' ' + registryFile);
  }
  for (const name of services) {
    const file = 'src/services/' + name;
    assert.ok(same(main.read(file),paired.read(file)), 'host contract drift: ' + file);
  }
  const files = new Set([...current.keys(),...next.keys()]);
  const changed = [...files].filter(file => !same(current.get(file),next.get(file))).sort();
  assert.deepEqual(changed,Object.keys(reviewed).sort(),'host contract drift: unexpected SDK changes');
  for (const file of changed) {
    assert.ok(current.has(file) && next.has(file),'host contract drift: missing ' + file);
    assert.equal(digest(current.get(file)),reviewed[file],
      'host contract drift: ' + file);
  }
  const catalog = 'assets/theme-dev/catalog.json';
  checkCatalogHints(current.get(catalog),next.get(catalog));
  return {changed, candidate};
}

if (require.main === module) {
  const {WHALE_MAIN_HOST, WHALE_CONTRACT_HOST} = process.env;
  console.log(JSON.stringify(checkPair(require('node:path').resolve(__dirname,'..'),
    checkout(WHALE_MAIN_HOST),checkout(WHALE_CONTRACT_HOST))));
}
module.exports = {checkPair, checkCatalogHints};
