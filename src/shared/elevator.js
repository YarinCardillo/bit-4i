// The spawn elevator: a glass pavilion beside the landing of the building's exit, with one shaft row. The player
// rides up from below at login; the game's bots arrive and leave through B1 and never cross the
// player shafts. Where it stands is in the office's roof.json, not map data; an office without one has no pavilion,
// no shafts and no routes. No three.js, no timers: the
// viewer draws it and the game scene walks the figures.
import { MAP_VIEW_DIRECTION } from './map-view.js';
import { buildWalkGrid, findPath, footprintsOf } from './walk-grid.js';
import { FIGURE_HALF_WIDTH } from './agent-look.js';
import { onOffice } from './office.js';

/** How long a ride lasts, in seconds: the cabin rises, then the doors open. With the step out it is about 2 s. */
export const RIDE_SECONDS = 1.6;
const LIFT_SECONDS = 1.2;
/** How long the doors take to open at the end of a ride: also how long a figure takes to fade out or in. */
export const DOORS_SECONDS = RIDE_SECONDS - LIFT_SECONDS;
// After a ride the shaft stays taken while its passenger steps out (or in).
const CLEAR_SECONDS = 0.6;

export const SHAFT_WIDTH = 1.3;
export const SHAFT_DEPTH = 1.0;
export const WALL = 0.08;
// Of the cabin: the clear height and how far its front stands back from the pavilion's south face.
export const CABIN_HEIGHT = 1.9;
export const CABIN_FRONT_INSET = 0.15;
const DOOR_APPROACH = 0.4; // metres from the south face to where a figure waits outside the doors

const SHAFT_IDS = [['P1', 'player'], ['P2', 'player'], ['B1', 'bot']];
const width = SHAFT_IDS.length * SHAFT_WIDTH + (SHAFT_IDS.length + 1) * WALL;

/** A walkable point on the landing of the building's exit, where the lawn route meets the walk grid.
 * @type {{ x: number, z: number } | null} */
export let LANDING = null;
/** @type {{ width: number, depth: number, height: number, cx: number, cz: number } | null} */
export let PAVILION = null;
/** West to east: the player shafts first, B1 nearest the landing.
 * @type {{ id: string, kind: string, x: number }[]} */
export let SHAFTS = [];
/** Where a figure waits outside the doors of B1: everybody of the office comes and goes there.
 * @type {{ x: number, z: number } | null} */
export let LIFT_DOOR = null;

let southFace = NaN;
/** @type {{ x: number[], z: number[] } | null} */
let exitGap = null;
const shaftOf = id => SHAFTS.find(shaft => shaft.id === id);

/** Where a figure waits outside the doors of a shaft. */
export const doorPoint = id => ({ x: shaftOf(id).x, z: southFace + DOOR_APPROACH });
/** Where a figure stands inside the cabin of a shaft. */
export const cabinPoint = id => ({ x: shaftOf(id).x, z: southFace - CABIN_FRONT_INSET - SHAFT_DEPTH / 2 });
export const cornerPoint = id => ({ x: LANDING.x, z: doorPoint(id).z });

onOffice(({ roof: { elevator } }) => {
  LANDING = PAVILION = LIFT_DOOR = exitGap = null;
  SHAFTS = [];
  if (!elevator) return;
  const { east, z, landing, exitDoors } = elevator;
  LANDING = { x: landing[0], z: landing[1] };
  PAVILION = { width, depth: 2.4, height: 2.7, cx: east - width / 2, cz: z };
  SHAFTS = SHAFT_IDS.map(([id, kind], i) => ({
    id, kind, x: PAVILION.cx - width / 2 + WALL + SHAFT_WIDTH / 2 + i * (SHAFT_WIDTH + WALL)
  }));
  southFace = PAVILION.cz + PAVILION.depth / 2;
  LIFT_DOOR = doorPoint('B1');
  // The gap is the doors' span inset by the figure's margin sideways and grown by it across.
  if (exitDoors) exitGap = { x: [exitDoors[0] + FIGURE_HALF_WIDTH, exitDoors[2] - FIGURE_HALF_WIDTH], z: [exitDoors[1] - FIGURE_HALF_WIDTH, exitDoors[3] + FIGURE_HALF_WIDTH] };
});

/**
 * Whether an empty cabin may sink: no figure stands in the shaft, from the back of the cabin out to the pavilion's
 * south face (past the sill).
 * @param {string} id
 * @param {Iterable<{ x: number, z: number }>} figures
 */
export function canSink(id, figures) {
  const { x } = shaftOf(id), north = southFace - CABIN_FRONT_INSET - SHAFT_DEPTH;
  for (const figure of figures) {
    if (Math.abs(figure.x - x) <= SHAFT_WIDTH / 2 && figure.z >= north && figure.z <= southFace) return false;
  }
  return true;
}

// Where a player who rode up stops: the free spot nearest to 2 m outside the pavilion's south face (1.8 m at the least), found among the cells of the map's own obstacle footprints and the roof's props.
const WALK_OUT_DISTANCE = 2, WALK_OUT_MIN = 1.8, WALK_OUT_REACH = 3, WALK_CELL = 0.1;
// The game camera looks from here (horizontally, as a unit vector from the scene to the camera). A stop needs a clear strip
// this long toward it, so nothing stands in front of the player's legs.
const CAMERA_LENGTH = Math.hypot(MAP_VIEW_DIRECTION[0], MAP_VIEW_DIRECTION[2]);
export const CAMERA_GROUND = { x: MAP_VIEW_DIRECTION[0] / CAMERA_LENGTH, z: MAP_VIEW_DIRECTION[2] / CAMERA_LENGTH };
const SWEEP_LENGTH = 2;
// A tall prop hides a figure standing behind it in the view, so the stop keeps this far from every prop.
const PROP_CLEARANCE = 0.8;

/**
 * Whether a standing figure at the point is clear of every block footprint and every prop square.
 * @param {{ x: number, z: number }} point
 * @param {any[]} rects the map's obstacle footprints (footprintsOf)
 * @param {{ x0: number, x1: number, z0: number, z1: number }[]} props squares of the roof's props
 */
function isStandable({ x, z }, rects, props, propMargin = FIGURE_HALF_WIDTH) {
  if (props.some(box => x > box.x0 - propMargin && x < box.x1 + propMargin && z > box.z0 - propMargin && z < box.z1 + propMargin)) return false;
  return !rects.some(rect => {
    const dx = x - rect.cx, dz = z - rect.cz;
    return Math.abs(dx * rect.cos - dz * rect.sin) <= rect.w / 2 + FIGURE_HALF_WIDTH && Math.abs(dx * rect.sin + dz * rect.cos) <= rect.d / 2 + FIGURE_HALF_WIDTH;
  });
}

/**
 * The polyline of a passenger walking out of a cabin: the cabin, the doors, then the stop on the lawn.
 * @param {any} map
 * @param {string} id
 * @param {{ x0: number, x1: number, z0: number, z1: number }[]} [props] squares of the roof's props that block the way
 */
export function walkOutPath(map, id, props = []) {
  const rects = footprintsOf(map), door = doorPoint(id), { x } = shaftOf(id);
  const ideal = { x, z: southFace + WALK_OUT_DISTANCE };
  const isClearLine = to => {
    const steps = Math.ceil(Math.hypot(to.x - door.x, to.z - door.z) / (WALK_CELL / 2));
    return Array.from({ length: steps + 1 }, (_, i) => ({ x: door.x + (to.x - door.x) * i / steps, z: door.z + (to.z - door.z) * i / steps }))
      .every(point => isStandable(point, rects, props));
  };
  const candidates = [];
  for (let cz = southFace + WALK_OUT_MIN; cz <= ideal.z + WALK_OUT_REACH; cz += WALK_CELL) {
    for (let cx = ideal.x - WALK_OUT_REACH; cx <= ideal.x + WALK_OUT_REACH; cx += WALK_CELL) candidates.push({ x: cx, z: cz });
  }
  candidates.sort((a, b) => Math.hypot(a.x - ideal.x, a.z - ideal.z) - Math.hypot(b.x - ideal.x, b.z - ideal.z));
  const pavilion = { x0: PAVILION.cx - PAVILION.width / 2, x1: PAVILION.cx + PAVILION.width / 2, z0: PAVILION.cz - PAVILION.depth / 2, z1: southFace };
  // The player's footprint swept toward the camera: nothing may stand in that strip.
  const isSweepClear = from => Array.from({ length: Math.round(SWEEP_LENGTH / WALK_CELL) + 1 }, (_, i) => ({ x: from.x + CAMERA_GROUND.x * i * WALK_CELL, z: from.z + CAMERA_GROUND.z * i * WALK_CELL }))
    .every(point => isStandable(point, rects, [...props, pavilion]));
  const stop = candidates.find(point => isStandable(point, rects, props, PROP_CLEARANCE) && isSweepClear(point) && isClearLine(point)) ?? door;
  return [cabinPoint(id), door, stop];
}

/** Where a passenger is progress (0 to 1) of the way along a walkOutPath, at an even pace. */
export function walkOutPoint(path, progress) {
  const lengths = path.slice(1).map((point, i) => Math.hypot(point.x - path[i].x, point.z - path[i].z));
  let left = Math.min(1, Math.max(0, progress)) * lengths.reduce((a, b) => a + b, 0);
  for (let i = 0; i < lengths.length; i++) {
    if (left <= lengths[i] || i === lengths.length - 1) {
      const t = lengths[i] ? Math.min(1, left / lengths[i]) : 1;
      return { x: path[i].x + (path[i + 1].x - path[i].x) * t, z: path[i].z + (path[i + 1].z - path[i].z) * t };
    }
    left -= lengths[i];
  }
  return path[0];
}

/** Where the cool light of a shaft's sill stands, [x, y, z]: just in front of its doors, at head height. */
export const sillLightAt = id => [shaftOf(id).x, 1.2, southFace - CABIN_FRONT_INSET + 0.07];

/**
 * Which shaft a ride takes and when it starts, in the caller's seconds. A player takes the first free
 * player shaft and never waits (with both taken, the one that frees first runs again at once); a bot
 * has B1 only and waits its turn.
 */
export function createShaftAllocator() {
  const freeAt = new Map(SHAFTS.map(({ id }) => [id, -Infinity]));
  return {
    /** @param {'player' | 'bot'} kind @param {number} now */
    request(kind, now) {
      const own = SHAFTS.filter(shaft => shaft.kind === kind);
      const shaft = kind === 'player'
        ? own.find(({ id }) => freeAt.get(id) <= now) ?? own.reduce((a, b) => (freeAt.get(b.id) < freeAt.get(a.id) ? b : a))
        : own[0];
      const startAt = kind === 'player' ? now : Math.max(now, freeAt.get(shaft.id));
      freeAt.set(shaft.id, startAt + RIDE_SECONDS + CLEAR_SECONDS);
      return { shaft, startAt };
    }
  };
}

/** The ease the lift and the fades use, from 0 to 1. */
export const smooth = t => t * t * (3 - 2 * t);
const clamp01 = t => Math.min(1, Math.max(0, t));

/** The cabin and its doors t seconds into a ride, both from 0 to 1. A ride down is the ride up backwards. */
export function rideState(t, direction) {
  const time = clamp01(t / RIDE_SECONDS) * RIDE_SECONDS;
  const up = direction === 'down' ? RIDE_SECONDS - time : time;
  return { lift: smooth(clamp01(up / LIFT_SECONDS)), doors: clamp01((up - LIFT_SECONDS) / (RIDE_SECONDS - LIFT_SECONDS)) };
}

// The exit's glass doors are shut blocks on the map, so its walk grid does not join the landing to the floor
// inside. The elevator's routes open this gap in their own copy of the grid.
// TODO: remove the exit gap once an office's exit doors are marked walkable in its map.json.

/** Opens the exit's glass doors in a walk grid (in place) and returns it. */
export function openExit(grid) {
  if (!exitGap) return grid;
  const { width, height, minX, minZ, cell, cells } = grid;
  for (let row = 0; row < height; row++) {
    const z = minZ + (row + 0.5) * cell;
    if (z < exitGap.z[0] || z > exitGap.z[1]) continue;
    for (let col = 0; col < width; col++) {
      const x = minX + (col + 0.5) * cell;
      if (x >= exitGap.x[0] && x <= exitGap.x[1]) cells[row * width + col] = 1;
    }
  }
  return grid;
}

// Derived once per edit: an edit makes a new `zones` array (applyOps), so the map itself is the wrong key.
const exitGrids = new WeakMap();
export function gridWithExit(map) {
  const key = map.zones;
  if (!exitGrids.has(key)) exitGrids.set(key, openExit(buildWalkGrid(map)));
  return exitGrids.get(key);
}

/**
 * A bot's walk out of B1: the cabin, the doors, the lawn to the landing, then the floor to its first point.
 * Null without an elevator or when the landing cannot be reached on the walk grid (the bot then keeps its old way).
 */
export function arrivalRoute(map, to) {
  if (!LANDING) return null;
  const path = findPath(gridWithExit(map), LANDING, to);
  return path && [cabinPoint('B1'), doorPoint('B1'), cornerPoint('B1'), ...path];
}

/** A bot's walk from where it is to the doors of B1, or null when it cannot be done. */
export function departureRoute(map, from) {
  if (!LANDING) return null;
  const path = findPath(gridWithExit(map), from, LANDING);
  return path && [...path, cornerPoint('B1'), doorPoint('B1')];
}
