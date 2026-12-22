import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map } from '../support/office.js';
import { CLEAR_METRES, CLOSED, CLOSE_SECONDS, hingedSide, nextDoor, OPEN_METRES, slideSide, slidingDoorOf } from '../../src/shared/doors.js';
import { buildWalkGrid, findPath } from '../../src/shared/walk-grid.js';

const parts = [
  { mat: 'aluFrame', size: [0.05, 2.1, 0.07], at: [-0.475, 1.05, 0] },
  { mat: 'aluFrame', size: [0.05, 2.1, 0.07], at: [0.475, 1.05, 0] },
  { mat: 'frosted', size: [0.9, 2, 0.03], at: [0, 1, 0] },
  { mat: 'steelInox', size: [0.03, 0.9, 0.04], at: [0.36, 1.05, 0.05] }
];
const door = { id: 'door', kind: 'custom', pos: [0, 0, 0], rot: 0, isPassable: true, parts };
const floor = { id: 'floor', kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [{ mat: 'oakFloor', size: [8, 0.1, 8], at: [0, 0, 0] }] };
const wall = (x, z, len, rot = 0) => ({ kind: 'wall', pos: [x, 0, z], len, thick: 0.1, rot });
// A closed room north of the door: the south wall runs from x -2 to 2, open between -0.5 and 0.5.
const room = [wall(-1.25, 0, 1.5), wall(1.25, 0, 1.5), wall(0, -3, 4), wall(-2, -1.5, 3, 90), wall(2, -1.5, 3, 90)];
const mapOf = (...blocks) => ({ zones: [{ name: 'room', blocks }] });

/** Runs a walker along distances (metres), one every dt seconds; returns the open flag at each. */
function walk(distances, dt = 0.1) {
  let state = CLOSED;
  return distances.map(d => (state = nextDoor(state, d, dt)).isOpen);
}

test('a door opens near a walker and closes after the last one has been gone for the delay', () => {
  assert.deepEqual(walk([3, OPEN_METRES + 0.01, OPEN_METRES, 0]), [false, false, true, true]);
  const away = walk([0, ...Array(10).fill(3)]);
  assert.equal(away.indexOf(false), Math.ceil(CLOSE_SECONDS / 0.1 - 1e-9));
  assert.ok(away.slice(away.indexOf(false)).every(open => !open));
  assert.deepEqual(walk([Infinity]), [false]);
});

test('a walker on the threshold or coming back never flickers the door', () => {
  const edge = Array.from({ length: 60 }, (_, i) => OPEN_METRES + (i % 2 ? 0.05 : -0.05));
  assert.ok(walk(edge).every(Boolean));
  const pacing = Array.from({ length: 60 }, (_, i) => i % 5 ? CLEAR_METRES + 0.1 : CLEAR_METRES - 0.1);
  assert.ok(walk([1, ...pacing]).every(Boolean));
});

test('a door is recognised by its build; everything but the frame slides', () => {
  assert.deepEqual(slidingDoorOf(door), { width: 0.9, parts: [2, 3] });
  assert.equal(slidingDoorOf({ ...door, isPassable: false }), null);
  assert.equal(slidingDoorOf({ ...door, parts: parts.slice(0, 3) }), null);
  assert.equal(slidingDoorOf(floor), null);
  const { zones } = map;
  assert.ok(zones.flatMap(z => z.blocks).some(slidingDoorOf));
});

test('the leaf slides into the wall, away from the handles unless a corner is there, at any rotation', () => {
  assert.equal(slideSide(mapOf(door, ...room), door), -1);
  // A corner 0.15 m from the frame on the side away from the handles, with the wall going on past it.
  const corner = [wall(-2, 0, 3), wall(2, 0, 3), wall(-0.65, -1.5, 3, 90)];
  assert.equal(slideSide(mapOf(door, ...corner), door), 1);
  assert.equal(slideSide(mapOf(door, wall(2, 0, 3)), door), 1);
  const turned = { ...door, rot: 90 };
  // Local +x points to -z at 90 degrees.
  assert.equal(slideSide(mapOf(turned, wall(0, -2, 3, 90)), turned), 1);
  assert.equal(slideSide(mapOf(turned, wall(0, 2, 3, 90)), turned), -1);
});

test('a path enters a sealed room only through its passable door', () => {
  const route = (...blocks) => findPath(buildWalkGrid(mapOf(floor, ...room, ...blocks)), { x: 1.5, z: 2 }, { x: -1, z: -2 });
  assert.equal(route({ ...door, isPassable: false }), null);
  const path = route(door);
  assert.ok(path);
  const i = path.findIndex(p => p.z < 0), [a, b] = [path[i - 1], path[i]];
  const x = a.x + (b.x - a.x) * a.z / (a.z - b.z);
  assert.ok(Math.abs(x) < 0.5, 'crosses the wall at x ' + x);
});

test('a panic door swings on the side away from its twin, at any rotation; no other door swings', () => {
  const leaf = (x, z, rot = 0) => ({ id: `leaf-${x}-${z}`, kind: 'custom', pos: [x, 0, z], rot, parts: [
    { mat: 'aluFrame', size: [1, 2.1, 0.08], at: [0, 1.05, 0] }, { mat: 'glassExt', size: [0.86, 1.94, 0.04], at: [0, 1.05, 0] },
    { mat: 'redSafety', size: [0.84, 0.07, 0.12], at: [0, 1.02, 0.06] }] });
  const [left, right] = [leaf(0, 0), leaf(1, 0)];
  assert.equal(hingedSide(mapOf(left, right), left), -1);
  assert.equal(hingedSide(mapOf(left, right), right), 1);
  // Local +x points to -z at 90 degrees.
  const [back, front] = [leaf(0, 0, 90), leaf(0, 1, 90)];
  assert.equal(hingedSide(mapOf(back, front), back), 1);
  assert.equal(hingedSide(mapOf(back, front), front), -1);
  assert.equal(hingedSide(mapOf(left), left), -1);
  assert.equal(hingedSide(mapOf(door), door), null);
});
