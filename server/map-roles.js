import { validateRole } from '../src/shared/map-ops.js';
import { PLAN_CHESS_BOARD, PLAN_SHRINE_RING } from '../src/scene/roof-zones.js';
import { chessStands } from '../src/scene/roof-chess.js';
import { shrineStand } from '../src/scene/roof-shrine.js';
import { onOffice } from '../src/shared/office.js';
import { furnitureOf, KITCHEN } from '../src/shared/furniture.js';
import { agentSeatsOf, placesOf } from '../src/shared/office-workers.js';
import { buildWalkGrid, buildWallGrid, crossesWall, findPath, objectFootprintOf } from '../src/shared/walk-grid.js';

// The kitchen has no map tag: it is found by its furniture, as the character rounds do.
const NOT_KITCHEN_FURNITURE = new Set(['wall', 'person', 'plant']);

const EDGE_GAP = 0.4;
const END_INSET = 0.2;

const footprintPoint = ({ cx, cz, cos, sin }, a, b) => ({
  x: cx + cos * a + sin * b, z: cz - sin * a + cos * b
});

function nearestFootprintPoint(rect, { x, z }) {
  const { cx, cz, cos, sin, w, d } = rect;
  const dx = x - cx, dz = z - cz;
  const a = Math.max(-w / 2, Math.min(w / 2, dx * cos - dz * sin));
  const b = Math.max(-d / 2, Math.min(d / 2, dx * sin + dz * cos));
  return footprintPoint(rect, a, b);
}

// Points just outside each side: the middle, the quarter points and the two ends (inset), for objects too big for the
// grid's snap to reach from the centre, or with the middle of a side blocked.
function sides(rect) {
  if (!rect) return [];
  const { w, d } = rect;
  const along = (half) => [0, half / 2, -half / 2, half - END_INSET, -(half - END_INSET)];
  const at = (a, b) => footprintPoint(rect, a, b);
  const u = w / 2 + EDGE_GAP, v = d / 2 + EDGE_GAP;
  return [
    ...along(d / 2).flatMap(t => [at(u, t), at(-u, t)]),
    ...along(w / 2).flatMap(t => [at(t, v), at(t, -v)])
  ];
}

// The origin can be outside the floor, beyond the grid's normal endpoint snap.
function nearOrigin({ cells, width, cell, minX, minZ }) {
  let nearest, best = Infinity;
  for (let i = 0; i < cells.length; i++) {
    if (!cells[i]) continue;
    const x = minX + (i % width + 0.5) * cell;
    const z = minZ + (Math.floor(i / width) + 0.5) * cell;
    const distance = x * x + z * z;
    if (distance < best) {
      nearest = { x, z };
      best = distance;
    }
  }
  return nearest;
}

// The seats of a map are derived once per edit (office-workers.js). A placed person or an invented one keeps the chair.
const PERSON_CLEARANCE = 1;
const derivedSeats = new WeakMap();

const STROLL = { least: 4, most: 14, tries: 200 };

/** A free, reachable spot a stroll away, for a map with no gathering tag; null on a floor too small for one. */
export function strollPoint(map, from, taken, random) {
  const { isOpen } = placesOf(map);
  for (let i = 0; i < STROLL.tries; i++) {
    const angle = random() * 2 * Math.PI, far = STROLL.least + random() * (STROLL.most - STROLL.least);
    const point = { x: from.x + Math.cos(angle) * far, z: from.z + Math.sin(angle) * far };
    if (isOpen(point) && taken.every(other => Math.hypot(other.x - point.x, other.z - point.z) >= PERSON_CLEARANCE)) return point;
  }
  return null;
}

function seatsOf(map, grid, from) {
  const key = map.zones;
  if (!derivedSeats.has(key)) {
    const seats = [];
    for (const seat of agentSeatsOf(map)) {
      const path = findPath(grid, from, seat.stand);
      if (path) seats.push({ ...seat, distance: path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - path[i].x, p.z - path[i].z), 0) });
    }
    derivedSeats.set(key, seats.sort((a, b) => a.distance - b.distance));
  }
  return derivedSeats.get(key);
}

/** Whether an agent may sit there: a tagged seat, or a chair free of the placed and the invented people. */
export const isAgentSeat = (map, id) => agentSeatsOf(map).some(({ chairId }) => chairId === id)
  || map.zones.some(({ blocks }) => blocks.some(block => block.id === id && block.role === 'seat'));

/** The shrine of an untagged map: in front of the monolith of the Santuario dei round. It comes from the office's roof, not from the map.
 * @type {{ x: number, z: number } | null} */
export let SHRINE_POINT = null;
/** Where the two players stand at the garden's chess board, or null without one.
 * @type {ReturnType<typeof chessStands> | null} */
export let CHESS_POINTS = null;
// Agents reach the roof by the elevator: without it the shrine and the board are out of reach, as if they were not there.
onOffice(({ roof: { elevator } }) => {
  SHRINE_POINT = elevator && PLAN_SHRINE_RING ? shrineStand(PLAN_SHRINE_RING) : null;
  CHESS_POINTS = elevator && PLAN_CHESS_BOARD ? chessStands(PLAN_CHESS_BOARD) : null;
});

/** Find a tagged approach or a temporary fallback without changing the map. */
export function resolveRole(map, role, occupiedIds = new Set(), idlePoint = undefined) {
  // Not a map tag: a pause asks for it, and the caller falls back to the gathering point.
  if (role !== 'kitchen') validateRole(role);
  const grid = buildWalkGrid(map);
  const origin = nearOrigin(grid);
  if (!origin) return { role };
  let wallGrid;

  function closest(tag, from) {
    const kitchen = tag === 'kitchen' ? furnitureOf(map.zones.flatMap(({ blocks }) => blocks).filter(({ kind }) => !NOT_KITCHEN_FURNITURE.has(kind)), KITCHEN) : [];
    const matches = block => tag === 'kitchen' ? kitchen.includes(block) : block.role === tag && !(tag === 'seat' && occupiedIds.has(block.id));
    let place, best = Infinity;
    for (const { blocks } of map.zones) {
      for (const block of blocks) {
        const { id, pos } = block;
        if (!matches(block)) continue;
        const rect = objectFootprintOf(block);
        const centrePoint = { x: pos[0], z: pos[2] };
        const approach = target => {
          const path = findPath(grid, from, target);
          if (!path) return null;
          const stand = path.at(-1);
          const contact = rect ? nearestFootprintPoint(rect, stand) : centrePoint;
          wallGrid ??= buildWallGrid(map);
          return crossesWall(wallGrid, stand, contact) ? null : path;
        };
        const centre = approach(centrePoint);
        for (const path of centre ? [centre] : sides(rect).map(approach)) {
          if (!path) continue;
          let distance = 0;
          for (let i = 1; i < path.length; i++) {
            distance += Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
          }
          if (distance < best) {
            place = { role: tag, objectId: id, point: path.at(-1) };
            best = distance;
          }
        }
      }
    }
    return place;
  }

  const entry = closest('entry', origin) ?? { role: 'entry', point: origin };
  if (role === 'entry') return entry;
  const tagged = closest(role, idlePoint ?? entry.point);
  if (tagged) return tagged;
  // No block carries a seat tag: sit at a chair of a free desk, the nearest to the entry first. `sit` ends the walk on the chair.
  if (role === 'seat' && !map.zones.some(({ blocks }) => blocks.some(block => block.role === 'seat'))) {
    const seat = seatsOf(map, grid, entry.point).find(({ chairId }) => !occupiedIds.has(chairId));
    if (seat) return { role, objectId: seat.chairId, point: seat.stand, sit: { x: seat.x, z: seat.z, isSeat: true } };
  }
  if (role === 'shrine' && SHRINE_POINT) return { role, point: SHRINE_POINT };
  if (role === 'board' || role === 'kitchen') return { role };
  return { role, point: role === 'quiet' && idlePoint ? idlePoint : entry.point };
}
