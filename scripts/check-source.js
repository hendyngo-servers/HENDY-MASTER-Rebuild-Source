'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.join(__dirname, '..');
const roots = ['src', 'relay', 'scripts', 'tests'];
const extensions = new Set(['.js', '.cjs', '.mjs']);

function collectJavaScript(directory) {
  const absolute = path.join(root, directory);
  if (!fs.existsSync(absolute)) return [];
  const entries = fs.readdirSync(absolute, { withFileTypes: true });
  return entries.flatMap((entry) => {
    const relative = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectJavaScript(relative);
    return extensions.has(path.extname(entry.name)) ? [relative] : [];
  });
}

const files = [...new Set(roots.flatMap(collectJavaScript))].sort();
if (!files.length) {
  process.stderr.write('No JavaScript source or test files were found.\\n');
  process.exit(1);
}

let failed = false;
for (const relative of files) {
  const full = path.join(root, relative);
  const result = spawnSync(process.execPath, ['--check', full], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(`${relative}:\\n${result.stderr || result.stdout}`);
    failed = true;
  }
}

if (failed) process.exit(1);
process.stdout.write(`Syntax check passed for all ${files.length} JavaScript source/test files.\\n`);
