'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const skill = path.resolve(__dirname, '../scripts/skills/whale-plugin-author');
const author = path.join(skill, 'scripts/author.js');
const { main } = require(author);
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const write = (file, data) => fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n');

function workspace(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-author-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function cli(args, { file = author, fail = false, cwd } = {}) {
  const result = spawnSync(process.execPath, [file, ...args], { encoding: 'utf8', cwd, timeout: 30000 });
  assert.ifError(result.error);
  assert.equal(result.status, fail ? 1 : 0, result.stderr + result.stdout);
  return fail ? result.stderr : JSON.parse(result.stdout);
}

test('numeric templates identify one actual source and matching compiler', t => {
  const temp = workspace(t);
  for (const level of ['1', '2', '3']) {
    const js = path.join(temp, 'default-' + level), c = path.join(temp, 'native-' + level);
    const a = main(['init', js, level]);
    assert.equal(a.edit, 'build.js');
    assert.equal(fs.existsSync(path.join(js, 'plugin.c')), false);
    assert.equal(fs.existsSync(path.join(js, 'build-c.js')), false);
    assert.doesNotMatch(fs.readFileSync(path.join(js, 'README.md'), 'utf8'), /build-c\.js/);
    const b = main(['init', c, level, '--source', 'c', '--category', 'utilities']);
    assert.equal(b.edit, 'plugin.c');
    assert.match(b.next, /node build-c\.js/);
    assert.equal(read(path.join(c, 'market.json')).category, 'utilities');
    assert.equal(fs.existsSync(path.join(c, 'build.js')), false);
    assert.equal(fs.existsSync(path.join(c, 'wasm-builder.js')), false);
    assert.equal(fs.existsSync(path.join(c, 'plugin.c')), true);
    assert.doesNotMatch(fs.readFileSync(path.join(c, 'README.md'), 'utf8'), /node build\.js/);
  }
  const dest = path.join(temp, 'bad-source');
  for (const args of [['4', '--source', 'c'], ['2', '--source', 'other'], ['agent-tool', '--source', 'c'],
    ['theme', '--source', 'c'], ['1', '--source', 'c', '--source', 'js']]) {
    assert.throws(() => main(['init', dest, ...args]));
    assert.equal(fs.existsSync(dest), false);
  }
});
