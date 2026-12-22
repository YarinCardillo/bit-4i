import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('Styles_UncollectedItems_DoNotDimTheirText', async () => {
  const css = await readFile(new URL('../../src/styles.css', import.meta.url), 'utf8');
  const rule = css.split('\n').filter(line => line.includes('.game-item'));
  assert.ok(rule.length);
  assert.ok(rule.every(line => !/opacity/.test(line)));
  assert.match(css, /\.game-item\.is-notFound[^{]*\{[^}]*color: var\(--ink-2\)/);
});
