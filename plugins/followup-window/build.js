'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { build } = require('./src/wasm');

const bytes = build();
fs.writeFileSync(path.join(__dirname, 'plugin.wasm'), bytes);
console.log(`plugin.wasm ${bytes.length} bytes`);
