import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.cwd();

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === '.git' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out;
}

test('every project source file imports cleanly', async () => {
  const files = walk(join(root, 'src')).concat(walk(join(root, 'scripts')));
  assert.ok(files.length > 30, `expected many files, got ${files.length}`);
  for (const file of files) {
    await import(file);
  }
});
