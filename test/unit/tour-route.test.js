import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { map, office } from '../support/office.js';
globalThis.document ??= { createElement: () => ({ getContext: () => new Proxy({}, { get: () => () => ({}) }) }) };

const SAMPLE_METRES = 0.2;
let buildWalkGrid, routeOnFreeCells;
before(async () => {
  ({ buildWalkGrid } = await import('../../src/shared/walk-grid.js'));
  ({ routeOnFreeCells } = await import('../../src/shared/tour-route.js'));
});

const isFree = (grid, x, z) => {
  const col = Math.floor((x - grid.minX) / grid.cell), row = Math.floor((z - grid.minZ) / grid.cell);
  return col >= 0 && row >= 0 && col < grid.width && row < grid.height && grid.cells[row * grid.width + col] === 1;
};
// A map's own walk was recorded by eye and passes over furniture. The script's does not: every fourth point is moved onto the furniture nearest to it.
const furniture = map.zones.flatMap(({ blocks }) => blocks).filter(({ kind, isFloor, isPassable, pos }) => kind === 'custom' && !isFloor && !isPassable && pos[1] === 0);
const byEye = trail => trail.map((w, i) => {
  if (i % 4) return w;
  const { pos: [x, , z] } = furniture.reduce((a, b) => Math.hypot(b.pos[0] - w.at[0], b.pos[2] - w.at[2]) < Math.hypot(a.pos[0] - w.at[0], a.pos[2] - w.at[2]) ? b : a);
  return { ...w, at: [x, w.at[1], z] };
});
const recorded = map.trail ?? byEye(office.tour.trail);
const blocked = (grid, trail) => trail.map((w, i) => ({ i, x: w.at[0], z: w.at[2] })).filter(p => !isFree(grid, p.x, p.z));

test('TourRoute_BundledMap_EveryRoutePointIsOnAFreeCell', () => {
  // The tour's recorded markings ignore the figures placed on the floor today.
  const grid = buildWalkGrid(map, { personFloor: Infinity });
  const { trail, unmoved } = routeOnFreeCells(map, recorded);
  const isLeftInPlace = (p) => unmoved.some(u => u.at[0] === p.x && u.at[1] === p.z);
  // Only a point with no reachable free cell in its own room may stay on an occupied cell.
  assert.deepEqual(blocked(grid, trail).filter(p => !isLeftInPlace(p)), []);
});

test('TourRoute_BundledMap_WalkedSegmentSamplesAreOnFreeCells', () => {
  const grid = buildWalkGrid(map, { personFloor: Infinity });
  const { trail } = routeOnFreeCells(map, recorded);
  const bad = [];
  for (let i = 1; i < trail.length; i++) {
    if (trail[i].isBreak) continue;
    const [ax, , az] = trail[i - 1].at, [bx, , bz] = trail[i].at;
    const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / SAMPLE_METRES));
    for (let k = 0; k <= steps; k++) {
      const x = ax + (bx - ax) * k / steps, z = az + (bz - az) * k / steps;
      if (!isFree(grid, x, z)) bad.push({ i, x: +x.toFixed(2), z: +z.toFixed(2) });
    }
  }
  assert.deepEqual(bad, []);
});

test('TourRoute_FreePoints_StayWhereTheyAre_AndEveryMoveIsListed', () => {
  const { trail, moved } = routeOnFreeCells(map, recorded);
  recorded.forEach((w, i) => {
    const move = moved.find(m => m.index === i);
    if (move) return assert.ok(move.shiftCm > 0);
    assert.ok(trail.some(p => p.at[0] === w.at[0] && p.at[2] === w.at[2] && p.t === w.t), `point ${i} moved but is not listed`);
  });
});

test('TourRoute_BundledMap_MovedPointsStayInTheirRoom_AndUnmovedOnesHaveNoReachableCellThere', () => {
  const walls = { ...map, zones: map.zones.map(z => ({ ...z, blocks: z.blocks.filter(b => b.isFloor || b.kind === 'wall') })) };
  const wallGrid = buildWalkGrid(walls, { radius: 0 });
  const grid = buildWalkGrid(map, { personFloor: Infinity });
  const { moved, unmoved, roomAt, isReachable } = routeOnFreeCells(map, recorded);
  assert.ok(moved.length > 5);
  const STEPS = 200;
  for (const m of moved) {
    assert.equal(roomAt(m.to[0], m.to[1]), roomAt(m.from[0], m.from[1]), `point ${m.index} changes room`);
    for (let k = 0; k <= STEPS; k++) {
      const x = m.from[0] + (m.to[0] - m.from[0]) * k / STEPS, z = m.from[1] + (m.to[1] - m.from[1]) * k / STEPS;
      assert.ok(isFree(wallGrid, x, z), `point ${m.index} crosses a wall at ${x.toFixed(2)}, ${z.toFixed(2)}`);
    }
  }
  for (const u of unmoved) {
    const room = roomAt(u.at[0], u.at[1]);
    for (let row = 0; row < grid.height; row++) {
      for (let col = 0; col < grid.width; col++) {
        const x = grid.minX + (col + 0.5) * grid.cell, z = grid.minZ + (row + 0.5) * grid.cell;
        if (grid.cells[row * grid.width + col] && isReachable(x, z) && room && roomAt(x, z) === room) {
          assert.fail(`point ${u.index} stays, but ${x.toFixed(2)}, ${z.toFixed(2)} is free and reachable in its room`);
        }
      }
    }
  }
});

const part = (w, d, x = 0, z = 0) => ({ at: [x, 0, z], size: [w, 0.1, d] });
const floorMap = (...parts) => ({ zones: [{ blocks: [{ kind: 'custom', pos: [0, 0, 0], isFloor: true, parts }] }] });
const waypoint = (t, x, z) => ({ t, at: [x, 0.06, z] });

test('TourRoute_EveryWaypointBlocked_ReroutesOnTheNearestWalkableFloor', () => {
  const grid = buildWalkGrid(floorMap(part(10, 6)));
  const { trail } = routeOnFreeCells(floorMap(part(10, 6)), [waypoint('00:00', -20, 0), waypoint('00:05', 20, 1)]);
  assert.ok(trail.length >= 2);
  assert.deepEqual(blocked(grid, trail), []);
});

test('TourRoute_NoWalkableCell_DrawsNoTrail', () => {
  const { trail } = routeOnFreeCells({ zones: [{ blocks: [] }] }, [waypoint('00:00', 0, 0), waypoint('00:05', 1, 1)]);
  assert.deepEqual(trail, []);
});

test('TourRoute_LShapedFloor_CanStandKeepsEveryPrintOnTheFloor_AtOneStride', async () => {
  const { createFootprints } = await import('../../src/viewer/trail.js');
  const lShape = floorMap(part(10, 3, 0, 0), part(3, 8, 3.5, 4));
  const { trail, canStand } = routeOnFreeCells(lShape, [waypoint('00:00', -4, 0), waypoint('00:10', 3.5, 6)]);
  const scene = new THREE.Scene();
  createFootprints(scene, trail, [{ ts: '00:00' }], new THREE.EventDispatcher(), canStand);
  const past = scene.children[0].children[0];
  const rects = [[-5, 5, -1.5, 1.5], [2, 5, 0, 8]];
  const at = new THREE.Matrix4(), position = new THREE.Vector3();
  const prints = [];
  for (let i = 0; i < past.count; i++) { past.getMatrixAt(i, at); prints.push(position.setFromMatrixPosition(at).clone()); }
  prints.forEach(p => assert.ok(rects.some(([x0, x1, z0, z1]) => p.x >= x0 && p.x <= x1 && p.z >= z0 && p.z <= z1), `print off the floor at ${p.x.toFixed(2)}, ${p.z.toFixed(2)}`));
  let length = 0;
  for (let i = 1; i < trail.length; i++) length += Math.hypot(trail[i].at[0] - trail[i - 1].at[0], trail[i].at[2] - trail[i - 1].at[2]);
  const wanted = Math.floor(length / 0.62);
  assert.ok(past.count <= wanted && past.count >= wanted - 3, `${past.count} prints for ${wanted} strides`);
  const close = prints.slice(1).filter((p, i) => p.distanceTo(prints[i]) < 0.75).length;
  assert.ok(close >= 0.9 * (prints.length - 1), 'prints are one stride apart');
});

test('TourRoute_PointOnAWallMargin_MovesWithinTheRoomOfTheNearestSide', () => {
  const split = { zones: [{ blocks: [
    { kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [part(12, 6)] },
    { kind: 'wall', len: 6, thick: 0.12, rot: 90, pos: [0, 0, 0] }
  ] }] };
  const { moved, unmoved, roomAt } = routeOnFreeCells(split, [waypoint('00:00', -3, 0), waypoint('00:05', -0.1, 0.5), waypoint('00:10', -3, 2)]);
  assert.equal(unmoved.length, 0);
  assert.equal(moved.length, 1);
  assert.ok(roomAt(moved[0].from[0], moved[0].from[1]) > 0, 'the margin point has a room');
  assert.equal(roomAt(moved[0].to[0], moved[0].to[1]), roomAt(moved[0].from[0], moved[0].from[1]));
  assert.equal(roomAt(moved[0].to[0], moved[0].to[1]), roomAt(-3, 0));
});

const wallAt = (x, len, z = 0) => ({ kind: 'wall', len, thick: 0.12, rot: 90, pos: [x, 0, z] });
const deskAt = (x, w, d) => ({ kind: 'custom', pos: [x, 0, 0], parts: [{ mat: 'x', size: [w, 0.5, d], at: [0, 0.25, 0] }] });
const roomMap = (...blocks) => ({ zones: [{ blocks: [{ kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [part(12, 6)] }, ...blocks] }] });

test('TourRoute_LegWithNoWalkablePath_BreaksTheDrawnTrail', async () => {
  const { createFootprints } = await import('../../src/viewer/trail.js');
  const split = roomMap(wallAt(0, 6));
  const { trail, canStand } = routeOnFreeCells(split, [waypoint('00:00', -4, 0), waypoint('00:10', 4, 0)]);
  assert.equal(trail.length, 2);
  assert.equal(trail[1].isBreak, true);
  const scene = new THREE.Scene();
  createFootprints(scene, trail, [{ ts: '00:00' }], new THREE.EventDispatcher(), canStand);
  assert.equal(scene.children[0].children[0].count, 0);
});

test('TourRoute_UnplacedWaypoint_BreaksBothAdjacentLegs', () => {
  const split = roomMap(wallAt(0, 6), deskAt(-3, 6, 6));
  const points = [waypoint('00:00', 3, 0), waypoint('00:05', -0.3, 0), waypoint('00:10', 3, 2)];
  const { trail, unmoved } = routeOnFreeCells(split, points);
  assert.deepEqual(unmoved, [{ index: 1, at: [-0.3, 0] }]);
  assert.deepEqual(trail, [points[0], { ...points[1], isBreak: true }, { ...points[2], isBreak: true }]);
});

test('TourRoute_BlockedWaypointsVoteInTheirOwnRoom', () => {
  // A desk fills the left room up to the wall: the nearest free cell to its two waypoints is across the wall.
  const m = roomMap(wallAt(0, 6), deskAt(-1.6, 3, 5.4));
  const { moved, unmoved } = routeOnFreeCells(m, [waypoint('00:00', -4.5, 0), waypoint('00:05', -1, 1), waypoint('00:10', -1, -1)]);
  assert.equal(unmoved.length, 0);
  assert.equal(moved.length, 2);
  moved.forEach(mv => assert.ok(mv.to[0] < 0, 'stays in the left room'));
});

test('TourRoute_WallMarginRoom_IsRankedFromTheWaypointItself', () => {
  const m = roomMap(wallAt(0.05, 6));
  const { roomAt } = routeOnFreeCells(m, [waypoint('00:00', -3, 0), waypoint('00:05', 3, 0)]);
  assert.equal(roomAt(0.07, 0), roomAt(3, 0));
  assert.notEqual(roomAt(0.07, 0), roomAt(-3, 0));
});

test('TourRoute_WallMarginRoom_IsZeroBeyondTheMarginLimit', () => {
  const m = { ...roomMap(), zones: [{ blocks: [{ kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [part(12, 6)] }, { ...wallAt(0, 6), thick: 1 }] }] };
  const { roomAt } = routeOnFreeCells(m, [waypoint('00:00', -3, 0), waypoint('00:05', 3, 0)]);
  assert.equal(roomAt(0, 0), 0);
});

test('TourRoute_SameRoomLabel_NeverRelocatesThroughAWall', () => {
  // The partition is open at both ends, so both sides are one room; the desk makes the other side the nearest free cell.
  const m = roomMap(wallAt(0, 4), deskAt(-1.6, 3, 4.8));
  const { moved, unmoved } = routeOnFreeCells(m, [waypoint('00:00', -4.5, 0), waypoint('00:05', -1, 0), waypoint('00:10', 3, 0)]);
  assert.equal(unmoved.length, 0);
  assert.equal(moved.length, 1);
  assert.ok(moved[0].to[0] < 0, 'stays on its own side of the partition');
});
