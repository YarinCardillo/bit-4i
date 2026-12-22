import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ritualResults, ritualState, ritualTimeline, shrineAnswer } from '../../src/viewer/game-ritual.js';

const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC' });
const at = Date.parse('2026-12-13T16:00Z');
const win = (rarity, offset) => ({ start: at + offset, end: at + offset + 10_000,
  event: { kind: 'round', day: '2026-12-13', at: at + offset, data: { rarity } } });

test('UnicornFlameBurnsUntilMidnightAfterALowerWin', () => {
  const timeline = { stages: [win('legendary', 0), win('common', 20_000)] };
  const state = ritualState(timeline, at + 2 * 3_600_000, date);
  assert.equal(state.rainbow, true);
  assert.equal(state.flame.data.rarity, 'legendary');
  assert.equal(ritualState(timeline, Date.parse('2026-12-14T00:00Z'), date).flame, null);
});

test('OrdinaryFlameStillFadesAfterAnHour', () => {
  const timeline = { stages: [win('common', 0)] };
  assert.equal(ritualState(timeline, at + 1000, date).flame.data.rarity, 'common');
  assert.equal(ritualState(timeline, at + 3_600_001, date).flame, null);
});

test('ClockScale_ScaledNow_RunsFasterFromTheStartInstant', async () => {
  const { scaledClock } = await import('../../server/game-runtime.js');
  let real = 1_000_000;
  const now = scaledClock(60, () => real);
  assert.equal(now(), 1_000_000);
  real += 1000;
  assert.equal(now(), 1_060_000);
  assert.equal(scaledClock(1, () => real)(), real);
  for (const bad of [0, -2, NaN, 1.5, 100001]) assert.throws(() => scaledClock(bad, () => real), /BIT4I_CLOCK_SCALE/);
});

test('ShrineGlow_AroundTheRitual_LightsTheShrineWhateverTheSky', async () => {
  const { shrineGlow } = await import('../../src/viewer/game-ritual.js');
  const minute = 60_000, next = at;
  assert.equal(shrineGlow(at - 16 * minute, next), 0);
  assert.equal(shrineGlow(at - 15 * minute + 30_000, next), 0.5);
  assert.equal(shrineGlow(at - minute, next), 1);
  // The server has not moved on to tomorrow yet.
  assert.equal(shrineGlow(at + minute, next), 1);
  const timeline = { at, end: at + 3 * minute };
  assert.equal(shrineGlow(at + 14 * minute, at + 86_400_000, timeline), 1);
  assert.equal(shrineGlow(at + 16 * minute, at + 86_400_000, timeline), 0);
  // A long ritual keeps it lit until the last reveal.
  assert.equal(shrineGlow(at + 16 * minute, at + 86_400_000, { at, end: at + 30 * minute }), 1);
});

const ritualEvent = (seq, kind, data, agentId = 'p') => ({ seq, kind, data, at, day: '2026-12-13',
  agents: kind === 'ritual' ? [] : [agentId], place: { point: { x: 1, z: 2 } } });
const queuedEvents = [
  ritualEvent(1, 'ritual', { endsAt: at + 60_000 }),
  ritualEvent(2, 'offering', { offeringId: 'o1', text: 'First pitch' }),
  ritualEvent(3, 'silent', { offeringId: 'o1' }),
  ritualEvent(4, 'offering', { offeringId: 'o2', text: 'Second pitch' }, 'q'),
  ritualEvent(5, 'round', { offeringId: 'o2', rarity: 'rare' }, 'q'),
  ritualEvent(6, 'offering', { offeringId: 'o3', text: 'Third pitch' }),
  ritualEvent(7, 'round', { offeringId: 'o3', rarity: 'common' })
];

test('TheShrineAnswersWithOnePulseAtTheFirstVerdict', () => {
  const timeline = ritualTimeline(queuedEvents);
  const first = timeline.stages[1].start;
  assert.equal(shrineAnswer(timeline, first - 1), 0);
  assert.equal(shrineAnswer(timeline, first), 0);
  assert.ok(shrineAnswer(timeline, first + 200) > 0);
  assert.equal(shrineAnswer(timeline, first + 1000), 0);
  assert.equal(shrineAnswer(timeline, timeline.stages[3].start + 200), 0);
  assert.equal(shrineAnswer(ritualTimeline(queuedEvents.slice(0, 1)), first + 200), 0);
});

test('TheReceiptKeepsEveryOwnOfferingAndItsVerdictInQueueOrder', () => {
  const timeline = ritualTimeline(queuedEvents);
  const rows = ritualResults(timeline, 'p');
  assert.deepEqual(rows.map(({ text, outcome }) => [text, outcome.seq]), [['First pitch', 3], ['Third pitch', 7]]);
  assert.deepEqual(ritualResults(timeline, 'unknown'), []);
  assert.deepEqual(ritualResults(ritualTimeline(queuedEvents.slice(0, 2)), 'p'), []);
});

test('TheRoofAnswersOnlyWhenItHostsTheRitual', () => {
  const elsewhere = queuedEvents.map(event => ({ ...event, place: { ...event.place, objectId: 'indoor-shrine' } }));
  const timeline = ritualTimeline(elsewhere);
  assert.equal(shrineAnswer(timeline, timeline.stages[1].start + 200), 0);
});

test('OwnedVerdictsStillHaveAReceiptWhenTheMapHasNoShrinePoint', () => {
  const events = queuedEvents.map(event => ({ ...event, place: { role: 'shrine' } }));
  assert.deepEqual(ritualResults(ritualTimeline(events), 'p').map(row => row.outcome.seq), [3, 7]);
});
