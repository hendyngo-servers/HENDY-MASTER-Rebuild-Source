'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const files = [
  'relay/server.js', 'src/main/main.js', 'src/preload.js',
  'src/renderer/index.html', 'src/renderer/renderer.js'
];
const forbidden = [/\/api\/ai\//i, /hub:command/i, /hubCommand/i, /HENDY AI Manager/i, /Bot & AI Hub/i];
const violations = [];
for (const relative of files) {
  const content = fs.readFileSync(path.join(root, relative), 'utf8');
  for (const pattern of forbidden) {
    if (pattern.test(content)) violations.push(`${relative}: ${pattern}`);
  }
}
if (violations.length) {
  process.stderr.write(`Removed AI surface reintroduced:\n${violations.join('\n')}\n`);
  process.exit(1);
}
process.stdout.write('AI Manager UI/API/IPC scope check passed.\n');
