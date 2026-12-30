'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const root=path.resolve(__dirname,'..'),source=require('../source.json');
const normalized=(file)=>Buffer.from(fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n'),'utf8');
for(const [file,digest] of Object.entries(source.contentHashes)){const actual=crypto.createHash('sha256').update(normalized(file)).digest('hex');if(actual!==digest)throw new Error('Integrity drift: '+file);}
for (const [file,digest] of Object.entries(source.binaryHashes || {})) {
  const bytes=fs.readFileSync(path.join(root,file));
  if (crypto.createHash('sha256').update(bytes).digest('hex')!==digest) throw new Error('Binary integrity drift: '+file);
}
const a=require('./lib/protocol.json').registry,b=require('./lib/pluginProtocolRegistry.json'),c=require('../protocol.json').registry;
const assert=require('node:assert/strict');assert.deepEqual(a,b);assert.deepEqual(a,c);console.log('source integrity and registry equality passed');
// 主题开发工具只同步指定启动器提交，独立核对来源与随包目录，避免误更新功能插件协议。
const sdk = source.themeSdk;
assert.match(sdk.commit,/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/);
assert.equal(sdk.repo,'https://github.com/Banan1cee/whale_girl');
const catalogPath = 'assets/theme-dev/catalog.json';
assert.equal(source.contentHashes[catalogPath],sdk.catalogSha256,'theme SDK catalog drift');
const catalog = JSON.parse(normalized(catalogPath));
assert.equal(catalog.sdk,sdk.sdk,'theme SDK version drift');
assert.deepEqual([...catalog.permissions].sort(), [...b.themes.packageSchema.permissions].sort(),'theme SDK permissions drift');
for (const file of ['scripts/theme-dev.js','references/theme-workspace.md',
  'references/theme-self-draw.md','assets/theme-dev/action-labels.json',
  'assets/theme-dev/feature-sdk.txt','assets/theme-dev/mock-sdk.js','assets/theme-dev/whale.d.ts']) {
  assert.ok(source.contentHashes[file],'untracked theme SDK resource: ' + file);
}
const labels=JSON.parse(normalized('assets/theme-dev/action-labels.json'));
for (const entry of catalog.features) {
  assert.deepEqual(Object.keys(labels[entry.id]).sort(),[...entry.actions].sort(),entry.id+' label drift');
  const model=catalog.models[entry.id];
  assert.ok(model && model.requests.every(a=>entry.actions.includes(a)),entry.id+' command drift');
}
for (const template of ['html-selfdraw-theme','html-startup-theme','whalehaus']) {
  const prefix = 'assets/theme-dev/templates/'+template+'/';
  const {files}=require('./theme-dev').validate(path.join(root,prefix));
  for (const name of files.keys()) {
    const full=prefix+name;
    assert.ok(Boolean(source.contentHashes[full])!==Boolean(source.binaryHashes?.[full]),'untracked or ambiguous: '+full);
  }
}
console.log('theme SDK ' + sdk.sdk + ' source and permissions match');
if(process.argv[2]){
 const market=path.resolve(process.argv[2]);
 assert.deepEqual(require(path.join(market,'protocol.json')).registry,b,'market protocol drift; explicitly refresh skill');
 assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(market,'validate.py'),'utf8').replace(/\r\n/g,'\n')).digest('hex'),source.marketUpstream.find(x=>x.file==='validate.py').sha256,'market validator drift; refresh skill');
 const bundledMarketValidator=fs.readFileSync(path.join(root,'scripts/lib/market-validate.py'),'utf8').replace(/\r\n/g,'\n');
 const owningMarketValidator=fs.readFileSync(path.join(market,'validate.py'),'utf8').replace(/\r\n/g,'\n');
 assert.equal(crypto.createHash('sha256').update(bundledMarketValidator).digest('hex'),crypto.createHash('sha256').update(owningMarketValidator).digest('hex'),'bundled market validator drift; explicitly refresh skill');
 assert.deepEqual(require('./lib/market-categories.json'),require(path.join(market,'scripts/market-categories.json')),'market category drift; explicitly refresh skill');
 console.log('owning market protocol/validator match');
}
