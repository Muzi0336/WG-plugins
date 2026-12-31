'use strict';

// 两个 PR 同时审阅时，主线与配套分支各自必须是完整快照。不能按文件
// 在两版中任选其一，也不能让未发布的模板带入新的运行接口或权限。
const assert = require('node:assert/strict');
const {isDeepStrictEqual: same} = require('node:util');
const {check, checkout} = require('./check-host-contract');
const {themeSnapshot} = require('./sync-theme-sdk');
const {services} = require('./sync-plugin-protocol');

function checkPair(root, base, main, paired) {
  const candidate = check(root, paired);
  const current = themeSnapshot(main.read, main.list).files;
  const next = themeSnapshot(paired.read, paired.list).files;
  const published = check(same(current, next) ? root : base, main);
  assert.deepEqual(published, candidate, 'host contract drift: version, epoch or SDK');
  for (const name of ['pluginProtocolRegistry.json',...services]) {
    const file = 'src/services/' + name;
    assert.ok(same(main.read(file),paired.read(file)), 'host contract drift: ' + file);
  }
  for (const file of new Set([...current.keys(),...next.keys()])) {
    if (same(current.get(file),next.get(file))) continue;
    if (['scripts/theme-dev.js','references/theme-workspace.md','references/theme-self-draw.md',
      'assets/theme-dev/mock-sdk.js','assets/theme-dev/whale.d.ts'].includes(file)) continue;
    assert.match(file, /^assets\/theme-dev\/templates\//, 'host contract drift: ' + file);
  }
  return {published, candidate};
}

if (require.main === module) {
  const {WHALE_MAIN_HOST, WHALE_MARKET_BASE, WHALE_CONTRACT_HOST} = process.env;
  console.log(JSON.stringify(checkPair(require('node:path').resolve(__dirname,'..'),
    WHALE_MARKET_BASE,checkout(WHALE_MAIN_HOST),checkout(WHALE_CONTRACT_HOST))));
}
module.exports = {checkPair};
