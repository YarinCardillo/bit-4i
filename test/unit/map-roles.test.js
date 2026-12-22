import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map as bundled, office } from '../support/office.js';
import { SHRINE_POINT, resolveRole } from '../../server/map-roles.js';
import { PLAN_SHRINE_RING } from '../../src/scene/roof-zones.js';
import { shrineScenery, shrineStand } from '../../src/scene/roof-shrine.js';
import { applyOps, validateEntry, MapOpError } from '../../src/shared/map-ops.js';
import { KITCHEN } from '../../src/shared/furniture.js';
import { departureRoute } from '../../src/shared/elevator.js';
import { buildWalkGrid, findPath, footprintsOf } from '../../src/shared/walk-grid.js';

const floor = { id: 'floor', label: 'Floor', kind: 'custom', pos: [0, 0, 0], rot: 0, isFloor: true,
  parts: [{ at: [0, 0, 0], size: [10, 0.1, 6], mat: 'wood' }] };
const boxOf = ([x0, z0, x1, z1]) => ({ x0, z0, x1, z1 });
const chair = (id, x) => ({ id, kind: 'chair', label: 'Chair', pos: [x, 0, 0], rot: 0 });
const mapOf = (...objects) => ({ zones: [{ name: 'Room', blocks: [floor, ...objects] }] });

test('UnknownRoleRejected', () => {
  const block = chair('one', 2);
  const map = mapOf(block);
  const update = (role) => [{ op: 'update', id: 'one', set: { role } }];
  for (const role of ['desk', '', ['seat'], 1, null]) {
    assert.throws(() => validateEntry({ ...block, role }), /role/);
  }
  assert.throws(() => applyOps(map, update('other')), MapOpError);
  for (const role of ['entry', 'seat', 'gathering', 'board', 'shrine', 'quiet']) {
    validateEntry({ ...block, role });
    const undo = applyOps(map, update(role));
    assert.equal(map.zones[0].blocks[1].role, role);
    applyOps(map, JSON.parse(JSON.stringify(undo)));
    assert.deepEqual(map, mapOf(block));
  }
});

test('UntaggedMapResolvesSixRoles', () => {
  const map = mapOf(chair('untagged', 0));
  const before = structuredClone(map);
  const idle = { x: 2, z: 1 };
  const resolve = (role) => resolveRole(map, role, new Set(), idle);
  const { point } = resolve('entry');
  assert.ok(Math.hypot(point.x, point.z) < 1);
  assert.deepEqual(findPath(buildWalkGrid(map), idle, point).at(-1), point);
  for (const role of ['entry', 'seat', 'gathering']) {
    assert.deepEqual(resolve(role), { role, point });
  }
  assert.deepEqual(resolve('shrine'), { role: 'shrine', point: SHRINE_POINT });
  assert.deepEqual(resolve('quiet'), { role: 'quiet', point: idle });
  assert.deepEqual(resolve('board'), { role: 'board' });
  assert.throws(() => resolve('other'), MapOpError);
  assert.deepEqual(map, before);
});

test('TaggedPlacesUseNearestReachableFreeApproach', () => {
  const seat = (id, x) => ({ ...chair(id, x), role: 'seat' });
  const map = mapOf({ kind: 'wall', len: 6, thick: 0.2, rot: 90, pos: [1, 0, 0] },
    seat('blocked', 2), seat('far', -4), seat('near', -2),
    { ...chair('gate', -1), role: 'entry' }, { ...chair('altar', 3), role: 'shrine' });
  const before = structuredClone(map);
  const gate = resolveRole(map, 'entry', new Set());
  assert.equal(gate.objectId, 'gate');
  const resolve = (...occupied) => resolveRole(map, 'seat', new Set(occupied), gate.point);
  const seatPlace = resolve();
  assert.equal(seatPlace.objectId, 'near');
  assert.ok(seatPlace.point.x !== -2 || seatPlace.point.z !== 0);
  assert.deepEqual(findPath(buildWalkGrid(map), gate.point, seatPlace.point).at(-1), seatPlace.point);
  assert.equal(resolve('near').objectId, 'far');
  assert.deepEqual(resolve('near', 'far'), { role: 'seat', point: gate.point });
  assert.deepEqual(resolveRole(map, 'shrine', new Set()), { role: 'shrine', point: SHRINE_POINT });
  assert.deepEqual(map, before);
});

test('PauseKitchenAbsentResolvesWithoutPointSoGatheringTakesOver', () => {
  const map = mapOf({ ...chair('bench', 2), role: 'gathering' });
  assert.deepEqual(resolveRole(map, 'kitchen', new Set()), { role: 'kitchen' });
  assert.equal(resolveRole(map, 'gathering', new Set()).objectId, 'bench');
  assert.throws(() => resolveRole(map, 'other'), MapOpError);
});

test('LargeTaggedObjectIsApproachedAtItsEdge', () => {
  const shrine = { id: 'big', kind: 'custom', label: 'Shrine', pos: [3, 0, 0], rot: 0, role: 'shrine',
    parts: [{ at: [0, 0, 0], size: [3, 1, 3], mat: 'wood' }] };
  const map = mapOf(chair('gate', -4), shrine);
  map.zones[0].blocks[1] = { ...chair('gate', -4), role: 'entry' };
  const place = resolveRole(map, 'shrine', new Set());
  assert.equal(place.objectId, 'big');
  assert.ok(Math.abs(place.point.x - 3) > 1.4, 'beside the footprint, not snapped inside reach of its centre');
});

test('PauseOnTheBundledMapWalksToTheKitchenette', () => {
  const place = resolveRole(bundled, 'kitchen', new Set());
  const block = bundled.zones.flatMap(z => z.blocks).find(b => b.id === place.objectId);
  assert.ok(KITCHEN.models.includes(block.model));
  assert.ok(place.point, 'a reachable stand next to it');
  assert.ok(Math.hypot(place.point.x - block.pos[0], place.point.z - block.pos[2]) < 3);
});

test('KitchenCounterInAnAlcoveIsReachedBesideABlockedMidpoint', () => {
  const box = (id, x, z, w, d) => ({ id, kind: 'custom', label: id, pos: [x, 0, z], rot: 0,
    parts: [{ at: [0, 0.5, 0], size: [w, 1, d], mat: 'wood' }] });
  const hall = { ...floor, id: 'hall', parts: [{ at: [0, 0, 1.2], size: [14, 0.1, 8.4], mat: 'wood' }] };
  // Thick walls hug the counter and a deep cabinet blocks the middle of its open side: only the two ends stay open.
  const map = { zones: [{ name: 'Room', blocks: [hall, box('kitchen-counter', 0, -4, 3, 2), box('cabinet', 0, -2.4, 2, 1.6),
    box('left', -2.4, -4, 1.2, 4), box('right', 2.4, -4, 1.2, 4)] }] };
  const start = { x: 0, z: 2 };
  const end = findPath(buildWalkGrid(map), start, { x: 1.3, z: -2.6 }).at(-1);
  assert.ok(Math.abs(end.x - 1.3) < 0.01 && Math.abs(end.z + 2.6) < 0.01, 'the counter end is reachable');
  const place = resolveRole(map, 'kitchen', new Set(), start);
  assert.equal(place.objectId, 'kitchen-counter');
  assert.ok(place.point, 'a stand beside the counter, not the gathering fallback');
});

test('Shrine_MapWithNoRoleTags_IsTheMonolithPoint', () => {
  const map = structuredClone(bundled);
  for (const block of map.zones.flatMap(z => z.blocks)) delete block.role;
  assert.deepEqual(resolveRole(map, 'shrine'), { role: 'shrine', point: SHRINE_POINT });
});

test('Shrine_OnTheServedMap_StandsInFrontOfTheMonolith', () => {
  // The map the server starts from is untagged for the shrine.
  const { point, role } = resolveRole(structuredClone(bundled), 'shrine');
  assert.equal(role, 'shrine');
  assert.deepEqual(point, shrineStand(PLAN_SHRINE_RING));
  // The monolith as the roof builds it: the ring's centre, its engraved face turned toward FACING.
  const { monolith } = shrineScenery(boxOf(office.roof.zones.shrine), PLAN_SHRINE_RING.x, 0);
  const [dx, dz] = [point.x - monolith.x, point.z - monolith.z];
  // Outside its footprint (the model is 1.15 m wide at the foot, 0.56 m deep): further than its half diagonal.
  assert.ok(Math.hypot(dx, dz) > Math.hypot(1.15, 0.56) / 2);
  // On the engraved face's side, which the gate (due south of the ring) faces too.
  assert.ok(dx * Math.sin(monolith.rotY) + dz * Math.cos(monolith.rotY) > 0);
  assert.ok(dz > 0, 'the gate is south of the ring');
  // Reachable: the lawn is off the walk grid, so an agent walks to the lift doors and then warps onto the point.
  const entry = resolveRole(bundled, 'entry').point;
  assert.ok(departureRoute(bundled, entry)?.length, 'a walk from the entry to the lift doors');
});

test('Shrine_ShippedMap_HasNoShrineTag', () => {
  assert.deepEqual(bundled.zones.flatMap(z => z.blocks).filter(b => b.role === 'shrine'), []);
});

test('Shrine_TheReceptionTreeIsNotTheShrine', async () => {
  const roles = await import('../../server/map-roles.js');
  assert.equal(roles.withDefaultShrine, undefined);
});

test('KitchenCounterAgainstAWallFallsBackWhenOnlyTheOtherSideIsReachable', () => {
  const wall = { kind: 'wall', len: 6, thick: 0.2, rot: 90, pos: [0, 0, 0] };
  const kitchen = { id: 'kitchen-counter', kind: 'custom', pos: [1.6, 0, 0], rot: 0,
    parts: [{ at: [0, 0.5, 0], size: [3, 1, 3], mat: 'wood' }] };
  const map = mapOf(wall, kitchen, { ...chair('bench', -3), role: 'gathering' });
  const start = { x: -2, z: 0 };
  assert.deepEqual(resolveRole(map, 'kitchen', new Set(), start), { role: 'kitchen' });
  assert.equal(resolveRole(map, 'gathering', new Set(), start).objectId, 'bench');
  assert.equal(resolveRole(map, 'kitchen', new Set(), { x: 4, z: 0 }).objectId, kitchen.id);
});

test('ElevatedEntryMarkerUsesItsVisiblePartsWhenItsOriginIsInsideAWall', () => {
  const wall = { kind: 'wall', len: 6, thick: 0.4, rot: 90, pos: [1, 0, 0] };
  const marker = { id: 'mounted-entry', kind: 'custom', pos: [1, 2, 0], rot: 0, role: 'entry', isPassable: true,
    parts: [{ at: [-0.35, 0, 0], size: [0.2, 0.2, 0.8], mat: 'wood' }] };
  assert.equal(footprintsOf(mapOf(marker)).length, 0);
  const entry = resolveRole(mapOf(wall, marker), 'entry');
  assert.equal(entry.objectId, marker.id);
  assert.ok(entry.point.x < 0.8);
});

test('UntaggedMapSeatsAtFreeDeskChairsNearestTheEntryFirst', () => {
  const desk = (id, x) => ({ id, kind: 'desk', label: 'Desk', pos: [x, 0, 0.85], rot: 0 });
  const map = mapOf(chair('c-near', -2), desk('d-near', -2), chair('c-far', 3), desk('d-far', 3),
    chair('c-taken', 0), desk('d-taken', 0), { id: 'who', kind: 'person', pos: [0, 0, 0.1], rot: 0 },
    chair('c-bare', -4));
  const first = resolveRole(map, 'seat', new Set());
  assert.equal(first.role, 'seat');
  assert.ok(['c-near', 'c-far'].includes(first.objectId), 'a chair at a desk nobody uses');
  assert.equal(first.sit.x, map.zones[0].blocks.find(b => b.id === first.objectId).pos[0]);
  assert.deepEqual(resolveRole(map, 'seat', new Set()), first, 'the same map gives the same seat');
  const second = resolveRole(map, 'seat', new Set([first.objectId]));
  assert.ok(['c-near', 'c-far'].includes(second.objectId) && second.objectId !== first.objectId);
  const none = resolveRole(map, 'seat', new Set([first.objectId, second.objectId]));
  assert.equal(none.objectId, undefined, 'no free seat keeps the entry fallback');
  const tagged = mapOf(chair('c-near', -2), desk('d-near', -2), { ...chair('picked', 4), role: 'seat' });
  assert.equal(resolveRole(tagged, 'seat', new Set()).objectId, 'picked', 'an explicit tag wins');
});
