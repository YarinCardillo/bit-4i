import { FIGURE_HALF_WIDTH, FIGURE_PERSON_RADIUS } from './agent-look.js';
import { KINDS } from './kinds-schema.js';
import { distanceToFootprint, personObstacles } from './figure-footprints.js';
import { floorRects, rectBounds, worldRect } from './floor-footprints.js';

const HEADROOM = 1.2;
const FLIGHT_CLEARANCE = 1.8;
const SNAP_DISTANCE = 1;
const WALL_CHECK_METRES = 0.05;
const STEPS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]];

/** An object's ground projection, including elevated and passable geometry. */
export function objectFootprintOf(entry) {
  const local = entry.isFloor ? null : KINDS[entry.kind].footprint(entry);
  return local && worldRect(entry, local);
}

function blocksFlight(entry) {
  if (entry.kind === 'wall' || entry.kind === 'phoneBooth') return true;
  return entry.kind === 'custom' && entry.parts.some(({ at, size }) =>
    entry.pos[1] + at[1] + Math.abs(size[1]) / 2 > FLIGHT_CLEARANCE);
}

/** World-space obstacle rectangles for walking or flying. */
export function footprintsOf(map, { isFlying = false, people = true } = {}) {
  const rectangles = [];
  for (const { blocks } of map.zones) {
    for (const entry of blocks) {
      if (entry.kind === 'person' || entry.isFloor || (isFlying ? !blocksFlight(entry) : entry.isPassable)) continue;
      const local = KINDS[entry.kind].footprint(entry);
      if (local && (isFlying || entry.pos[1] + local.minY < HEADROOM)) rectangles.push(worldRect(entry, local));
    }
  }
  if (people && !isFlying) rectangles.push(...personObstacles(map).filter(person => person.bottom < HEADROOM));
  return rectangles;
}

function paint(grid, rect, value, padding = 0) {
  const box = rectBounds(rect);
  const { width, height, minX, minZ, cell, cells } = grid;
  const startX = Math.max(0, Math.floor((box.left - padding - minX) / cell));
  const endX = Math.min(width - 1, Math.floor((box.right + padding - minX) / cell));
  const startZ = Math.max(0, Math.floor((box.back - padding - minZ) / cell));
  const endZ = Math.min(height - 1, Math.floor((box.front + padding - minZ) / cell));
  for (let z = startZ; z <= endZ; z++) {
    const worldZ = minZ + (z + 0.5) * cell;
    for (let x = startX; x <= endX; x++) {
      if (distanceToFootprint(rect, minX + (x + 0.5) * cell, worldZ) <= padding * padding) cells[z * width + x] = value;
    }
  }
}

/** Rasterises individual floor parts and radius-expanded obstacles into row-major XZ cells. */
export function buildWalkGrid(map, { cell = 0.1, radius = FIGURE_HALF_WIDTH, personRadius = Math.max(radius, FIGURE_PERSON_RADIUS),
  isFlying = false, personFloor = isFlying ? Infinity : 0, floors = floorRects(map), obstacles = [] } = {}) {
  if (!Number.isFinite(cell) || cell <= 0) throw new RangeError('cell must be positive and finite');
  if (!Number.isFinite(radius) || radius < 0) throw new RangeError('radius must be non-negative and finite');
  if (!Number.isFinite(personRadius) || personRadius < 0) throw new RangeError('personRadius must be non-negative and finite');
  const { left: minX, right, back: minZ, front } = floors.reduce((union, rect) => {
    const box = rectBounds(rect);
    return { left: Math.min(union.left, box.left), right: Math.max(union.right, box.right),
      back: Math.min(union.back, box.back), front: Math.max(union.front, box.front) };
  }, floors.length ? rectBounds(floors[0]) : { left: 0, right: 0, back: 0, front: 0 });
  const width = Math.ceil((right - minX) / cell), height = Math.ceil((front - minZ) / cell);
  const grid = { width, height, minX, minZ, cell, cells: new Uint8Array(width * height) };
  for (const floor of floors) paint(grid, floor, 1);
  for (const rect of [...footprintsOf(map, { isFlying, people: false }), ...obstacles]) {
    paint(grid, { ...rect, w: rect.w + 2 * radius, d: rect.d + 2 * radius }, 0);
  }
  // A route may cross anywhere inside an open cell, including its corners.
  for (const person of personObstacles(map)) {
    if (person.top > personFloor && (isFlying || person.bottom < HEADROOM)) paint(grid, person, 0, personRadius + cell * Math.SQRT1_2);
  }
  return grid;
}

/** Reserve the occupied discs on a temporary copy of a walking grid. */
export function withoutOccupied(grid, circles, radius) {
  const copy = { ...grid, cells: grid.cells.slice() };
  for (const { x, z, radius: otherRadius } of circles) {
    paint(copy, { cx: x, cz: z, w: 0, d: 0, cos: 1, sin: 0 }, 0, radius + otherRadius + grid.cell * Math.SQRT1_2);
  }
  return copy;
}

/** Rasterises the walls alone, without expanding them or treating off-floor cells as walls. */
export function buildWallGrid(map) {
  const walls = { ...map, zones: map.zones.map(z => ({ ...z, blocks: z.blocks.filter(b => b.isFloor || b.kind === 'wall') })) };
  const floors = { ...map, zones: map.zones.map(z => ({ ...z, blocks: z.blocks.filter(b => b.isFloor) })) };
  const wallGrid = buildWalkGrid(walls, { radius: 0 });
  const floorGrid = buildWalkGrid(floors, { radius: 0 });
  floorGrid.cells.forEach((onFloor, i) => { if (!onFloor) wallGrid.cells[i] = 1; });
  return wallGrid;
}

/** Returns the index of the cell containing the point, or -1 outside the grid. */
export function cellOf(grid, x, z) {
  const col = Math.floor((x - grid.minX) / grid.cell), row = Math.floor((z - grid.minZ) / grid.cell);
  return col >= 0 && row >= 0 && col < grid.width && row < grid.height ? row * grid.width + col : -1;
}

/** Checks a straight approach for walls, allowing it to start inside its own wall cell. */
export function crossesWall(wallGrid, from, to) {
  const own = cellOf(wallGrid, from.x, from.z);
  const dx = to.x - from.x, dz = to.z - from.z;
  const steps = Math.ceil(Math.hypot(dx, dz) / WALL_CHECK_METRES);
  for (let k = 1; k <= steps; k++) {
    const id = cellOf(wallGrid, from.x + dx * k / steps, from.z + dz * k / steps);
    if (id >= 0 && id !== own && wallGrid.cells[id] === 0) return true;
  }
  return false;
}

function isOpen(grid, x, z) {
  return x >= 0 && z >= 0 && x < grid.width && z < grid.height && grid.cells[z * grid.width + x] === 1;
}

function centre({ width, minX, minZ, cell }, id) {
  return { x: minX + (id % width + 0.5) * cell, z: minZ + (Math.floor(id / width) + 0.5) * cell };
}

function endpoint(grid, point) {
  const { minX, minZ, cell, width, height } = grid;
  const col = Math.floor((point.x - minX) / cell), row = Math.floor((point.z - minZ) / cell);
  if (isOpen(grid, col, row)) return { id: row * width + col, point };
  const reach = Math.ceil(SNAP_DISTANCE / cell);
  let nearest = null, best = SNAP_DISTANCE ** 2;
  for (let z = Math.max(0, row - reach); z <= Math.min(height - 1, row + reach); z++) {
    for (let x = Math.max(0, col - reach); x <= Math.min(width - 1, col + reach); x++) {
      if (!grid.cells[z * width + x]) continue;
      const id = z * width + x, candidate = centre(grid, id);
      const distance = (candidate.x - point.x) ** 2 + (candidate.z - point.z) ** 2;
      if (distance <= best) { best = distance; nearest = { id, point: candidate }; }
    }
  }
  return nearest;
}

/** Keep an open point or snap to the nearest open cell within one metre. */
export function snapToGrid(grid, point) {
  return endpoint(grid, point)?.point ?? null;
}

// Traverse grid boundaries in segment order. At a corner both side cells must be clear.
/** Whether the straight line between two points stays on open cells. */
export function hasClearWay(grid, a, b) {
  const ax = (a.x - grid.minX) / grid.cell, az = (a.z - grid.minZ) / grid.cell;
  const bx = (b.x - grid.minX) / grid.cell, bz = (b.z - grid.minZ) / grid.cell;
  let x = Math.floor(ax), z = Math.floor(az);
  const endX = Math.floor(bx), endZ = Math.floor(bz);
  const dx = bx - ax, dz = bz - az, sx = Math.sign(dx), sz = Math.sign(dz);
  const onXEdge = dx === 0 && Number.isInteger(ax);
  const onZEdge = dz === 0 && Number.isInteger(az);
  while (true) {
    if (onXEdge && !isOpen(grid, x - 1, z)) return false;
    if (onZEdge && !isOpen(grid, x, z - 1)) return false;
    if (x === endX && z === endZ) return true;
    const tx = x === endX ? Infinity : (x + (sx > 0 ? 1 : 0) - ax) / dx;
    const tz = z === endZ ? Infinity : (z + (sz > 0 ? 1 : 0) - az) / dz;
    if (Math.abs(tx - tz) < 1e-12) {
      if (!isOpen(grid, x + sx, z) || !isOpen(grid, x, z + sz)) return false;
      x += sx;
      z += sz;
    } else if (tx < tz) x += sx;
    else z += sz;
    if (!isOpen(grid, x, z)) return false;
  }
}

class Frontier {
  #heap = [];

  get size() { return this.#heap.length; }

  push(node) {
    const heap = this.#heap;
    let i = heap.length;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (heap[parent].priority <= node.priority) break;
      heap[i] = heap[parent];
      i = parent;
    }
    heap[i] = node;
  }

  pop() {
    const heap = this.#heap;
    const first = heap[0], last = heap.pop();
    if (!heap.length) return first;
    let i = 0;
    while (2 * i + 1 < heap.length) {
      let child = 2 * i + 1;
      if (child + 1 < heap.length && heap[child + 1].priority < heap[child].priority) child++;
      if (last.priority <= heap[child].priority) break;
      heap[i] = heap[child];
      i = child;
    }
    heap[i] = last;
    return first;
  }
}

function search(grid, start, goal) {
  const { width, cells } = grid;
  const gx = goal % width, gz = Math.floor(goal / width);
  const parent = new Int32Array(cells.length), cost = new Float64Array(cells.length).fill(Infinity);
  const frontier = new Frontier();
  cost[start] = 0;
  frontier.push({ id: start, distance: 0, priority: 0 });
  while (frontier.size) {
    const { id, distance } = frontier.pop();
    if (id === goal) return parent;
    if (cost[id] < distance) continue;
    const x = id % width, z = Math.floor(id / width);
    for (const [dx, dz] of STEPS) {
      const nx = x + dx, nz = z + dz, diagonal = dx !== 0 && dz !== 0;
      if (!isOpen(grid, nx, nz)) continue;
      if (diagonal && !(isOpen(grid, nx, z) && isOpen(grid, x, nz))) continue;
      const next = nz * width + nx, length = distance + (diagonal ? Math.SQRT2 : 1);
      if (length >= cost[next]) continue;
      cost[next] = length;
      parent[next] = id;
      const hx = Math.abs(nx - gx), hz = Math.abs(nz - gz);
      const estimate = Math.max(hx, hz) + (Math.SQRT2 - 1) * Math.min(hx, hz);
      frontier.push({ id: next, distance: length, priority: length + estimate });
    }
  }
  return null;
}

/** Finds a smoothed route between world { x, z } points, or null if disconnected. */
export function findPath(grid, from, to) {
  const start = endpoint(grid, from), goal = endpoint(grid, to);
  if (!start || !goal) return null;
  if (start.point.x === goal.point.x && start.point.z === goal.point.z) return [start.point];
  if (hasClearWay(grid, start.point, goal.point)) return [start.point, goal.point];
  const parent = search(grid, start.id, goal.id);
  if (!parent) return null;
  const points = [goal.point];
  for (let id = goal.id; id !== start.id; id = parent[id]) points.push(centre(grid, id));
  points.push(centre(grid, start.id), start.point);
  points.reverse();
  const route = [start.point];
  for (let i = 2; i < points.length; i++) {
    if (!hasClearWay(grid, route.at(-1), points[i])) route.push(points[i - 1]);
  }
  route.push(goal.point);
  return route;
}
