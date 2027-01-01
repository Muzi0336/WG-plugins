'use strict';

const fs = require('node:fs');
const { registry, parseStrict } = require('./pluginProtocol');
const { matchesSchema } = require('./capabilitySchema');
const { hostVersion, hostEpoch } = require('../../source.json');

function catalog() {
  const result = { hostVersion, hostEpoch, providers: {}, calls: {} };
  for (const [id, policy] of Object.entries(registry.levels)) {
    for (const kind of ['providers', 'calls']) {
      for (const name of policy[kind]) {
        if (registry[kind][name].enabled === false) continue;
        (result[kind][name] ??= []).push(Number(id));
      }
    }
  }
  return result;
}

function describe(name) {
  const api = catalog();
  if (name === undefined) return api;
  const kind = ['providers', 'calls'].find(key => Object.hasOwn(api[key], name));
  if (!kind) {
    const retired = Object.hasOwn(registry.calls, name) && registry.calls[name];
    const hint = retired?.deprecated && retired.replacement ? ' (deprecated, use ' + retired.replacement + ')' : '';
    throw new Error('interface_unavailable: ' + name + hint);
  }
  const spec = registry[kind][name];
  // Keep named references intact and include their transitive definitions.
  const schemas = {};
  function visit(value) {
    if (!value || typeof value !== 'object') return;
    if (value.$ref) add(value.$ref.replace(/^#\/schemas\//, ''));
    for (const child of Object.values(value)) visit(child);
  }
  function add(key) {
    if (Object.hasOwn(schemas, key)) return;
    if (!Object.hasOwn(registry.schemas, key)) throw new Error('missing_schema: ' + key);
    schemas[key] = registry.schemas[key];
    visit(schemas[key]);
  }
  add(spec.inputSchema);
  add(spec.outputSchema);
  if (spec.passSchema) add(spec.passSchema);
  return { hostVersion, hostEpoch, kind, name, levels: api[kind][name], spec, schemas };
}

function sample(filename) {
  const stat = fs.statSync(filename);
  if (!stat.isFile() || stat.size > registry.limits.maxInvocationBytes) throw new Error('invalid_sample_size');
  return parseStrict(fs.readFileSync(filename));
}

function checkIO(name, inputPath, outputPath) {
  const { spec } = describe(name);
  if (!matchesSchema(sample(inputPath), spec.inputSchema)) {
    throw new Error('invalid_input: ' + spec.inputSchema);
  }
  const checked = ['input'];
  if (outputPath !== undefined) {
    const output = sample(outputPath);
    const pass = spec.passSchema && output?.action === 'pass';
    const key = pass ? spec.passSchema : spec.outputSchema;
    if (!matchesSchema(output, key)) throw new Error('invalid_output: ' + key);
    checked.push(pass ? 'pass' : 'output');
  }
  return { ok: true, hostVersion, hostEpoch, name, checked, executed: false };
}

module.exports = { describe, checkIO };
