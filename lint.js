import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function collectJsFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectJsFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.js')) {
      results.push(full);
    }
  }
  return results;
}

const files = [
  path.join(__dirname, 'server.js'),
  path.join(__dirname, 'build.js'),
  path.join(__dirname, 'lint.js'),
  ...collectJsFiles(path.join(__dirname, 'public', 'js')),
];

let hasError = false;
for (const file of files) {
  if (!fs.existsSync(file)) continue;
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (err) {
    hasError = true;
    console.error(`Syntax check failed in ${file}:`);
    console.error(err.stderr?.toString() || err.message);
  }
}

if (hasError) {
  process.exit(1);
}
console.log(`Syntax check passed for ${files.length} JavaScript files.`);
