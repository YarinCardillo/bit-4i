import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleAwarded } from '../../src/viewer/title-award.js';

function memory() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('TitleAwarded_NewTitleOfAKnownAgent_IsTrueOnce', () => {
  const storage = memory();
  assert.equal(titleAwarded(storage, 'a', 'garage'), false, 'the first look only remembers the title');
  assert.equal(titleAwarded(storage, 'a', 'garage'), false);
  assert.equal(titleAwarded(storage, 'a', 'preSeed'), true);
  assert.equal(titleAwarded(storage, 'a', 'preSeed'), false, 'awarded once');
});

test('TitleAwarded_TwoAgents_AreRememberedSeparately', () => {
  const storage = memory();
  titleAwarded(storage, 'a', 'garage');
  assert.equal(titleAwarded(storage, 'b', 'seed'), false, 'another agent seen for the first time');
  assert.equal(titleAwarded(storage, 'a', 'seed'), true);
});

test('TitleAwarded_BlockedStorage_IsFalse', () => {
  const blocked = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(titleAwarded(blocked, 'a', 'seed'), false);
});
