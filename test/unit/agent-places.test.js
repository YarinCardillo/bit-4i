import { test } from 'node:test';
import assert from 'node:assert/strict';
import { office as folder, map } from '../support/office.js';
import { createAgentPlaces, pointAlong, wanderAlong, withStops } from '../../src/shared/agent-places.js';
import { buildWalkGrid, snapToGrid } from '../../src/shared/walk-grid.js';
import { placeLabels } from '../../src/shared/label-layout.js';

const VIEW = { x: -1, z: 1 };
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const floor = { id: 'floor', kind: 'custom', isFloor: true, pos: [0, 0, 0], parts: [{ size: [12, 0.1, 12], at: [0, 0, 0] }] };
const block = (id, kind, x, z, extra) => ({ id, kind, pos: [x, 0, z], rot: 0, ...extra });
const mapOf = (...blocks) => ({ zones: [{ blocks: [floor, ...blocks] }] });

/** Every step of 5 cm along a path is on the open grid. */
function assertOnFloor(grid, path) {
  for (let share = 0; share <= 1; share += 0.05 / 20) {
    const { point } = pointAlong(path, share);
    const open = snapToGrid(grid, point);
    assert.ok(open && far(open, point) < 0.1, JSON.stringify(point));
  }
}

test('seats are the free chairs at a desk, split by whether it has a screen', () => {
  const layout = mapOf(
    block('code', 'chair', -3, 0), block('desk-1', 'desk', -3, 0.85), block('screen', 'monitor', -3, 1),
    block('talk', 'chair', 0, 0), block('desk-2', 'desk', 0, 0.85),
    block('taken', 'chair', 3, 0), block('desk-3', 'desk', 3, 0.85), block(folder.people.receptionist.block, 'person', 3, 0.2, { seated: true }),
    block('turned', 'chair', 0, -3, { rot: 180 }));
  const { seats } = createAgentPlaces(layout, VIEW);
  assert.deepEqual(seats.map(({ id, use }) => [id.split(',')[0], use]), [['code', 'code'], ['talk', 'clients']]);
});

test('a seat walled off from the rest of the floor is not offered', () => {
  const wall = (id, x, z, rot) => block(id, 'wall', x, z, { len: 4, rot });
  const { seats } = createAgentPlaces(mapOf(block('in', 'chair', 4, 4), block('desk', 'desk', 4, 4.85),
    wall('w1', 4, 2, 0), wall('w2', 2, 4, 90)), VIEW);
  assert.deepEqual(seats, []);
});

test('two who meet stand side by side on the screen, free and facing each other', () => {
  const places = createAgentPlaces(mapOf(block('desk', 'desk', 0, 0)), VIEW);
  const [a, b] = places.meetingSpots({ x: -4, z: 0 }, { x: 4, z: 0 }, [{ x: 0, z: 1 }]);
  assert.ok(Math.abs(far(a, b) - 1.1) < 1e-9, 'the pair leaves room for both figures to approach');
  assert.ok(Math.abs((b.x - a.x) * VIEW.x + (b.z - a.z) * VIEW.z) < 1e-9, 'the same distance from the camera');
  for (const [from, to] of [[a, b], [b, a]]) {
    assert.ok(Math.sin(from.heading) * (to.x - from.x) + Math.cos(from.heading) * (to.z - from.z) > 0.5);
    assert.ok(far(from, { x: 0, z: 1 }) >= 0.75);
  }
});

test('a gathering block comes first, then a kitchen, then wherever the agent is', () => {
  const kitchen = block('kitchen-sink', 'bin', 4, 4), tagged = block('bench', 'bin', -4, -4, { role: 'gathering' });
  const eat = (...blocks) => createAgentPlaces(mapOf(...blocks), VIEW).tableFor('eat', { x: 0, z: 0 }, []);
  assert.ok(far(eat(kitchen, tagged), { x: -4, z: -4 }) < 2);
  assert.ok(far(eat(kitchen), { x: 4, z: 4 }) < 2);
  assert.ok(far(eat(), { x: 0, z: 0 }) < 0.2);
});

test('a coffee is had at the machine the map names, not at whatever is called coffee', () => {
  const coffee = (...blocks) => createAgentPlaces(mapOf(...blocks), VIEW).tableFor('coffee', { x: 0, z: 0 }, []);
  const table = block('coffee-table', 'bin', -4, -4), machine = { ...block('thing', 'custom', 4, 4), model: 'coffee-machine', parts: [{ size: [0.5, 1.5, 0.5], at: [0, 0.75, 0] }] };
  assert.ok(far(coffee(table, machine), { x: 4, z: 4 }) < 2);
  assert.ok(far(coffee(table), { x: -4, z: -4 }) < 2);
});

test('a meal detour picks a reachable spot when a figure closes the only passage', () => {
  const corridor = { ...floor, parts: [{ size: [12, 0.1, 1.4], at: [0, 0, 0] }] };
  const person = block('person', 'person', 2, 1.22);
  const kitchen = block('kitchen-sink', 'bin', 5, 0.9);
  const places = createAgentPlaces({ zones: [{ blocks: [corridor, person, kitchen] }] }, VIEW);
  const from = { x: -4, z: 0 }, meal = places.tableFor('eat', from, []);
  const occupied = [{ x: 0, z: 0, radius: 0.5 }];
  assert.ok(meal.x > 3, 'the usual spot is at the kitchen');
  assert.equal(places.detour(from, meal, occupied, null), null);
  const { goal, path } = places.detour(from, meal, occupied, []);
  assert.ok(goal.x < -0.7 && goal.x > -2, 'the alternate is on the closest reachable side');
  assert.equal(far(path.at(-1), goal), 0);
});

test('on the bundled map every route, wandering ones too, stays on the floor', () => {
  const grid = buildWalkGrid(map), places = createAgentPlaces(map, VIEW);
  assert.ok(places.seats.length > 4);
  const stands = places.seats.map(({ stand }) => stand);
  for (let i = 1; i < stands.length; i++) {
    const path = places.route(stands[i - 1], stands[i]);
    assertOnFloor(grid, path);
    assertOnFloor(grid, places.wander(path));
  }
});

test('a wandering route drifts off the straight line and stops fall inside the way', () => {
  const path = [{ x: -5, z: 0 }, { x: 5, z: 0 }];
  const wandering = wanderAlong(buildWalkGrid(mapOf()), path);
  assert.ok(wandering.length > 4 && wandering.some(({ z }) => z > 0.2) && wandering.some(({ z }) => z < -0.2));
  assert.deepEqual([wandering[0], wandering.at(-1)], path);
  assert.equal(withStops(path, true).filter(({ isStop }) => isStop).length, 1);
  assert.deepEqual(withStops([{ x: 0, z: 0 }, { x: 2, z: 0 }], false).length, 2);
});

test('an arc round a partner is kept on open floor and given up when a desk is in the way', () => {
  const partner = { x: 0, z: 0 }, goal = { x: 1.1, z: 0 }, from = { x: 0, z: 1.5 };
  const arcOf = layout => createAgentPlaces(layout, VIEW).arcAround(partner, from, goal);
  const clear = arcOf(mapOf());
  assert.ok(clear.length > 1, 'an empty floor keeps the arc');
  assert.ok(clear.every(point => Math.abs(far(point, partner) - 1.1) < 1e-9));
  assert.equal(arcOf(mapOf(block('desk', 'desk', 0.8, 0.8))), null, 'a desk on the arc closes it');
});

test('two who meet keep clear of a door, and not of a passable thing on a desk', () => {
  const thing = y => ({ ...block('thing', 'custom', 0, 0.5, { isPassable: true, parts: [{ size: [0.5, 0.4, 0.1], at: [0, 0.2, 0] }] }), pos: [0, y, 0.5] });
  const meeting = (...blocks) => createAgentPlaces(mapOf(...blocks), VIEW).meetingSpots({ x: -4, z: 0 }, { x: 4, z: 0 }, []);
  assert.deepEqual(meeting(thing(0.76)), meeting());
  assert.notDeepEqual(meeting(thing(0)), meeting());
});

test('labels wanted in one place are kept apart and inside the window', () => {
  const area = { left: 0, top: 0, right: 400, bottom: 300 };
  const boxes = Array.from({ length: 9 }, (_, i) => ({ x: 380 - i, y: -20 + i, width: 90, height: 24 }));
  const placed = placeLabels(boxes, area).map((place, i) => ({ ...boxes[i], ...place }));
  placed.forEach((a, i) => {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.width <= 400 && a.y + a.height <= 300);
    for (const b of placed.slice(i + 1)) {
      assert.ok(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y);
    }
  });
  assert.deepEqual(placeLabels([{ x: 0, y: 0, width: 400, height: 300 }, { x: 0, y: 0, width: 10, height: 10 }], area)[1], null);
});

test('a newcomer may stand anywhere on the floor, wherever the office lies on the map', () => {
  const places = createAgentPlaces({ zones: [{ blocks: [{ ...floor, pos: [60, 0, 40], parts: [{ size: [40, 0.1, 40], at: [0, 0, 0] }] }] }] }, VIEW);
  let turn = 0;
  const spread = Array.from({ length: 200 }, () => places.stroll(null, [], () => (turn = (turn + 0.618) % 1))).map(({ x }) => x);
  assert.ok(Math.min(...spread) < 45 && Math.max(...spread) > 75, `${Math.min(...spread)} to ${Math.max(...spread)}`);
});
