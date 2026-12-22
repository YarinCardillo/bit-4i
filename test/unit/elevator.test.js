import { test } from 'node:test';
import assert from 'node:assert/strict';
import { office } from '../support/office.js';
import { setOffice } from '../../src/shared/office.js';
import { buildWalkGrid, findPath } from '../../src/shared/walk-grid.js';
import {
  PAVILION, SHAFTS, RIDE_SECONDS, LANDING, doorPoint, cabinPoint,
  createShaftAllocator, rideState, arrivalRoute, departureRoute, sillLightAt, canSink
} from '../../src/shared/elevator.js';

// The landing is on a floor 4 m wide from x 41, and the shut doors of the building cross it at z 26.4.
const ELEVATOR = { east: 40.5, z: 27.5, landing: [41.5, 28.3], exitDoors: [42.3, 26.36, 44.3, 26.52] };
setOffice({ ...office, roof: { ...office.roof, elevator: ELEVATOR } });

const mapOf = (...blocks) => ({ zones: [{ blocks }] });
const floor = { id: 'floor', kind: 'custom', label: 'floor', pos: [43, 0, 24.4], rot: 0, isFloor: true,
  parts: [{ mat: 'tileFloor', size: [4, 0.16, 8.8], at: [0, -0.08, 0] }] };
const map = mapOf(floor);
const inside = { x: 43, z: 21.5 };

test('Pavilion_StandsWhereTheOfficeSays', () => {
  assert.ok(Math.abs(PAVILION.cx + PAVILION.width / 2 - ELEVATOR.east) < 1e-9);
  assert.equal(PAVILION.cz, ELEVATOR.z);
});

test('Shafts_AreTwoForPlayersAndOneForBots_InARow', () => {
  assert.deepEqual(SHAFTS.map(({ id, kind }) => [id, kind]), [['P1', 'player'], ['P2', 'player'], ['B1', 'bot']]);
  const xs = SHAFTS.map(({ x }) => x);
  assert.deepEqual(xs, [...xs].sort((a, b) => a - b));
  for (const x of xs) assert.ok(Math.abs(x - PAVILION.cx) < PAVILION.width / 2);
});

test('Allocator_Player_TakesTheFirstFreePlayerShaft', () => {
  const lifts = createShaftAllocator();
  assert.equal(lifts.request('player', 0).shaft.id, 'P1');
  assert.equal(lifts.request('player', 0.5).shaft.id, 'P2');
  // Both taken: nobody waits, the shaft that frees first is used again, at once.
  const third = lifts.request('player', 1);
  assert.equal(third.shaft.id, 'P1');
  assert.equal(third.startAt, 1);
});

test('Allocator_Player_GoesBackToP1WhenItIsFree', () => {
  const lifts = createShaftAllocator();
  lifts.request('player', 0);
  assert.equal(lifts.request('player', 100).shaft.id, 'P1');
});

test('Allocator_Player_NeverUsesTheBotShaft', () => {
  const lifts = createShaftAllocator();
  for (let i = 0; i < 6; i++) assert.notEqual(lifts.request('player', 0).shaft.id, 'B1');
});

test('Allocator_Bot_WaitsItsTurnOnB1AndNeverUsesAPlayerShaft', () => {
  const lifts = createShaftAllocator();
  const first = lifts.request('bot', 10), second = lifts.request('bot', 10.5), third = lifts.request('bot', 10.6);
  assert.equal(first.shaft.id, 'B1');
  assert.equal(first.startAt, 10);
  assert.equal(second.shaft.id, 'B1');
  assert.ok(second.startAt >= first.startAt + RIDE_SECONDS);
  assert.ok(third.startAt >= second.startAt + RIDE_SECONDS);
});

test('Allocator_Bot_DoesNotDelayAPlayer', () => {
  const lifts = createShaftAllocator();
  lifts.request('bot', 0);
  assert.equal(lifts.request('player', 0).startAt, 0);
});

test('Ride_Up_RisesThenOpensTheDoors', () => {
  assert.deepEqual(rideState(0, 'up'), { lift: 0, doors: 0 });
  const mid = rideState(RIDE_SECONDS * 0.4, 'up');
  assert.ok(mid.lift > 0 && mid.lift < 1 && mid.doors === 0);
  assert.deepEqual(rideState(RIDE_SECONDS, 'up'), { lift: 1, doors: 1 });
  assert.equal(rideState(RIDE_SECONDS * 5, 'up').doors, 1);
});

test('Ride_Down_IsTheUpRideReversed', () => {
  for (const t of [0, 0.3, 1, 1.7, RIDE_SECONDS]) {
    const up = rideState(RIDE_SECONDS - t, 'up'), down = rideState(t, 'down');
    assert.deepEqual(down, up);
  }
});

test('BotArrival_StartsInsideB1_LeavesByItsDoorAndReachesTheFirstPoint', () => {
  const route = arrivalRoute(map, inside);
  assert.deepEqual(route[0], cabinPoint('B1'));
  assert.deepEqual(route[1], doorPoint('B1'));
  assert.deepEqual(route.at(-1), inside);
  assert.ok(route.some(({ x, z }) => x === LANDING.x && z === LANDING.z));
});

test('BotDeparture_WalksToTheDoorOfB1_AndThatIsTheEnd', () => {
  const route = departureRoute(map, inside);
  assert.deepEqual(route[0], inside);
  assert.deepEqual(route.at(-1), doorPoint('B1'));
});

test('BotRoutes_WhenTheLandingCannotBeReached_AreNull_SoTheBotKeepsItsOldWay', () => {
  const island = mapOf({ ...floor, pos: [-40, 0, -40] });
  assert.equal(arrivalRoute(island, { x: -40, z: -40 }), null);
  assert.equal(departureRoute(island, { x: -40, z: -40 }), null);
});

test('SillLights_OnePerShaft_InFrontOfItsDoorsInsideThePavilion', () => {
  for (const shaft of SHAFTS) {
    const [x, y, z] = sillLightAt(shaft.id);
    assert.equal(x, shaft.x);
    assert.ok(y > 0 && y < PAVILION.height);
    assert.ok(z > cabinPoint(shaft.id).z && z < PAVILION.cz + PAVILION.depth / 2);
  }
});

test('BotRoutes_PassThroughTheShutExitDoors_OfTheMapsGlassLine', () => {
  const doors = { id: 'doors', kind: 'custom', label: 'doors', pos: [43, 0, 26.4], rot: 0, parts: [{ mat: 'glassExt', size: [4, 2, 0.2], at: [0, 1, 0] }] };
  const shut = mapOf(floor, doors);
  assert.equal(findPath(buildWalkGrid(shut), LANDING, inside), null);
  const route = arrivalRoute(shut, inside);
  assert.ok(route);
  assert.deepEqual(route.at(-1), inside);
  assert.ok(departureRoute(shut, inside));
});

test('CanSink_AFigureInsideTheShaft_HoldsTheCabinUp', () => {
  for (const shaft of SHAFTS) {
    assert.equal(canSink(shaft.id, []), true);
    assert.equal(canSink(shaft.id, [cabinPoint(shaft.id)]), false);
    const [, , sillZ] = sillLightAt(shaft.id);
    assert.equal(canSink(shaft.id, [{ x: shaft.x, z: sillZ }]), false);
    assert.equal(canSink(shaft.id, [doorPoint(shaft.id)]), true);
  }
  assert.equal(canSink('P1', [cabinPoint('P2')]), true);
});
