import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function assets(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return assets(path);
    return /\.(js|jsx|css|d\.ts)$/.test(path) ? [] : [path];
  });
}

test('every shipped data or art file has its own linked credits entry', () => {
  const credits = readFileSync('CREDITS.md', 'utf8');
  for (const asset of [...assets('src'), ...assets('public')]) {
    assert.ok(credits.includes('](' + asset + ')'), asset);
  }
  for (const input of ['@fontsource/geist', 'Lucide', 'three.js', 'MET Norway', 'patterns.js', 'materials.js', 'kind-builders.js']) {
    assert.ok(credits.includes(input), input);
  }
});
