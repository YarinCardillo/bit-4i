import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_ROOM_LEVELS, roomOccupancy } from '../../src/shared/room-occupancy.js';
import { officeTime } from '../support/office.js';

// Rooms by x: 1 and 2 are offices with desks, 3 is a corridor, 0 is outdoors.
const roomAt = (x) => (x < 0 ? 0 : x < 5 ? 1 : x < 10 ? 2 : 3);
const deskRooms = new Set([1, 2]);
const worker = (x, start = 540, end = 1020) => ({ x, y: 0, z: 0, hoursOf: () => ({ start, end, breaks: [630, 870] }) });
const MONDAY = '2026-12-21', SUNDAY = '2026-12-20';
const at = (clock, date = MONDAY) => officeTime(clock, date);
const run = (input) => roomOccupancy({ people: [], walkers: [], time: at('12:00'), roomAt, deskRooms, ...input });

test('RoomOccupancy_NobodyIn_AllDark', () => {
  const { levels } = run({ people: [worker(2), worker(7)], time: at('23:00') });
  assert.equal(levels.length, MAX_ROOM_LEVELS);
  assert.equal(levels[0], 1);
  assert.ok(levels.slice(1).every(level => level === 0));
});

test('RoomOccupancy_OwnerIn_LightsOnlyTheirRoomAndTheSharedOnes', () => {
  const { levels, staffed } = run({ people: [worker(2), { ...worker(7), hoursOf: () => ({ start: 1100, end: 1200 }) }] });
  assert.deepEqual([levels[1], levels[2], levels[3]], [1, 0, 1]);
  assert.deepEqual([staffed[1], staffed[2], staffed[3]], [1, 0, 0]);
});

test('RoomOccupancy_OwnerAtCoffee_StaysLit', () => {
  const { levels } = run({ people: [worker(2)], time: at('10:30') }); // a break
  assert.equal(levels[1], 1);
});

test('RoomOccupancy_OwnerOutAtLunch_DarkUntilNinetySecondsAfterTheyAreBack', () => {
  const lunch = { out: 750, back: 790 }, people = [{ ...worker(2), hoursOf: () => ({ start: 540, end: 1020, lunch }) }]; // 12:30 to 13:10
  const lit = clock => run({ people, time: at(clock) }).levels;
  assert.equal(lit('12:30:29')[1], 1);
  assert.equal(lit('12:30:30')[1], 0);
  assert.equal(lit('12:32:29')[3], 1, 'the way to the elevator');
  assert.deepEqual([lit('12:50:00')[1], lit('12:50:00')[3]], [0, 0], 'nobody is in');
  assert.deepEqual([lit('13:10:10')[1], lit('13:10:10')[3]], [0, 1]);
  assert.equal(lit('13:11:30')[1], 1);
});

test('RoomOccupancy_LunchOnTheRoof_StaysLit', () => {
  const people = [{ ...worker(2), hoursOf: () => ({ start: 540, end: 1020, roofLunch: 750, breaks: [750] }) }];
  assert.equal(run({ people, time: at('12:50') }).levels[1], 1);
});

test('RoomOccupancy_LastOneOut_DarkThirtySecondsLater', () => {
  const people = [worker(2)]; // leaves at 17:00
  assert.equal(run({ people, time: at('17:00:29') }).levels[1], 1);
  assert.equal(run({ people, time: at('17:00:30') }).levels[1], 0);
});

test('RoomOccupancy_LastOneOut_TheWayToTheLiftStaysLit', () => {
  const people = [worker(2)];
  assert.equal(run({ people, time: at('17:02:29') }).levels[3], 1);
  assert.equal(run({ people, time: at('17:02:30') }).levels[3], 0);
});

test('RoomOccupancy_FirstOneIn_LightsTheHallThenTheirRoomOnceThere', () => {
  const people = [worker(2)]; // in at 9:00
  const { levels } = run({ people, time: at('09:00:10') });
  assert.deepEqual([levels[1], levels[3]], [0, 1]);
  assert.equal(run({ people, time: at('09:00:40'), walkers: [{ x: 2, y: 0, z: 0 }] }).levels[1], 1, 'walked in');
  assert.equal(run({ people, time: at('09:01:30') }).levels[1], 1, 'at the desk');
});

test('RoomOccupancy_DayOff_Dark', () => {
  assert.equal(run({ people: [{ ...worker(2), hoursOf: () => null }], time: at('12:00', SUNDAY) }).levels[1], 0);
});

test('RoomOccupancy_AgentWalksIn_LightsTheRoom', () => {
  const night = at('23:00');
  assert.equal(run({ time: night, walkers: [{ x: 7, y: 0, z: 0 }] }).levels[2], 1);
  assert.equal(run({ time: night, walkers: [{ x: 7, y: 0, z: 0 }] }).levels[1], 0);
  assert.equal(run({ time: night, walkers: [] }).levels[2], 0);
});

test('RoomOccupancy_AgentLightsSharedRoomsToo', () => {
  assert.equal(run({ time: at('23:00'), walkers: [{ x: 12, y: 0, z: 0 }] }).levels[3], 1);
});

test('RoomOccupancy_DeskRoomWithoutOwnerStaysDarkForOthersAround', () => {
  const { levels } = run({ people: [worker(2)] }); // room 2 has desks but nobody owns one
  assert.equal(levels[2], 0);
});
