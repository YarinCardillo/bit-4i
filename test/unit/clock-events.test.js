import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../support/office.js';
import { advance } from '../../server/clock-events.js';
import { clockState, shownTime } from '../../src/viewer/map-clock.js';

const schedule = { name: 'ritual', time: 'sunset', role: 'shrine', durationMinutes: 60, reward: 'resolveOfferings' };
const zone = 'Europe/Paris';
const location = { lat: 48, lon: 2 };
const ticks = (from, through, time = 'sunset') => advance(from, through, { ...schedule, time }, zone, location);

test('SunsetWithoutViewers', (t) => {
  const start = Date.parse('2026-06-21T12:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: start });
  t.mock.timers.tick(9 * 3_600_000);
  const events = ticks(start, Date.now());
  assert.equal(events.length, 1);
  const [{ at }] = events;
  assert.deepEqual(events[0], { at, kind: 'ritual', day: '2026-06-21', week: '2026-06-15' });
  assert.ok(clockState(new Date(at - 1), {}, location).sunElevation > 0);
  assert.ok(clockState(new Date(at), {}, location).sunElevation <= 0);
  assert.deepEqual(ticks(start, at), events);
  assert.deepEqual(ticks(at, Date.now()), []);
});

test('ClockOverrideCannotTriggerRitual', () => {
  const now = new Date('2026-06-22T10:00Z');
  const night = shownTime('night', now);
  assert.ok(clockState(night, {}, location).sunElevation < 0);
  assert.deepEqual(ticks(+now - 60_000, +now), []);
  assert.equal(ticks(+now, +night)[0].kind, 'ritual');
});

test('MissedTicksReplayInOrder', () => {
  const start = Date.parse('2026-03-28T15:00Z');
  const end = Date.parse('2026-03-30T16:00Z');
  const replay = ticks(start, end, 18 * 60);
  assert.deepEqual(replay, [
    { at: Date.parse('2026-03-28T17:00Z'), day: '2026-03-28', week: '2026-03-23', kind: 'ritual' },
    { at: Date.parse('2026-03-28T23:00Z'), day: '2026-03-29', week: '2026-03-23', kind: 'midnight' },
    { at: Date.parse('2026-03-29T16:00Z'), day: '2026-03-29', week: '2026-03-23', kind: 'ritual' },
    { at: Date.parse('2026-03-29T22:00Z'), day: '2026-03-30', week: '2026-03-30', kind: 'midnight' },
    { at: end, day: '2026-03-30', week: '2026-03-30', kind: 'ritual' }
  ]);
  assert.deepEqual(ticks(replay[2].at, end, 18 * 60), replay.slice(3));
});

test('LocalMinuteRunsOnceAcrossClockChanges', () => {
  const spring = ticks(Date.parse('2026-03-29T00:00Z'), Date.parse('2026-03-29T02:00Z'), 150);
  assert.deepEqual(spring.map((tick) => tick.at), [Date.parse('2026-03-29T01:00Z')]);
  const autumn = Date.parse('2026-10-25T00:30Z');
  assert.deepEqual(ticks(autumn - 1, autumn + 3_600_000, 150).map((tick) => tick.at), [autumn]);
  assert.deepEqual(ticks(autumn, autumn + 3_600_000, 150), []);
  const midnight = Date.parse('2026-12-27T23:00Z');
  assert.deepEqual(ticks(midnight - 1, midnight, 0).map((tick) => tick.kind), ['midnight', 'ritual']);
  assert.throws(() => ticks(midnight - 1, midnight, 1440), RangeError);
});

test('FirstOccurrenceOfARepeatedLocalTimeRuns', () => {
  const chatham = { lat: -44, lon: -176.5 };
  const [first] = advance(Date.parse('2026-04-04T10:00Z'), Date.parse('2026-04-05T13:00Z'),
    { ...schedule, time: 195 }, 'Pacific/Chatham', chatham).filter((tick) => tick.kind === 'ritual');
  assert.equal(first.at, Date.parse('2026-04-04T13:30Z'));
});

test('SunsetBetweenHourlySamplesRunsAtTheCrossing', () => {
  const tromso = { lat: 69.65, lon: 18.96 };
  const from = Date.parse('2026-05-21T22:00Z');
  const [ritual] = advance(from, Date.parse('2026-05-22T22:00Z'), schedule, 'Europe/Oslo', tromso)
    .filter((tick) => tick.kind === 'ritual');
  const hourLocal = (at) => Number(new Intl.DateTimeFormat('en', { timeZone: 'Europe/Oslo', hour: 'numeric', hourCycle: 'h23' }).format(at));
  assert.equal(hourLocal(ritual.at), 0);
  assert.ok(clockState(new Date(ritual.at - 1), {}, tromso).sunElevation > 0);
  assert.ok(clockState(new Date(ritual.at), {}, tromso).sunElevation <= 0);
});
