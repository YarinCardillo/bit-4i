// Where agents can be, read from the map data alone: free seats, open floor, a place for two to
// talk and one to eat. Nothing here knows a room by name or position.
import { FIGURE_PERSON_RADIUS } from './agent-look.js';
import { clearsPeople, personObstacles } from './figure-footprints.js';
import { COFFEE, furnitureOf, KITCHEN } from './furniture.js';
import { DESK_TOP, KINDS } from './kinds-schema.js';
import { buildWalkGrid, findPath, snapToGrid, withoutOccupied } from './walk-grid.js';

const DESK_REACH = 0.75;
const SCREEN_REACH = 1.1;
const STAND_REACH = 1;
const PAIR_HALF_GAP = FIGURE_PERSON_RADIUS + 0.05;
// Two who talk face each other, opened a little to the camera so that both faces show.
const FACING_ANGLE = Math.PI / 2 - 0.6;
const PACE_LENGTH = 1.6;
const REST_EVERY = 9;
const WANDER = { every: 1.8, aside: 0.45 };
const STROLL = { least: 4, most: 14, tries: 60 };
// Whatever stands this far in front of a figure, towards the camera, can hide it.
const SIGHT_STEPS = [0.4, 0.8, 1.2, 1.6];
const HIDDEN_COST = 3;
// A pair that talks needs open floor: each closed point on two rings around it costs this much, and
// so does a door nearby. Costs are metres of extra walk.
const CRAMPED = { radii: [1, 1.8], directions: 8, cost: 0.35 };
const DOORWAY = { metres: 1.5, cost: 4 };
// The space a pair keeps, from its middle: to each side, behind, and in front as the camera sees it.
const PAIR_SPACE = { side: 0.95, behind: 0.35, front: 1.5 };

const ARC_STEP = 0.35; // radians between the points of the arc a blocked meeting walker takes round its partner

const distance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const along = (p, direction, length) => ({ x: p.x + direction.x * length, z: p.z + direction.z * length });
const pointOf = ({ pos }) => ({ x: pos[0], z: pos[2] });

function isOpen({ width, height, minX, minZ, cell, cells }, { x, z }) {
  const col = Math.floor((x - minX) / cell), row = Math.floor((z - minZ) / cell);
  return col >= 0 && row >= 0 && col < width && row < height && cells[row * width + col] === 1;
}

function isLineOpen(grid, a, b) {
  const steps = Math.ceil(distance(a, b) / (grid.cell / 2));
  for (let i = 0; i <= steps; i++) {
    const t = steps ? i / steps : 0;
    if (!isOpen(grid, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false;
  }
  return true;
}

// Keep the floor connected to a given point, or the largest connected floor if there is no point.
function keepConnectedArea(grid, start = null) {
  const { width, height, cells, minX, minZ, cell } = grid;
  const area = new Int32Array(cells.length);
  let largest = 0, most = 0, count = 0;
  const startId = start ? Math.floor((start.z - minZ) / cell) * width + Math.floor((start.x - minX) / cell) : 0;
  const end = start ? startId + 1 : cells.length;
  for (let first = startId; first < end; first++) {
    if (!cells[first] || area[first]) continue;
    const stack = [first];
    area[first] = ++count;
    let size = 0;
    while (stack.length) {
      const id = stack.pop(), x = id % width, z = Math.floor(id / width);
      size++;
      for (const [next, isInside] of /** @type {[number, boolean][]} */ ([[id - 1, x > 0], [id + 1, x < width - 1], [id - width, z > 0], [id + width, z < height - 1]])) {
        if (!isInside || !cells[next] || area[next]) continue;
        area[next] = count;
        stack.push(next);
      }
    }
    if (size > most) { most = size; largest = count; }
  }
  for (let id = 0; id < cells.length; id++) if (area[id] !== largest) cells[id] = 0;
  return grid;
}

/** The point a share of the way along a path, and the index of the path point after it. */
export function pointAlong(path, share) {
  const lengths = path.slice(1).map((point, i) => distance(path[i], point));
  let left = lengths.reduce((sum, length) => sum + length, 0) * share;
  for (const [i, length] of lengths.entries()) {
    if (left <= length) {
      const t = length ? left / length : 0, a = path[i], b = path[i + 1];
      return { point: { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }, next: i + 1 };
    }
    left -= length;
  }
  return { point: path.at(-1), next: path.length };
}

/** The same walk with a stop about every nine metres, and at least one when it is a stroll. */
export function withStops(path, isStroll) {
  const length = path.slice(1).reduce((sum, point, i) => sum + distance(path[i], point), 0);
  const count = Math.max(isStroll ? 1 : 0, Math.ceil(length / REST_EVERY) - 1);
  const out = [...path];
  for (let i = count; i > 0; i--) {
    const { point, next } = pointAlong(path, i / (count + 1));
    out.splice(next, 0, { ...point, isStop: true });
  }
  return out;
}

/** The same walk drifting a little from side to side, wherever the floor leaves room for it. */
export function wanderAlong(grid, path) {
  const out = [path[0]];
  let side = 1;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1], to = path[i], length = distance(from, to);
    const ahead = { x: (to.x - from.x) / length, z: (to.z - from.z) / length };
    for (let at = WANDER.every; at < length - WANDER.every / 2; at += WANDER.every) {
      const aside = along(along(from, ahead, at), { x: ahead.z, z: -ahead.x }, side * WANDER.aside);
      if (!isLineOpen(grid, out.at(-1), aside) || !isLineOpen(grid, aside, to)) continue;
      out.push(aside);
      side = -side;
    }
    out.push(to);
  }
  return out;
}

/** True when a world point lies on the block's footprint. */
export function isOver(entry, point) {
  const { w, d, cx, cz } = KINDS[entry.kind].footprint(entry);
  const angle = (entry.rot ?? 0) * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle);
  const dx = point.x - entry.pos[0], dz = point.z - entry.pos[2];
  return Math.abs(dx * cos - dz * sin - cx) <= w / 2 && Math.abs(dx * sin + dz * cos - cz) <= d / 2;
}

/**
 * @param {any} map
 * @param {{ x: number, z: number }} viewFrom the direction from the floor to the fixed camera
 */
export function createAgentPlaces(map, viewFrom) {
  const grid = keepConnectedArea(buildWalkGrid(map));
  const walls = buildWalkGrid(map, { isFlying: true, radius: 0 });
  const blocks = map.zones.flatMap(zone => zone.blocks);
  const ofKind = (...kinds) => blocks.filter(({ kind }) => kinds.includes(kind));
  const people = personObstacles(map);
  const length = Math.hypot(viewFrom.x, viewFrom.z);
  const toCamera = { x: viewFrom.x / length, z: viewFrom.z / length };
  const screenRight = { x: toCamera.z, z: -toCamera.x };
  const viewHeading = Math.atan2(toCamera.x, toCamera.z);

  const doors = blocks.filter(({ isPassable, pos }) => isPassable && pos[1] < DESK_TOP).map(pointOf); // what stands on a desk is no door
  let pairs = []; // the spots of the meetings under way
  let open = grid; // the floor without the space those pairs keep

  function floorWithout(kept, front) {
    if (!kept.length) return grid;
    const cells = grid.cells.slice(), reach = Math.hypot(PAIR_SPACE.side, front);
    for (const [a, b] of kept) {
      const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
      const columnOf = value => Math.floor((value - grid.minX) / grid.cell), rowOf = value => Math.floor((value - grid.minZ) / grid.cell);
      for (let row = Math.max(0, rowOf(z - reach)); row <= Math.min(grid.height - 1, rowOf(z + reach)); row++) {
        for (let col = Math.max(0, columnOf(x - reach)); col <= Math.min(grid.width - 1, columnOf(x + reach)); col++) {
          const dx = grid.minX + (col + 0.5) * grid.cell - x, dz = grid.minZ + (row + 0.5) * grid.cell - z;
          const side = dx * screenRight.x + dz * screenRight.z, near = dx * toCamera.x + dz * toCamera.z;
          if (Math.abs(side) <= PAIR_SPACE.side && near >= -PAIR_SPACE.behind && near <= front) cells[row * grid.width + col] = 0;
        }
      }
    }
    return { ...grid, cells };
  }

  const isFree = (point, taken) => isOpen(open, point)
    && taken.every(other => distance(other, point) >= 2 * FIGURE_PERSON_RADIUS);
  const hiddenBy = (point, taken) => SIGHT_STEPS.filter(step => !isFree(along(point, toCamera, step), taken)).length;

  function crampedCost(point) {
    let closed = 0;
    for (const radius of CRAMPED.radii) {
      for (let i = 0; i < CRAMPED.directions; i++) {
        const angle = i * 2 * Math.PI / CRAMPED.directions;
        if (!isOpen(grid, along(point, { x: Math.sin(angle), z: Math.cos(angle) }, radius))) closed++;
      }
    }
    return closed * CRAMPED.cost + (doors.some(door => distance(door, point) < DOORWAY.metres) ? DOORWAY.cost : 0);
  }

  /** The open point with the lowest cost, or null; cost gets the best so far, to give up early. */
  function cheapest(cost, floor = grid) {
    let best = Infinity, found = null;
    for (let row = 0; row < grid.height; row += 2) {
      for (let col = 0; col < grid.width; col += 2) {
        if (!floor.cells[row * grid.width + col]) continue;
        const point = { x: grid.minX + (col + 0.5) * grid.cell, z: grid.minZ + (row + 0.5) * grid.cell };
        const value = cost(point, best);
        if (value < best) { best = value; found = point; }
      }
    }
    return found;
  }

  const nearestOpen = point => (isOpen(grid, point) ? point : cheapest(other => distance(other, point)) ?? point);

  /** Open floor near a point, away from everybody and, when possible, in sight of the camera. */
  function standNear(point, taken, accepts = null) {
    const spot = cheapest((other, best) => {
      const far = distance(other, point);
      return far >= best || !isFree(other, taken) || (accepts && !accepts(other)) ? Infinity : far + hiddenBy(other, taken);
    });
    return !spot && accepts ? null : { ...(spot ?? nearestOpen(point)), heading: viewHeading };
  }

  function seatOf(chair, desks, screens) {
    const at = pointOf(chair), heading = (chair.rot ?? 0) * Math.PI / 180;
    if (!clearsPeople(people, at, FIGURE_PERSON_RADIUS)) return null;
    const front = along(at, { x: Math.sin(heading), z: Math.cos(heading) }, DESK_REACH);
    const desk = desks.find(entry => isOver(entry, front));
    if (!desk) return null;
    // Getting up never crosses a wall.
    const stand = cheapest((point, best) => {
      const far = distance(point, at);
      if (far >= best || far > STAND_REACH || !isLineOpen(walls, at, point)) return Infinity;
      // The chair is off the walk grid. The short seat-to-floor step still needs clearance.
      const steps = Math.max(1, Math.ceil(far / (grid.cell / 2)));
      const direction = { x: (point.x - at.x) / steps, z: (point.z - at.z) / steps };
      for (let i = 0; i <= steps; i++) {
        if (!clearsPeople(people, along(at, direction, i), FIGURE_PERSON_RADIUS + grid.cell / 4)) return Infinity;
      }
      return far;
    });
    if (!stand) return null;
    const hasScreen = screens.some(screen => isOver(desk, screen) && distance(screen, at) <= SCREEN_REACH + DESK_REACH / 2);
    // The id holds the place, so a chair that is moved is a different seat.
    return { id: [chair.id, ...chair.pos, chair.rot].join(), chairId: chair.id, ...at, heading, stand, use: hasScreen ? 'code' : 'clients' };
  }

  const desks = ofKind('desk'), screens = ofKind('monitor', 'laptop').map(pointOf);
  const seats = ofKind('chair').map(chair => seatOf(chair, desks, screens)).filter(Boolean);

  /** A free spot a stroll away, or anywhere on the floor for who comes from nowhere (`from` null). */
  function stroll(from, taken, random) {
    for (let i = 0; i < STROLL.tries; i++) {
      const point = { x: grid.minX + random() * grid.width * grid.cell, z: grid.minZ + random() * grid.height * grid.cell };
      const far = from ? distance(point, from) : STROLL.least;
      if (far >= STROLL.least && far <= STROLL.most && isFree(point, taken) && !hiddenBy(point, taken)) return { ...point, heading: viewHeading };
    }
    return standNear(from ?? { x: grid.minX + grid.width * grid.cell / 2, z: grid.minZ + grid.height * grid.cell / 2 }, taken);
  }

  return {
    seats,
    stroll,
    standNear,
    nearestOpen,
    wander: path => wanderAlong(grid, path),

    /** Keeps everybody else out of the space of these pairs: [spot, spot][]. */
    reserve(next) {
      pairs = next;
      open = floorWithout(pairs, PAIR_SPACE.front);
    },

    /** True when a walk crosses the space of a pair other than its own. */
    isCrossing(path, own) {
      const others = pairs.filter(pair => pair !== own);
      if (!others.length) return false;
      const floor = floorWithout(others, PAIR_SPACE.front);
      return path.slice(1).some((point, i) => !isLineOpen(floor, path[i], point) && isLineOpen(grid, path[i], point));
    },

    isOpen: point => isOpen(open, point),

    /** The points round `partner` from `from` to `goal` at the goal's distance, or null when one is off the walk grid. */
    arcAround(partner, from, goal) {
      const radius = distance(goal, partner);
      const start = Math.atan2(from.z - partner.z, from.x - partner.x), end = Math.atan2(goal.z - partner.z, goal.x - partner.x);
      const turn = Math.atan2(Math.sin(end - start), Math.cos(end - start));
      const count = Math.max(1, Math.ceil(Math.abs(turn) / ARC_STEP));
      const arc = Array.from({ length: count - 1 }, (_, i) => {
        const angle = start + turn * (i + 1) / count;
        return { x: partner.x + Math.cos(angle) * radius, z: partner.z + Math.sin(angle) * radius };
      });
      return arc.every(point => isOpen(grid, point)) ? arc : null;
    },

    /**
     * The walk between two points, always possible: whoever is off the floor first steps onto it.
     * It goes around the pairs that talk; where there is no room, in front of them, then through.
     */
    route(from, to, own) {
      const start = nearestOpen(from), end = nearestOpen(to);
      const others = pairs.filter(pair => pair !== own);
      for (const front of others.length ? [PAIR_SPACE.front, PAIR_SPACE.behind] : []) {
        const floor = floorWithout(others, front);
        const path = isOpen(floor, end) && findPath(floor, start, end);
        if (path) return path;
      }
      return findPath(grid, start, end) ?? [start, end];
    },

    /** Replan when a figure blocks the next step. A meal can move to another reachable spot. */
    detour(from, goal, occupied, mealTaken) {
      const floor = withoutOccupied(grid, occupied, FIGURE_PERSON_RADIUS);
      const end = goal.stand ?? goal;
      const path = findPath(floor, from, end);
      if (path && distance(path.at(-1), end) === 0) return { goal, path };
      if (!mealTaken) return null;
      const start = snapToGrid(floor, from);
      if (!start) return null;
      const reachable = keepConnectedArea(floor, start);
      const spot = cheapest((point, best) => {
        const far = distance(point, end);
        return far < best && isFree(point, mealTaken) ? far : Infinity;
      }, reachable);
      return spot && { goal: { ...spot, heading: viewHeading }, path: findPath(reachable, start, spot) };
    },

    /** Somewhere to make calls, with a second point to pace to when there is room. */
    callSpot(from, taken, random) {
      const spot = stroll(from, taken, random);
      const pace = [1, -1].map(side => along(spot, screenRight, side * PACE_LENGTH))
        .find(end => isFree(end, taken) && !hiddenBy(end, taken) && isLineOpen(grid, spot, end));
      return { ...spot, paceTo: pace ?? null };
    },

    /** Two places half way along the walk between a and b, side by side on the screen. */
    meetingSpots(a, b, taken) {
      const { point: middle } = pointAlong(this.route(a, b), 0.5);
      const pairAt = centre => [-1, 1].map(side => along(centre, screenRight, side * PAIR_HALF_GAP));
      const centre = cheapest((point, best) => {
        const far = distance(point, middle);
        if (far >= best) return Infinity;
        const pair = pairAt(point);
        if (!pair.every(spot => isFree(spot, taken)) || !isLineOpen(grid, pair[0], pair[1])) return Infinity;
        const cost = far + crampedCost(point);
        return cost >= best ? cost : cost + HIDDEN_COST * (hiddenBy(pair[0], taken) + hiddenBy(pair[1], taken));
      }) ?? middle;
      const [first, second] = pairAt(centre).map((spot, i) => ({ ...spot, heading: viewHeading + (i ? -1 : 1) * FACING_ANGLE }));
      // Nobody crosses in front of the other to reach their side.
      return distance(a, first) + distance(b, second) <= distance(a, second) + distance(b, first) ? [first, second] : [second, first];
    },

    /** Where to eat or have a coffee: a block tagged for gathering, else a kitchen, else right here. */
    tableFor(kind, from, taken) {
      const [first, second] = kind === 'coffee' ? [COFFEE, KITCHEN] : [KITCHEN, COFFEE];
      const block = blocks.find(({ role }) => role === 'gathering') ?? furnitureOf(blocks, first)[0] ?? furnitureOf(blocks, second)[0];
      return standNear(block ? pointOf(block) : from, taken);
    }
  };
}
