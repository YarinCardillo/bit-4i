import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balance, earn } from '../../server/buzz-ledger.js';
import { payStreak, streakOf } from '../../server/streak.js';

const date = n => new Date(Date.UTC(2026, 2, n)).toISOString().slice(0, 10);

/** Check in on each of these March days; returns the streak Buzz paid on each. */
function play(days, draft = { turns: [], scripts: [], ledger: [] }) {
  return days.map(n => {
    const at = Date.parse(date(n));
    earn(draft, date(n), at, { kind: 'checkIn', agentId: 'a' });
    const before = balance(draft, 'a');
    payStreak(draft, 'a', date(n), at);
    payStreak(draft, 'a', date(n), at); // a replay pays nothing more
    return balance(draft, 'a') - before;
  });
}

test('Streak_SecondFourthAndSeventhDay_PayThenRepeat', () => {
  assert.deepEqual(play([1, 2, 3, 4, 5, 6, 7, 8, 9]), [0, 2, 0, 3, 0, 0, 5, 0, 2]);
});

test('Streak_OneMissedDayInACycle_IsForgivenAndNotCounted', () => {
  assert.deepEqual(play([1, 3, 4, 5]), [0, 2, 0, 3]);
});

test('Streak_SecondMissedDayInACycle_StartsAgain', () => {
  assert.deepEqual(play([1, 3, 5, 6]), [0, 2, 0, 2]);
});

test('StreakOf_ShowsTheDaysAndTheNextReward', () => {
  const draft = { turns: [], scripts: [], ledger: [] };
  play([1, 2, 3], draft);
  assert.deepEqual(streakOf(draft, 'a', date(3)), { days: 3, length: 7, nextAt: 4, nextBuzz: 3 });
  assert.equal(streakOf(draft, 'a', date(5)).days, 3, 'one day can still be missed');
  assert.deepEqual(streakOf(draft, 'a', date(6)), { days: 0, length: 7, nextAt: 2, nextBuzz: 2 });
});
