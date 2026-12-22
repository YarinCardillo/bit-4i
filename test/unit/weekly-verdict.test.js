import { test } from 'node:test';
import assert from 'node:assert/strict';
import { weeklyVerdict, keepsClosedWeek } from '../../src/viewer/weekly-verdict.js';

function memory() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
const lastWeek = { week: '2026-12-07', winners: [{ label: 'Blue' }], rows: [{ label: 'Blue', rank: 1 }, { label: 'Red', rank: 2 }], mine: { label: 'Red', rank: 2 } };

test('WeeklyVerdict_ClosedWeek_TellsOnceThenStaysQuiet', () => {
  const storage = memory();
  assert.deepEqual(weeklyVerdict(storage, lastWeek), { winners: lastWeek.winners, mine: lastWeek.mine, total: 2 });
  assert.equal(weeklyVerdict(storage, lastWeek), null);
  assert.notEqual(weeklyVerdict(storage, { ...lastWeek, week: '2026-12-14' }), null, 'the next week tells again');
});

test('WeeklyVerdict_NoClosedWeek_TellsNothingAndKeepsNothing', () => {
  const storage = memory();
  assert.equal(weeklyVerdict(storage, undefined), null);
  assert.equal(storage.getItem('bit-4i.verdict'), null);
});

test('WeeklyVerdict_BlockedStorage_TellsNothing', () => {
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  assert.equal(weeklyVerdict(blocked, lastWeek), null);
});

test('BoardKeepsClosedWeek_NoTeamsThisWeek_StillShowsTheOwnPlace', () => {
  const none = { champions: [] };
  assert.equal(keepsClosedWeek(none, lastWeek), true, 'older closed week, no champions for the current week');
  assert.equal(keepsClosedWeek({ champions: [{ label: 'Blue' }] }, undefined), true);
  assert.equal(keepsClosedWeek(none, { ...lastWeek, mine: null }), false);
  assert.equal(keepsClosedWeek(none, undefined), false);
});
