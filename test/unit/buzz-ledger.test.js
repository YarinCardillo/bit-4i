import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balance, earn } from '../../server/buzz-ledger.js';

const day = '2026-03-03';
const at = Date.parse(day);
const hour = 3600_000;

function visit(draft, visitor, target) {
  return earn(draft, day, at + 180_000, { kind: 'visit', pair: [visitor, target] });
}

function game(returning = ['a', 'b', 'c', 'd', 'e', 'f']) {
  const ledger = returning.map(agentId => ({
    key: agentId, agentId, day: '2026-03-02', at: at - hour, reason: 'checkIn', delta: 5
  }));
  return { turns: [], ledger };
}

function hours(draft, count) {
  for (let ordinal = 1; ordinal <= count; ordinal++) {
    earn(draft, day, at + ordinal * hour, { kind: 'hour', agentId: 'a', ordinal });
  }
}

function activeDay(draft) {
  for (let i = 0; i < 3; i++) earn(draft, day, at + i, { kind: 'checkIn', agentId: 'a' });
  visit(draft, 'a', 'b');
  hours(draft, 9);
}

test('TwoPaidHoursAcrossSessions', () => {
  const draft = game();
  hours(draft, 4);
  const resumed = structuredClone(draft);
  hours(resumed, 10);
  assert.equal(balance(resumed, 'a'), 5 + 2);
  assert.deepEqual(earn(resumed, day, at, { kind: 'hour', agentId: 'a', ordinal: 0 }), []);
  assert.equal(earn(resumed, '2026-03-04', at + 25 * hour, { kind: 'hour', agentId: 'a', ordinal: 1 })[0].delta, 1);
});

test('PairOrderCannotDoublePay', () => {
  const draft = game();
  const credits = visit(draft, 'a', 'b');
  assert.deepEqual(credits.map(e => e.delta), [3, 3]);
  assert.notEqual(credits[0].key, credits[1].key);
  assert.deepEqual(visit(draft, 'b', 'a'), []);
  assert.equal(visit(draft, 'a', 'c').length, 2);
  assert.equal(balance(draft, 'a'), 11);
  assert.equal(balance(draft, 'b'), 8);
});

test('OneVisitAndTwoHoursEarn17', () => {
  const draft = game();
  activeDay(draft);
  assert.equal(balance(draft, 'a'), 5 + 17);
  assert.equal(balance(draft, 'b'), 5 + 3);
});

test('DailyCapIs20', () => {
  const draft = game();
  activeDay(draft);
  for (const id of ['c', 'd', 'e', 'f']) visit(draft, id, 'a');
  assert.equal(balance(draft, 'a'), 5 + 20);
  assert.equal(balance(draft, 'f'), 5 + 3);
});

test('AVisitToYourselfDoesNotPay', () => {
  const draft = game();
  assert.deepEqual(visit(draft, 'a', 'a'), []);
  assert.equal(balance(draft, 'a'), 5);
});

test('FirstDayPaysTheSameCheckInHoursAndVisits', () => {
  const draft = game(['b']);
  activeDay(draft);
  assert.equal(balance(draft, 'a'), 17);
  assert.equal(balance(draft, 'b'), 8);
  for (const id of ['c', 'd', 'e']) visit(draft, id, 'a');
  assert.equal(balance(draft, 'a'), 20);
  assert.equal(earn(draft, '2026-03-04', at + 24 * hour, { kind: 'checkIn', agentId: 'a' })[0].delta, 12);
});
