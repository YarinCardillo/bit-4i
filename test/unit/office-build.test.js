// The built page is served before anybody signs in: it must hold nothing of the office.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildText, idPartsIn, placesIn, wordsIn } from '../support/office-traces.js';

test('Build_TheOffice_IsNowhereInIt', { timeout: 120_000 }, async t => {
  const text = await buildText(t);
  assert.deepEqual([wordsIn(text), idPartsIn(text), placesIn(text)], [[], [], []]);
});
