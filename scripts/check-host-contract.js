#!/usr/bin/env node
'use strict';

// Read a separate checkout as data. Do not load host modules or run its build.
const fs = require('node:fs');
const path = require('node:path');
const { isDeepStrictEqual: same } = require('node:util');
const { createHash } = require('node:crypto');
const { services, adaptService } = require('./sync-plugin-protocol');
const {canonical} = require('./skill-files');
const { themeSnapshot } = require('./sync-theme-sdk');

const sha = content => createHash('sha256').update(content).digest('hex');
const text = file => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const keys = (a, b) => [...new Set([...Object.keys(a), ...Object.keys(b)])];
function registryDiff(old, current) {
  const changes = [];
  for (const section of keys(old, current)) {
    if (same(old[section], current[section])) continue;
    if (['levels', 'providers', 'calls', 'schemas'].includes(section) && old[section] && current[section]) {
      for (const name of keys(old[section], current[section])) {
        if (!same(old[section][name], current[section][name])) changes.push(section + '.' + name);
      }
    } else changes.push(section);
  }
  return changes;
}

function check(root, host) {
  const market = file => text(path.join(root, file));
  const skill = file => market('scripts/skills/whale-plugin-author/' + file);
  const source = JSON.parse(skill('source.json'));
  const copy = JSON.parse(market('protocol.json'));
  const registry = JSON.parse(host.read('src/services/pluginProtocolRegistry.json'));
  const pkg = JSON.parse(host.read('package.json'));
  const issues = registryDiff(copy.registry, registry);
  if (!same(source.host, copy._source) ||
      copy._source.sha256 !== sha(JSON.stringify(copy.registry, null, 2) + '\n')) {
    issues.push('protocol.json source');
  }
  if (source.hostVersion !== pkg.version || source.hostEpoch !== (pkg.updateEpoch ?? 1)) {
    issues.push('host target ' + pkg.version + ' epoch ' + (pkg.updateEpoch ?? 1));
  }
  for (const file of services) {
    const name = 'src/services/' + file;
    const original = host.read(name);
    const item = source.upstream.find(row => row.source === name);
    if (!item || item.sha256 !== sha(original) || item.commit !== source.host.commit ||
        skill('scripts/lib/' + file) !== adaptService(file, original)) issues.push(name);
  }
  const {files, sdk, features, fields} = themeSnapshot(host.read, host.list);
  if (source.themeSdk.sdk !== sdk || source.themeSdk.hostVersion !== pkg.version) issues.push('theme SDK target');
  for (const [file, content] of files) {
    const bundled = canonical(file,fs.readFileSync(path.join(root,'scripts/skills/whale-plugin-author',file)));
    if (!same(bundled,content)) issues.push(file);
  }
  for (const file of keys(source.contentHashes,source.binaryHashes || {})) {
    if (file.startsWith('assets/theme-dev/') && !files.has(file)) issues.push('removed ' + file);
  }
  if (issues.length) throw new Error('Host contract drift\n  ' + issues.join('\n  ') +
    '\nReview the host changes before refreshing the pinned protocol and theme SDK.');
  return {hostVersion: pkg.version, hostEpoch: source.hostEpoch, schemas: Object.keys(registry.schemas).length,
    providers: Object.keys(registry.providers).length, sdk, features: features.length, fields: fields.length};
}

function checkout(directory) {
  const root = fs.realpathSync(directory);
  const filePath = name => {
    const full = path.join(root, name);
    if (fs.lstatSync(full).isSymbolicLink() || !fs.realpathSync(full).startsWith(root + path.sep)) {
      throw new Error('Unexpected host path: ' + name);
    }
    return full;
  };
  const list = dir => fs.readdirSync(filePath(dir), {withFileTypes: true}).flatMap(entry => {
    const file = dir + '/' + entry.name;
    if (entry.isSymbolicLink()) throw new Error('Unexpected host link: ' + file);
    return entry.isDirectory() ? list(file) : [file];
  });
  return {read: name => canonical(name,fs.readFileSync(filePath(name))), list};
}

if (require.main === module) {
  try {
    const dir = process.argv[2] || process.env.WHALE_CONTRACT_HOST;
    if (!dir || process.argv.length > 3) throw new Error('node scripts/check-host-contract.js <host-checkout>');
    console.log(JSON.stringify(check(path.resolve(__dirname, '..'), checkout(dir))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
module.exports = {check, checkout, registryDiff};
