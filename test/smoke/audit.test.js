import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join } from 'node:path';

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (entry.endsWith('.js')) out.push(full);
  }
  return out;
}

const srcRoot = join(process.cwd(), 'src');
const files = walk(srcRoot);
const readAll = () => files.map((f) => readFileSync(f, 'utf8')).join('\n');

test('audit: dropped subsystems are not reintroduced in src', () => {
  const all = readAll();
  assert.doesNotMatch(all, /sent_messages/);
  assert.doesNotMatch(all, /permissionManager|client\.db\s*=/); // MongoClient.db() itself is fine
  assert.doesNotMatch(all, /createServer|listen\(/);
  assert.doesNotMatch(all, /globals\(\)/);
  assert.doesNotMatch(all, /autoload|readdirSync/);
});

test('audit: no theme-based user copy remains', () => {
  const all = readAll();
  assert.doesNotMatch(all, /Remove Soul|Rename Fellowship|FELLOWSHIP ROSTER|Guild Master|Second Commander/);
});

test('audit: feature layout has no utils/services/managers directories', () => {
  for (const name of ['utils', 'services', 'managers']) {
    assert.equal(existsSync(join(srcRoot, 'features', 'teams', name)), false);
    assert.equal(existsSync(join(srcRoot, 'features', 'roster', name)), false);
    assert.equal(existsSync(join(srcRoot, 'features', 'embed-builder', name)), false);
  }
});

test('audit: moderator guards cover kept slash commands', async () => {
  const { moderatorOnlyCommandNames } = await import('../../src/app/commands.js');
  const guarded = moderatorOnlyCommandNames();
  for (const name of ['setup', 'sync', 'wipe', 'marathon_status']) {
    assert.equal(guarded.has(name), true, `${name} should be moderator-only`);
  }
});
