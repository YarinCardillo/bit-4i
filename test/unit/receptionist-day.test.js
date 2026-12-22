// The receptionist's working day: when she comes, smokes and goes, and where she is along the way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { office, officeTime } from '../support/office.js';
import { RIDE_SECONDS } from '../../src/shared/elevator.js';
import { SMOKE_SECONDS, dayPart, dayState } from '../../src/shared/receptionist-day.js';

const ROUTE = [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 5, z: 0 }, { x: 5, z: 3 }]; // the seat, then 7 m of walking
const SPEED = 1, WALK_SECONDS = 7, RISE_SECONDS = 1;
const CABIN = { x: 5, z: 4 };
const onBreak = seconds => dayState('break', seconds, { toAshtray: ROUTE }, SPEED);
const leaving = seconds => dayState('departure', seconds, { toLift: [...ROUTE, CABIN] }, SPEED);
const arriving = seconds => dayState('arrival', seconds, { toLift: [...ROUTE, CABIN] }, SPEED);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

const { hours } = office.people.receptionist;
const clockOf = seconds => [seconds / 3600, seconds / 60 % 60, seconds % 60].map(part => String(Math.floor(part)).padStart(2, '0')).join(':');
/** The part of the day so many seconds after one of her minutes. */
const partAfter = (minute, seconds, date = '2026-12-18') => dayPart(officeTime(clockOf(minute * 60 + seconds), date));

test('DayPart_Weekday_FollowsTheWorkingHours', () => {
  const [first, second, last] = hours.breaks;
  assert.equal(partAfter(hours.start, -1).name, 'away');
  assert.deepEqual(partAfter(hours.start, 10), { name: 'arrival', elapsed: 10 });
  assert.deepEqual(partAfter(first, 20), { name: 'break', elapsed: 20 });
  assert.deepEqual(partAfter(second, 60), { name: 'break', elapsed: 60 });
  assert.deepEqual(partAfter(last, 0), { name: 'break', elapsed: 0 });
  assert.equal(partAfter(hours.end, -1).name, 'break');
  assert.deepEqual(partAfter(hours.end, 5), { name: 'departure', elapsed: 5 });
});

test('DayPart_SummerTime_FollowsTheOfficeClock', () => {
  assert.deepEqual(partAfter(hours.breaks[0], 60, '2026-06-22'), { name: 'break', elapsed: 60 });
});

test('DayPart_Weekend_SheIsAway', () => {
  assert.equal(dayPart(officeTime('10:31', '2026-12-19')).name, 'away');
});

test('DayState_BreakStart_RisesFromTheSeat', () => {
  assert.deepEqual(onBreak(0), { x: 0, z: 0, heading: Math.PI / 2, activity: 'rising', seated: 1 });
  const halfway = onBreak(RISE_SECONDS / 2);
  close(halfway.x, 0.5);
  close(halfway.seated, 0.5);
});

test('DayState_OnTheWay_WalksTheRouteFacingForward', () => {
  const state = onBreak(RISE_SECONDS + 5);
  assert.equal(state.activity, 'walking');
  close(state.x, 5);
  close(state.z, 1);
  close(state.heading, 0);
});

test('DayState_AtTheAshtray_SmokesTenMinutesThenWalksBackTheSameWay', () => {
  assert.equal(SMOKE_SECONDS, 600);
  const arrival = RISE_SECONDS + WALK_SECONDS;
  const smoking = onBreak(arrival + 30);
  assert.equal(smoking.activity, 'smoking');
  close(smoking.seconds, 30);
  assert.deepEqual([smoking.x, smoking.z], [5, 3]);
  const back = onBreak(arrival + SMOKE_SECONDS + 1);
  assert.equal(back.activity, 'walking');
  close(back.z, 2);
  close(Math.abs(back.heading), Math.PI);
});

test('DayState_AfterTheBreak_IsAtTheDesk', () => {
  const total = 2 * (RISE_SECONDS + WALK_SECONDS) + SMOKE_SECONDS;
  close(onBreak(total - 0.5).seated, 0.5);
  assert.equal(onBreak(total), null);
});

test('DayState_Departure_WalksToTheLiftDoorsThenIsAway', () => {
  const last = leaving(RISE_SECONDS + WALK_SECONDS - 0.01);
  assert.equal(last.activity, 'walking');
  assert.ok(Math.abs(last.z - 3) < 0.02, 'the doors, not inside the cabin');
  assert.equal(leaving(RISE_SECONDS + WALK_SECONDS).activity, 'away');
});

test('DayState_Arrival_RidesUpWalksFromTheCabinAndSitsDown', () => {
  assert.equal(arriving(0).activity, 'riding');
  const first = arriving(RIDE_SECONDS);
  assert.equal(first.activity, 'walking');
  close(first.z, CABIN.z);
  const total = RIDE_SECONDS + WALK_SECONDS + 1 + RISE_SECONDS;
  close(arriving(total - 0.5).seated, 0.5);
  assert.equal(arriving(total), null);
});

test('DayState_WithoutTheWays_SheIsAtTheDeskOrGone', () => {
  assert.equal(dayState('arrival', 5, {}, SPEED), null);
  assert.equal(dayState('break', 5, {}, SPEED), null);
  assert.equal(dayState('departure', 5, {}, SPEED).activity, 'away');
});
