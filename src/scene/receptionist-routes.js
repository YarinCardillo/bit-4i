// The ways from a chair: the receptionist's to the ashtray of the roof's break corner and to the elevator, a colleague's
// to a stop of the office and to the elevator.
import { resolveStop } from '../shared/characters.js';
import { coffeeSpotsOf } from '../shared/coffee-spots.js';
import { cabinPoint, departureRoute } from '../shared/elevator.js';
import { getOffice } from '../shared/office.js';
import { roomRegions } from '../shared/room-regions.js';
import { buildWalkGrid, findPath, snapToGrid } from '../shared/walk-grid.js';
import { DECK_TOP, PAVED_RISE, roofScenery } from './roof-props.js';
import { roofStandsOf } from './roof-spots.js';
import { roofWalkGrid } from './roof-walk-grid.js';
import { buildingOutline, roofLayout, solidsOfBlocks } from './roof-zones.js';

const SIDE_STEP = 0.6; // beside the chair, before she walks
const SQUEEZE_STEP = 0.3, SQUEEZE_MOST = 3.6, SQUEEZE_WAYS = 16; // metres and directions tried out of a chair with no free side
const ASHTRAY_REACH = 0.55; // she stands this far north of the ashtray, looking out over the railing

const lengthOf = path => path.slice(1).reduce((sum, { x, z }, i) => sum + Math.hypot(x - path[i].x, z - path[i].z), 0);

/**
 * The shortest way of the sides a chair can be left from, each a step in the chair's own coordinates.
 * @param {{ x: number, z: number }} seat
 * @param {number} turn the chair's rotation in radians
 * @param {(beside: { x: number, z: number }) => { x: number, z: number }[] | null} pathFrom
 * @param {number[][]} [sides]
 */
function shortestFrom(seat, turn, pathFrom, sides = [[-SIDE_STEP, 0], [SIDE_STEP, 0]]) {
  return sides.map(side => wayBy(seat, turn, pathFrom, side)).filter(Boolean).sort((a, b) => lengthOf(a) - lengthOf(b))[0] ?? null;
}

/** @param {number[]} step to the right of the chair and ahead of it, metres */
const besideOf = (seat, turn, step) => {
  const [right, forward] = step;
  return { x: seat.x + Math.cos(turn) * right + Math.sin(turn) * forward, z: seat.z - Math.sin(turn) * right + Math.cos(turn) * forward };
};

/**
 * The way that leaves the chair by one step, or null.
 * @param {number[]} step
 */
function wayBy(seat, turn, pathFrom, step) {
  const beside = besideOf(seat, turn, step);
  const path = pathFrom(beside);
  return path && [{ x: seat.x, z: seat.z }, beside, ...path];
}

/** The first of these steps that leads somewhere: a search costs a slow TV a whole frame, and the others are hardly shorter. */
function firstFrom(seat, turn, pathFrom, steps) {
  for (const step of steps) {
    const way = wayBy(seat, turn, pathFrom, step);
    if (way) return way;
  }
  return null;
}

// At a crowded desk the chair is rolled back as well.
const WAYS_OUT = [[-SIDE_STEP, 0], [SIDE_STEP, 0], [0, -SIDE_STEP]];

const SQUEEZES = Array.from({ length: Math.floor((SQUEEZE_MOST - SIDE_STEP) / SQUEEZE_STEP) * SQUEEZE_WAYS }, (_, i) => {
  const reach = SIDE_STEP + SQUEEZE_STEP * (1 + Math.floor(i / SQUEEZE_WAYS)), angle = 2 * Math.PI * i / SQUEEZE_WAYS;
  return [Math.sin(angle) * reach, -Math.cos(angle) * reach];
});
/** Out of a chair shut in by its desks: past the furniture to the nearest open floor of the same room, never through a wall. */
function* waysOutOf(map, seat, turn) {
  yield* WAYS_OUT;
  const { labelAt } = roomRegions(map), room = labelAt(seat.x, seat.z);
  for (const step of SQUEEZES) {
    const { x, z } = besideOf(seat, turn, step);
    if (labelAt(x, z) === room) yield step;
  }
}

const liftFrom = map => beside => {
  const path = departureRoute(map, beside);
  return path && [...path, cabinPoint('B1')];
};

// Derived once per edit: an edit makes a new `zones` array (applyOps), so the map itself is the wrong key.
const walkGrids = new WeakMap();
function walkGridOf(map) {
  const key = map.zones;
  if (!walkGrids.has(key)) walkGrids.set(key, buildWalkGrid(map));
  return walkGrids.get(key);
}

/**
 * A colleague's ways from the chair; each starts at the seat and is null when there is no such way.
 * @param {any} map
 * @param {{ x: number, z: number }} seat where they sit
 * @param {number} turn the chair's rotation in radians
 * @param {THREE.Object3D[]} [blocks] the registry's blocks, for the roof
 */
export function colleagueRoutes(map, seat, turn, blocks = []) {
  const grid = walkGridOf(map), found = new Map();
  let toLift;
  const cached = (key, find) => (found.has(key) ? found.get(key) : found.set(key, find()).get(key));
  const routes = {
    /** Found when first asked: the day of most people never needs it. */
    get toLift() { return toLift === undefined ? (toLift = firstFrom(seat, turn, liftFrom(map), waysOutOf(map, seat, turn))) : toLift; },
    /** The way to a stop of the office's people.json; ends where they stand. */
    toStop: name => cached(name, () => {
      const spot = resolveStop(map, grid, getOffice().people.stops[name]);
      return spot && wayTo(beside => findPath(grid, beside, spot));
    }),
    /** The way to the nearest in a straight line of these places ({ x, z, face }), the next one only when there is none; with the place it ends at, or null. */
    toNearest(spots) {
      const apart = spot => Math.hypot(spot.x - seat.x, spot.z - seat.z);
      for (const spot of [...spots].sort((a, b) => apart(a) - apart(b))) {
        const way = cached(`${spot.x},${spot.z}`, () => wayTo(beside => findPath(grid, beside, spot)));
        if (way) return { spot, way };
      }
      return null;
    },
    /** The way to the coffee machine or the counter, whichever is nearer, with the place it ends at; null on a map with neither. */
    toCoffee: () => routes.toNearest(coffeeSpotsOf(map)),
    /** The way to the place on the roof that `pick` (a number) chooses, with the place; null without a roof. */
    toRoofStand(pick) {
      const { stands } = roofStandsOf(map, blocks), spot = stands[pick % stands.length];
      const way = spot && routes.toRoof(spot);
      return way ? { spot, way } : null;
    },
    /** The way to a place on the roof ({ x, z }), or null. */
    toRoof(spot) {
      const roof = roofStandsOf(map, blocks).grid;
      return cached(`roof${spot.x},${spot.z}`, () => roof && wayTo(beside => findPath(roof, beside, spot)));
    },
    floorAt: () => 0
  };
  function wayTo(pathFrom) {
    const way = firstFrom(seat, turn, pathFrom, WAYS_OUT);
    if (way || !routes.toLift) return way;
    const [chair, beside] = routes.toLift, path = pathFrom(beside); // who can only squeeze out does it the way they go to the elevator
    return path && [chair, beside, ...path];
  }
  return routes;
}

/**
 * Each route starts at the seat and is null when there is no such way; toLift ends inside the cabin.
 * @param {any} map
 * @param {THREE.Object3D[]} blocks the registry's blocks
 * @param {{ x: number, z: number }} seat where she sits
 * @param {number} turn the chair's rotation in radians
 */
export function receptionistRoutes(map, blocks, seat, turn) {
  const shortest = pathFrom => shortestFrom(seat, turn, pathFrom), toLift = shortest(liftFrom(map));
  const building = buildingOutline(solidsOfBlocks(blocks)), layout = roofLayout(building);
  const scenery = layout && roofScenery(layout), ashtray = scenery?.placements.find(({ model }) => model === 'ashtray');
  if (!ashtray) return { toAshtray: null, toLift, ashtray: null, floorAt: () => 0 };
  const [x, , z] = ashtray.at;
  const grid = roofWalkGrid(map, layout, building, scenery), spot = snapToGrid(grid, { x, z: z - ASHTRAY_REACH });
  const { x0, x1, z0, z1 } = layout.zones.breakCorner;
  return {
    toAshtray: spot && shortest(beside => findPath(grid, beside, spot)),
    toLift,
    ashtray: { x, z },
    /** The floor's height along the ways: the break corner's paving lies lower than the office floor. */
    floorAt: point => point.x >= x0 && point.x <= x1 && point.z >= z0 && point.z <= z1 ? DECK_TOP + PAVED_RISE : 0
  };
}
