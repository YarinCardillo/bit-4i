import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../support/office.js';
import { coplanarOverlaps } from '../support/coplanar.js';
import { RIDE_SECONDS, cabinPoint } from '../../src/shared/elevator.js';

const presses = [];
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { addEventListener: (type, handler) => presses.push([type, handler]) };
const { createElevator } = await import('../../src/viewer/elevator.js');

const FAR = { x: 50, z: 50 };
const TICK = 0.1;

function setup() {
  let now = 0;
  const scene = new THREE.Scene();
  const elevator = createElevator({ scene, clock: () => now, density: () => 48, toonMaterial: material => material });
  const run = seconds => { for (let t = 0; t < seconds; t += TICK) { now += TICK; elevator.step(); } };
  const bot = () => {
    const figure = new THREE.Group();
    const ride = { figure, done: 0 };
    elevator.ride({ kind: 'bot', direction: 'up', figure, onDone() { ride.done++; } });
    return ride;
  };
  return { elevator, scene, run, bot };
}

test('BotRides_Up_SecondWaitsUntilTheFirstCabinHasSunk', () => {
  const { run, bot } = setup();
  const first = bot(), second = bot();
  run(RIDE_SECONDS + 0.2);
  assert.equal(first.done, 1);
  first.figure.position.set(cabinPoint('B1').x, 0, cabinPoint('B1').z); // still standing in the shaft
  run(5);
  assert.equal(second.done, 0, 'the second ride must not start while the first holds the cabin');
  assert.equal(second.figure.visible, false);
  first.figure.position.set(FAR.x, 0, FAR.z);
  run(RIDE_SECONDS + 1);
  assert.equal(second.done, 1);
});

test('BotRides_ThePassengerIsHiddenInTheShaft_TheCabinSinksAndTheNextOneRides', () => {
  const { elevator, run, bot } = setup();
  const first = bot(), second = bot();
  run(RIDE_SECONDS + 0.2);
  first.figure.visible = false; // their visit is over, or the light mode changed: nobody walks out
  run(2 * RIDE_SECONDS + 1);
  assert.equal(second.done, 1);
  second.figure.visible = false;
  run(RIDE_SECONDS + 1);
  assert.equal(elevator.isRiding, false);
});

test('BotRides_PointerPress_KeepsQueuedRidersQueued', () => {
  const { run, bot } = setup();
  const first = bot(), second = bot(), third = bot();
  first.figure.position.set(cabinPoint('B1').x, 0, cabinPoint('B1').z);
  run(0.3);
  for (const [type, handler] of presses.splice(0)) if (type === 'pointerdown') handler();
  assert.equal(first.done, 1);
  assert.equal(second.done + third.done, 0);
});

test('BotRides_Cancel_FreesTheShaftForTheNextRider', () => {
  const { elevator, run, bot } = setup();
  const first = bot(), second = bot();
  run(0.5);
  elevator.cancel(first.figure);
  run(RIDE_SECONDS + 0.3);
  assert.equal(first.done, 0);
  assert.equal(second.done, 1);
});

test('Cabin_Closed_HasNoCoplanarFaces', () => {
  const { elevator, run, bot } = setup();
  bot();
  run(RIDE_SECONDS + 0.2);
  assert.ok(elevator.cabins.visible);
  const cases = coplanarOverlaps(elevator.cabins);
  assert.equal(cases.length, 0, `${cases.length} coplanar triangle pairs on the cabin`);
});
