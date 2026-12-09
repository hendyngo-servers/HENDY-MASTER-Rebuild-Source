'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const roots = ['src', 'relay'];
const extensions = new Set(['.js', '.html']);
const forbidden = [
  /\\/api\\/ai\\//i,
  /hub:command/i,
  /hubCommand/i,
  /HENDY AI Manager/i,
  /Bot & AI Hub/i
];

function collectRuntimeFiles(directory) {
  const absolute = path.join(root, directory);
  if (!fs.existsSync(absolute)) return [];
  return fs.readdirSync(absolute, { withFileTypes: true }).flatMap((entry) => {
    const relative = path.join(directory, entry.name);
    if (entry.isDirectory()) return collectRuntimeFiles(relative);
    return extensions.has(path.extname(entry.name)) ? [relative] : [];
  });
}

const files = [...new Set(roots.flatMap(collectRuntimeFiles))].sort();
const violations = [];
for (const relative of files) {
  const content = fs.readFileSync(path.join(root, relative), 'utf8');
  for (const pattern of forbidden) {
    if (pattern.test(content)) violations.push(`${relative}: ${pattern}`);
  }
}

if (violations.length) {
  process.stderr.write(`Removed AI surface reintroduced:\\n${violations.join('\\n')}\\n`);
  process.exit(1);
}
process.stdout.write(`AI Manager UI/API/IPC scope check passed across ${files.length} runtime files.\\n`);
