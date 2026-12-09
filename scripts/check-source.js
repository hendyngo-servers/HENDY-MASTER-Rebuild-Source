'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const files = [
  'src/main/main.js', 'src/main/persistence.js', 'src/main/remote-bridge.js',
  'src/main/validation.js', 'src/preload.js', 'src/renderer/renderer.js',
  'relay/server.js', 'scripts/check-scope.js', 'scripts/verify-render-relay.js'
];
let failed = false;
for (const relative of files) {
  const full = path.join(root, relative);
  if (!fs.existsSync(full)) { process.stderr.write(`Missing source: ${relative}\n`); failed = true; continue; }
  const { spawnSync } = require('node:child_process');
  const result = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(`${relative}:\n${result.stderr || result.stdout}`);
    failed = true;
  }
}
if (failed) process.exit(1);
process.stdout.write(`Syntax check passed for ${files.length} JavaScript files.\n`);
