import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const source = path => readFile(new URL('../../' + path, import.meta.url), 'utf8');

test('Leaderboard_Scores_AlignOnTwoDecimals', async () => {
  // 30,864.2 above 61,728.39 does not line up in a right-aligned column.
  assert.match(await source('src/viewer/game-panels.js'), /minimumFractionDigits: 2/);
});

test('ToastAction_IsA44PxTarget', async () => {
  const css = await source('src/styles.css');
  assert.match(css.match(/\.toast-action \{[^}]*\}/)[0], /min-height: 44px/);
});

test('CardTitle_WithALongAgentName_EndsInAnEllipsis_NotACutLetter', async () => {
  // The name sits in an inline-flex span inside the h2: the h2's own ellipsis never reaches it.
  const css = await source('src/styles.css');
  assert.match(css.match(/\.sheet-title \.game-presence-name > span:last-child \{[^}]*\}/)[0], /text-overflow: ellipsis/);
});
