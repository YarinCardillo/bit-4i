import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { office as folder, map as shipped } from '../support/office.js';

let buildWalkGrid, footprintsOf, findPath, snapToGrid;
before(async () => ({ buildWalkGrid, footprintsOf, findPath, snapToGrid } = await import('../../src/shared/walk-grid.js')));
const floorOf = name => shipped.zones.flatMap(({ blocks }) => blocks).find(({ id }) => id === folder.people.stops[name].block).pos;

const point = (x, z) => ({ x, z });
const part = (w, d, x = 0, z = 0) => ({ at: [x, 0, z], size: [w, 0.1, d] });
const floor = { kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [part(8, 6)] };
const wall = (len, z = 0) => ({ kind: 'wall', len, thick: 0.2, rot: 90, pos: [0, 0, z] });
const mapOf = (...blocks) => ({ zones: [{ blocks }] });
const start = point(-3.03, -0.07), end = point(3.12, -0.07);

// Clip the world segment against each blocked cell in its bounding box, independently of A*.
function touchesCell(a, b, x, z, cell) {
  let enter = 0, leave = 1;
  for (const [axis, low] of [['x', x], ['z', z]]) {
    const delta = b[axis] - a[axis];
    if (!delta) {
      if (a[axis] < low || a[axis] > low + cell) return false;
      continue;
    }
    const t0 = (low - a[axis]) / delta, t1 = (low + cell - a[axis]) / delta;
    enter = Math.max(enter, Math.min(t0, t1));
    leave = Math.min(leave, Math.max(t0, t1));
  }
  return enter <= leave;
}

function checkRoute(grid, path, from, to) {
  assert.ok(path);
  assert.deepEqual(path[0], from);
  assert.deepEqual(path.at(-1), to);
  const { cells, width, height, minX, minZ, cell } = grid;
  for (let i = 1; i < path.length; i++) {
    for (let row = 0; row < height; row++) {
      for (let col = 0; col < width; col++) {
        if (cells[row * width + col]) continue;
        assert.ok(!touchesCell(path[i - 1], path[i], minX + col * cell, minZ + row * cell, cell),
          'route touches a blocked cell at ' + [col, row]);
      }
    }
  }
}

test('a solid wall separates rooms, a gap permits a straight path, and a door must be passable', () => {
  const route = (...obstacles) => findPath(buildWalkGrid(mapOf(floor, ...obstacles)), start, end);
  assert.equal(route(wall(6)), null);
  const sides = [wall(2.4, -1.8), wall(2.4, 1.8)];
  assert.deepEqual(route(...sides), [start, end]);
  const door = { kind: 'custom', pos: [0, 0, 0], parts: [part(0.1, 1.2)] };
  assert.equal(route(...sides, door), null);
  assert.deepEqual(route(...sides, { ...door, isPassable: true }), [start, end]);
});

test('smoothed segments avoid a rotated desk and its clearance', () => {
  const desk = { kind: 'desk', pos: [0, 0, 0], rot: 35, w: 2, d: 1 };
  const grid = buildWalkGrid(mapOf(floor, desk));
  const path = findPath(grid, start, end);
  checkRoute(grid, path, start, end);
  assert.ok(path.length > 2);
  assert.ok(path.length < 10);
  const cellAt = (x, z) => grid.cells[Math.floor((z - grid.minZ) / grid.cell) * grid.width
    + Math.floor((x - grid.minX) / grid.cell)];
  assert.equal(cellAt(0.95, -0.65), 0);
  assert.equal(cellAt(0.95, 0.65), 1);
});

test('two floor parts touching at a corner cannot be traversed diagonally', () => {
  const grid = buildWalkGrid(mapOf({ ...floor, parts: [part(1, 1), part(1, 1, 1, 1)] }), { cell: 1, radius: 0 });
  assert.equal(findPath(grid, point(0, 0), point(1, 1)), null);
});

test('blocked endpoints snap to the nearest centre within one metre, on either end', () => {
  const grid = buildWalkGrid(mapOf(floor, wall(3)), { radius: 0.2 }); // the snap rule, not the figure's width
  const blocked = point(0.09, 0.05);
  const path = findPath(grid, blocked, end);
  assert.ok(Math.abs(path[0].x - 0.35) < 1e-8);
  assert.ok(Math.abs(path[0].z - blocked.z) < 1e-8);
  assert.deepEqual(findPath(grid, end, blocked).at(-1), path[0]);
  assert.equal(findPath(grid, end, point(5.1, 0)), null);
  assert.equal(findPath(buildWalkGrid(mapOf()), start, end), null);
});

test('rotated offset floor parts retain holes and only objects below 1.2 metres block', () => {
  const slab = { ...floor, pos: [5, 0, 2], rot: 90, parts: [part(2, 1, 3), part(2, 1, -3)] };
  const boxes = [1.24, 1.25].map((y) => ({ kind: 'custom', pos: [0, y, 0], rot: 90, parts: [part(1, 1, 2)] }));
  const map = mapOf(slab, ...boxes, { id: folder.people.receptionist.block, kind: 'person', seated: true, pos: [0, 0, 0] });
  const obstacles = footprintsOf(map);
  assert.equal(obstacles.length, 2);
  assert.ok(Math.abs(obstacles[0].cz + 2) < 1e-8);
  assert.ok(obstacles[1].w >= 0.65, 'the placed figure also blocks the floor');
  const grid = buildWalkGrid(map);
  assert.equal(findPath(grid, point(5, -1), point(5, 5)), null);
  assert.deepEqual(findPath(grid, point(5, -1), point(5, -1)), [point(5, -1)]);
});

test('reception to the elevator on the office map stays on walkable cells', () => {
  const map = structuredClone(shipped);
  const grid = buildWalkGrid(map);
  const near = name => { const [x, , z] = floorOf(name); return snapToGrid(grid, point(x, z)); };
  const from = near('reception'), to = point(...folder.roof.elevator.landing);
  const started = performance.now();
  const route = findPath(grid, from, to);
  const elapsed = performance.now() - started;
  checkRoute(grid, route, from, to);
  console.log('Reception to the elevator:', route.length, 'points in', elapsed.toFixed(3), 'ms');
  const times = [], far = near('lounge');
  for (let i = 0; i < 51; i++) {
    const before = performance.now();
    const path = findPath(grid, far, to);
    times.push(performance.now() - before);
    assert.ok(path);
  }
  times.sort((a, b) => a - b);
  console.log('Office grid', grid.width, 'x', grid.height, 'cells. Lounge to the elevator (51 searches):',
    'median', times[25].toFixed(2), 'ms, p95', times[48].toFixed(2), 'ms');
});

test('string pulling cannot follow the shared edge of a blocked and a walkable cell', () => {
  const tiles = { ...floor, parts: [part(5, 3, 2.5, 1.5)] };
  const desk = { kind: 'desk', pos: [2.5, 0, 0.5], w: 1, d: 1 };
  const grid = buildWalkGrid(mapOf(tiles, desk), { cell: 1, radius: 0 });
  const a = point(0.5, 1), b = point(4.5, 1);
  checkRoute(grid, findPath(grid, a, b), a, b);
});

test('flight clears desks and low custom blocks but avoids walls, booths and tall custom blocks', () => {
  const crossesDirectly = (entry, isFlying) => {
    const grid = buildWalkGrid(mapOf(floor, entry), { isFlying });
    return findPath(grid, start, end)?.length === 2;
  };
  const desk = { kind: 'desk', pos: [0, 0, 0] };
  assert.equal(crossesDirectly(desk, false), false);
  assert.equal(crossesDirectly(desk, true), true);
  assert.equal(crossesDirectly(wall(6), false), false);
  assert.equal(crossesDirectly(wall(6), true), false);
  assert.equal(crossesDirectly({ kind: 'phoneBooth', pos: desk.pos }, true), false);
  const cabinet = { kind: 'custom', pos: [0, 1, 0], parts: [{ at: [0, 0.3, 0], size: [1, 1, 1] }] };
  assert.equal(crossesDirectly(cabinet, true), true);
  assert.equal(crossesDirectly({ ...cabinet, pos: [0, 1.01, 0], isPassable: true }, true), false);
});
