// The tour route read at load: points on occupied cells move to the nearest free cell reachable
// from the rest of the route (a free cell cut off from it counts as occupied), and each leg follows the walk grid's own paths. The stored map is
// never rewritten; the walk grid is the one the walkers use (0.4 m passage, see walk-grid.js).
import { buildWalkGrid, buildWallGrid, cellOf, crossesWall, findPath } from './walk-grid.js';
import { roomRegions } from './room-regions.js';

const STEP_METRES = 0.2; // legs are resampled so the spline cannot cut a corner
const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const isFree = (grid, x, z) => { const id = cellOf(grid, x, z); return id >= 0 && grid.cells[id] === 1; };

const MARGIN_ROOM_METRES = 0.3;

function roomLabels(map) {
  const { grid, labels } = roomRegions(map);
  // A point on a wall or door margin belongs to the room of the nearest room cell within 0.3 m of the point itself.
  return (x, z) => {
    const id = cellOf(grid, x, z);
    if (id < 0) return 0;
    if (labels[id]) return labels[id];
    const col = id % grid.width, row = Math.floor(id / grid.width), reach = Math.ceil(MARGIN_ROOM_METRES / grid.cell);
    let label = 0, best = MARGIN_ROOM_METRES ** 2;
    for (let r = Math.max(0, row - reach); r <= Math.min(grid.height - 1, row + reach); r++) {
      for (let c = Math.max(0, col - reach); c <= Math.min(grid.width - 1, col + reach); c++) {
        const d = (grid.minX + (c + 0.5) * grid.cell - x) ** 2 + (grid.minZ + (r + 0.5) * grid.cell - z) ** 2;
        if (labels[r * grid.width + c] && d <= best) { best = d; label = labels[r * grid.width + c]; }
      }
    }
    return label;
  };
}

/** The cell of the point, or the free cell nearest to it in the point's own room (-1 if none). */
function anchorCell(grid, at, roomAt) {
  const px = at[0], pz = at[2];
  const own = cellOf(grid, px, pz);
  if (own >= 0 && grid.cells[own]) return own;
  const room = roomAt(px, pz);
  let best = -1, bestDistance = Infinity;
  for (let id = 0; id < grid.cells.length; id++) {
    if (!grid.cells[id]) continue;
    const x = grid.minX + (id % grid.width + 0.5) * grid.cell, z = grid.minZ + (Math.floor(id / grid.width) + 0.5) * grid.cell;
    const d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < bestDistance && (!room || roomAt(x, z) === room)) { bestDistance = d; best = id; }
  }
  return best;
}

/** The free cells connected to the most route points: the area the rest of the route lives in. */
function mainArea(grid, anchors) {
  const seen = new Uint8Array(grid.cells.length);
  let best = { cells: [], count: 0 };
  for (const start of anchors) {
    if (start < 0 || seen[start]) continue;
    const cells = [start];
    seen[start] = 1;
    for (let head = 0; head < cells.length; head++) {
      const col = cells[head] % grid.width, row = Math.floor(cells[head] / grid.width);
      for (const [dc, dr] of NEIGHBOURS) {
        const c = col + dc, r = row + dr;
        if (c < 0 || r < 0 || c >= grid.width || r >= grid.height) continue;
        const id = r * grid.width + c;
        if (seen[id] || !grid.cells[id]) continue;
        seen[id] = 1;
        cells.push(id);
      }
    }
    const inside = new Set(cells);
    const count = anchors.filter(id => inside.has(id)).length;
    if (count > best.count) best = { cells, count };
  }
  return best.cells;
}

const clock = (seconds) => {
  const whole = Math.floor(seconds / 60), rest = seconds - whole * 60;
  return `${String(whole).padStart(2, '0')}:${String(+rest.toFixed(3)).padStart(2, '0')}`;
};
const secondsOf = (t) => { const [m, s] = t.split(':').map(Number); return m * 60 + s; };

function resample(path) {
  const out = [path[0]];
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1], b = path[i];
    const parts = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / STEP_METRES);
    for (let k = 1; k <= parts; k++) out.push({ x: a.x + (b.x - a.x) * k / parts, z: a.z + (b.z - a.z) * k / parts });
  }
  return out;
}

/**
 * @param {any} map
 * @param {{ t: string, at: number[] }[]} trail
 * @returns {{ trail: { t: string, at: number[], isBreak?: boolean }[], moved: { index: number, from: number[], to: number[], shiftCm: number }[], unmoved: { index: number, at: number[] }[], canStand: (x: number, z: number) => boolean, roomAt: (x: number, z: number) => number, isReachable: (x: number, z: number) => boolean }}
 */
export function routeOnFreeCells(map, trail) {
  // This is a replay of recorded footsteps. People affect live figures and the
  // walk-grid overlay, but do not move the markings in the tour.
  const grid = buildWalkGrid(map, { personFloor: Infinity });
  const canStand = (x, z) => isFree(grid, x, z);
  // No walkable cell, or no waypoints: nothing to draw.
  if (!trail.length || !grid.cells.includes(1)) return { trail: [], moved: [], unmoved: [], canStand, roomAt: () => 0, isReachable: () => false };
  const roomAt = roomLabels(map);
  const wallGrid = buildWallGrid(map);
  const reachable = mainArea(grid, trail.map(w => anchorCell(grid, w.at, roomAt)));
  const isInside = new Set(reachable);
  const isReachable = (x, z) => isInside.has(cellOf(grid, x, z));

  const moved = [], unmoved = [];
  const placed = trail.map((w, index) => {
    const from = { x: w.at[0], z: w.at[2] };
    if (isInside.has(cellOf(grid, from.x, from.z))) return w;
    // Only a cell in the point's own room and in straight reach without a wall: a stop never lands across a wall or door.
    const room = roomAt(w.at[0], w.at[2]);
    let best = -1, bestDistance = Infinity;
    for (const id of reachable) {
      const x = grid.minX + (id % grid.width + 0.5) * grid.cell, z = grid.minZ + (Math.floor(id / grid.width) + 0.5) * grid.cell;
      const d = (x - w.at[0]) ** 2 + (z - w.at[2]) ** 2;
      if (d >= bestDistance || (room && roomAt(x, z) !== room) || crossesWall(wallGrid, from, { x, z })) continue;
      bestDistance = d;
      best = id;
    }
    if (best < 0) { unmoved.push({ index, at: [w.at[0], w.at[2]] }); return w; }
    const at = [grid.minX + (best % grid.width + 0.5) * grid.cell, w.at[1], grid.minZ + (Math.floor(best / grid.width) + 0.5) * grid.cell];
    moved.push({ index, from: [w.at[0], w.at[2]], to: [at[0], at[2]], shiftCm: Math.round(Math.sqrt(bestDistance) * 100) });
    return { ...w, at };
  });

  // Each leg follows the grid path; the extra points share the leg's time by distance.
  /** @type {{ t: string, at: number[], isBreak?: boolean }[]} */
  const routed = [placed[0]];
  for (let i = 1; i < placed.length; i++) {
    const a = placed[i - 1], b = placed[i];
    if (!isReachable(a.at[0], a.at[2]) || !isReachable(b.at[0], b.at[2])) {
      routed.push({ ...b, isBreak: true });
      continue;
    }
    const path = findPath(grid, { x: a.at[0], z: a.at[2] }, { x: b.at[0], z: b.at[2] });
    const inner = path ? resample(path).slice(1, -1) : [];
    const lengths = [a, ...inner.map(p => ({ at: [p.x, 0, p.z] })), b].map((p, k, all) => k ? Math.hypot(p.at[0] - all[k - 1].at[0], p.at[2] - all[k - 1].at[2]) : 0);
    const total = lengths.reduce((s, v) => s + v, 0) || 1;
    let run = 0;
    inner.forEach((p, k) => {
      run += lengths[k + 1];
      routed.push({ t: clock(secondsOf(a.t) + (secondsOf(b.t) - secondsOf(a.t)) * run / total), at: [p.x, a.at[1], p.z] });
    });
    // No walkable path: the drawn trail breaks here instead of joining the two points with a straight line.
    routed.push(path ? b : { ...b, isBreak: true });
  }
  return { trail: routed, moved, unmoved, canStand, roomAt, isReachable };
}
