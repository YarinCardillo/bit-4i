import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../support/office.js';
import { DOORS_SECONDS, smooth } from '../../src/shared/elevator.js';
// The figure's materials draw their textures on import; only canvas dimensions matter here.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { walk } = await import('../../src/viewer/game-creatures.js');

const SPEED = 1.4; // metres per second, as the game walks
const HOP = DOORS_SECONDS * SPEED; // the fade out, and the fade in, as walking distance
const figure = () => ({ position: { set(x, y, z) { this.x = x; this.z = z; } }, rotation: {}, scale: { setScalar(k) { this.k = k; } } });
const route = [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 50, z: 50, warp: true }, { x: 52, z: 50 }];
// The figure's state after walking this many metres of the route.
const at = (metres, reduced = false) => {
  const f = figure();
  const arrived = walk(f, { route, startedAt: 0 }, metres / SPEED * 1000, reduced);
  return { arrived, x: f.position.x, z: f.position.z, k: f.scale.k };
};
const near = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-9, actual + ' is not ' + expected);

test('Walk_WarpPoint_FadesOutAtTheLiftDoors', () => {
  const half = at(1 + HOP / 2);
  assert.deepEqual([half.x, half.z], [1, 0]);
  near(half.k, 1 - smooth(0.5));
  near(at(1 - 0.5).k, 1);
});

test('Walk_WarpPoint_FadesInInFrontOfTheMonolith', () => {
  const half = at(1 + 1.5 * HOP);
  assert.deepEqual([half.x, half.z], [50, 50]);
  near(half.k, smooth(0.5));
  const after = at(1 + 2 * HOP + 0.5);
  assert.deepEqual([after.x, after.z], [50.5, 50]);
  near(after.k, 1);
});

test('Walk_WarpPoint_EndsAtTheLastPointAtFullSize', () => {
  const end = at(1e6);
  assert.deepEqual([end.arrived, end.x, end.z, end.k], [true, 52, 50, 1]);
});

test('Walk_WarpPoint_ReducedMotionHopsAtOnceWithoutFade', () => {
  const end = at(0, true);
  assert.deepEqual([end.arrived, end.x, end.z, end.k], [true, 52, 50, 1]);
});
