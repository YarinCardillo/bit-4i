import { test } from 'node:test';
import assert from 'node:assert/strict';
import { office, map, officeTime } from '../support/office.js';
import { CART_RADIUS, characterStates, resolveStop } from '../../src/shared/characters.js';
import { buildWalkGrid, findPath } from '../../src/shared/walk-grid.js';

const { stops: places, cleaner, drone: { loops } } = office.people;
const routes = { stops: places, ...cleaner, loops };

test('every configured stop resolves to an open cell connected to its route', () => {
  for (const [isFlying, circuits] of [[false, [routes.round, routes.lunch]], [true, routes.loops]]) {
    const grid = buildWalkGrid(map, { isFlying, personRadius: CART_RADIUS });
    for (const circuit of circuits) {
      const names = isFlying ? ['dock', ...circuit] : circuit;
      const points = names.map(name => resolveStop(map, grid, routes.stops[name]));
      for (const [i, point] of points.entries()) {
        assert.ok(point, names[i]);
        const col = Math.floor((point.x - grid.minX) / grid.cell);
        const row = Math.floor((point.z - grid.minZ) / grid.cell);
        assert.equal(grid.cells[row * grid.width + col], 1, names[i]);
        assert.ok(findPath(grid, point, points[(i + 1) % points.length]), names[i]);
      }
    }
  }
});

test('moving and turning a block moves its stop and removing it releases the stop', () => {
  const block = { kind: 'bin', id: 'bin', pos: [0, 0, 0], rot: 0 };
  const floor = { kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [{ at: [0, 0, 0], size: [10, 0.1, 10] }] };
  const layout = { zones: [{ blocks: [floor, block] }] };
  const sample = () => resolveStop(layout, buildWalkGrid(layout), { block: 'bin', offset: [0, 1] });
  assert.deepEqual(sample(), { x: 0, z: 1 });
  block.pos = [2, 0, 1];
  block.rot = 90;
  assert.deepEqual(sample(), { x: 3, z: 1 });
  layout.zones[0].blocks.pop();
  assert.equal(sample(), null);
});

const instant = (clock, date = '2026-12-08') => officeTime(clock, date);
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const later = (time, seconds) => new Date(+time + seconds * 1000);

test('the cleaner follows all three office-local weekday shifts in winter and summer', () => {
  for (const date of ['2026-12-08', '2026-06-09']) {
    const active = clock => Boolean(characterStates(map, instant(clock, date)).cleaner);
    for (const clock of ['07:29:59', '08:30', '10:00', '13:14:59', '13:45', '18:29:59', '20:00', '23:00']) {
      assert.equal(active(clock), false, clock);
    }
    for (const clock of ['07:30', '08:29:59', '13:15', '13:44:59', '18:30', '18:45', '19:59:59']) {
      assert.equal(active(clock), true, clock);
    }
  }
  const sunday = characterStates(map, instant('18:45', '2026-12-06'));
  assert.equal(sunday.cleaner, null);
  assert.equal(sunday.drone.activity, 'docked');
});

test('the lunch round walks at 0.9 m/s between kitchen stops with seeded 20 to 40 second pauses', () => {
  const start = instant('13:15');
  const stops = routes.lunch.map(name => resolveStop(map, buildWalkGrid(map, { personRadius: CART_RADIUS }), routes.stops[name]));
  const pauses = new Set();
  for (let day = 0; day < 4; day++) {
    const shift = later(start, day * 86400);
    const first = characterStates(map, shift).cleaner;
    assert.equal(first.activity, 'paused');
    assert.ok(stops.some(p => p.x === first.x && p.z === first.z));
    let second = 1;
    while (second <= 40 && characterStates(map, later(shift, second)).cleaner.activity === 'paused') second++;
    assert.ok(second >= 20 && second <= 40);
    pauses.add(second);
    const time = later(shift, second);
    const cleaner = characterStates(map, time).cleaner;
    assert.deepEqual(characterStates(structuredClone(map), time).cleaner, cleaner);
    assert.ok(Math.abs(distance(cleaner, characterStates(map, later(time, 0.1)).cleaner) - 0.09) < 1e-6);
    const still = characterStates(map, time, { reducedMotion: true }).cleaner;
    assert.deepEqual(still, first);
  }
  assert.ok(pauses.size > 1);
});

test('weekday flights ease out of the dock, round corners in clear air and ease back to the dock', () => {
  const dock = characterStates(map, instant('10:07')).drone;
  assert.equal(dock.activity, 'docked');
  for (const clock of ['07:00', '08:29:59', '19:30', '23:00']) {
    assert.deepEqual(characterStates(map, instant(clock)).drone, dock);
  }
  const grid = buildWalkGrid(map, { isFlying: true });
  for (const date of ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']) {
    const start = instant('10:00', date);
    const at = seconds => characterStates(map, later(start, seconds)).drone;
    assert.ok(distance(at(0), at(0.1)) < 0.07);
    let previous = dock, duration = 0;
    let turns = 0, previousTurn = 0;
    for (let tick = 0; tick <= 620; tick++) {
      const current = at(tick / 10);
      assert.ok(distance(current, previous) < 0.2);
      const x = Math.floor((current.x - grid.minX) / grid.cell);
      const z = Math.floor((current.z - grid.minZ) / grid.cell);
      assert.equal(grid.cells[z * grid.width + x], 1);
      if (current.activity === 'docked' && previous.activity === 'flying') {
        assert.ok(distance(current, previous) < 0.07);
      }
      if (current.activity === 'flying' && previous.activity === 'flying') {
        const change = current.heading - previous.heading;
        const turn = Math.atan2(Math.sin(change), Math.cos(change));
        if (Math.abs(turn) > 0.05 && turn * previousTurn > 0.01) turns++;
        previousTurn = turn;
      }
      if (current.activity === 'flying') duration += 0.1;
      previous = current;
    }
    assert.ok(duration >= 30 && duration <= 65);
    assert.ok(turns > 0, 'a visible turn spans multiple moving samples');
    assert.deepEqual(previous, dock);
    const airborne = at(5);
    assert.ok(Math.abs(airborne.y - 2.1) <= 0.03);
    assert.equal(airborne.y, at(5.1).y, 'the drone holds its height: no hover bob');
    assert.ok(distance(airborne, dock) > 2);
    assert.ok([5, 6, 7, 8, 9].some(t => Math.abs(distance(at(t), at(t + 0.1)) - 0.14) < 0.001));
    assert.deepEqual(characterStates(map, later(start, 905)).drone, airborne);
    assert.deepEqual(characterStates(map, later(start, 5), { reducedMotion: true }).drone, dock);
  }
});

test('forced night rounds remain active and missing stops never produce an invented route', () => {
  const time = instant('23:07', '2026-12-06');
  const forced = characterStates(map, time, { forceActive: true });
  assert.ok(forced.cleaner);
  assert.equal(forced.drone.activity, 'flying');
  assert.deepEqual(characterStates({ zones: [] }, time, { forceActive: true }), { cleaner: null, drone: null });
});

test('moving a desk onto the lunch route changes the path at the same instant', () => {
  const anchors = routes.lunch.map((name, i) => {
    const { block, offset } = routes.stops[name];
    return { kind: 'monitor', id: block, pos: [i * 4 - 2 - offset[0], 0, -offset[1]] };
  });
  const floor = { kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [{ at: [0, 0, 0], size: [10, 0.1, 10] }] };
  const desk = { kind: 'desk', pos: [0, 0, 3], w: 1, d: 1 };
  const layout = { zones: [{ blocks: [floor, desk, ...anchors] }] };
  const start = instant('13:15');
  const crossing = Array.from({ length: 45 }, (_, i) => later(start, i)).find(time => {
    const cleaner = characterStates(layout, time).cleaner;
    return cleaner.activity === 'walking' && Math.abs(cleaner.x) < 0.5;
  });
  assert.ok(crossing);
  assert.equal(characterStates(layout, crossing).cleaner.z, 0);
  desk.pos[2] = 0;
  assert.ok(Math.abs(characterStates(layout, crossing).cleaner.z) > 0.7);
});
