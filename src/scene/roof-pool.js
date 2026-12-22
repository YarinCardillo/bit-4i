// The pool is sunk into the south-east corner. All cuts and borders come from the same plan.
import { subtractRects } from './rectangles.js';

const POOL_DEPTH = 1.3;
const RETURN_WIDTH = 6.7;
const RETURN_LENGTH = 4.9;
const TERRACE_WIDTH = 3.1;
const END_PAVING = 1.1;
const STEP_RUN = 0.39;
const STEP_RISE = 0.22;
const STEP_COUNT = 4;
export const COPING_WIDTH = 0.3;
export const COPING_HEIGHT = 0.14;
const BASIN_LINING = 0.06;
const SPOTLIGHT_SPACING = 3.6;
const SPOTLIGHT_DEPTH = 0.47;
const SPOTLIGHT_CLEARANCE = 0.14;

/** @typedef {import('./roof-zones.js').Rect} Rect */

/**
 * Pool shell and stone terrace. Each edge runs in increasing X or Z.
 * @param {Rect} zone
 * @param {Rect} roof
 * @param {number} surfaceY
 * @param {number} glassInset distance from the roof edge to the inside of the parapet
 */
export function poolPlan(zone, roof, surfaceY, glassInset = 0) {
  const { x0, z0 } = zone;
  const { x1, z1 } = roof;
  const innerX = x1 - RETURN_WIDTH, innerZ = z0 + RETURN_LENGTH;
  const floorY = surfaceY - POOL_DEPTH;
  const main = { x0, x1, z0: innerZ, z1 };
  const turn = { x0: innerX, x1, z0, z1: innerZ };
  const openings = [main, turn];
  const water = [
    { ...main, x1: x1 - glassInset, z1: z1 - glassInset },
    { ...turn, x1: x1 - glassInset }
  ];
  const banks = [
    { ...main, x0: x0 - COPING_WIDTH, x1: x0 },
    { ...main, x1: innerX - COPING_WIDTH, z0: innerZ - COPING_WIDTH, z1: innerZ },
    { ...turn, x0: innerX - COPING_WIDTH, x1: innerX },
    { ...turn, z0: z0 - COPING_WIDTH, z1: z0 }
  ];
  const shores = [
    { x0, x1: x0, z0: innerZ, z1 },
    { x0, x1: innerX, z0: innerZ, z1: innerZ },
    { x0: innerX, x1: innerX, z0, z1: innerZ },
    { x0: innerX, x1, z0, z1: z0 }
  ];
  const terrace = [
    { x0, x1: innerX - TERRACE_WIDTH, z0: innerZ - TERRACE_WIDTH, z1: innerZ - COPING_WIDTH },
    { x0: innerX - TERRACE_WIDTH, x1: innerX - COPING_WIDTH, z0, z1: innerZ },
    { x0: innerX - TERRACE_WIDTH, x1, z0: z0 - END_PAVING, z1: z0 },
    { x0: x0 - END_PAVING, x1: x0, z0: innerZ - TERRACE_WIDTH, z1 }
  ].flatMap(rect => subtractRects(rect, banks));
  const steps = Array.from({ length: STEP_COUNT }, (_, index) => ({
    x0: x0 + 1.05, x1: x0 + 4.1,
    z0: innerZ + index * STEP_RUN, z1: innerZ + (index + 1) * STEP_RUN,
    top: surfaceY - (index + 1) * STEP_RISE
  }));
  const seat = { x0: innerX + 0.22, x1: x1 - 0.42, z0, z1: z0 + 0.68, top: surfaceY - 0.46 };
  const stone = [...terrace, ...banks];
  const liningBaseY = floorY - BASIN_LINING;
  const lining = [
    ...openings.map(rect => ({ ...rect, bottom: liningBaseY, top: floorY })),
    ...banks.map(rect => ({ ...rect, bottom: floorY, top: surfaceY - COPING_HEIGHT })),
    ...[...steps, seat].map(ledge => ({ ...ledge, bottom: floorY }))
  ];
  return { water, openings, stone, terrace, banks, shores, steps, seat, lining, surfaceY, floorY, liningBaseY, innerX, innerZ };
}

/** Set underwater fixtures at regular intervals on the solid walls, facing into the basin. */
export function poolSpotlights(pool) {
  const ledges = [...pool.steps, pool.seat];
  const directions = [[1, 0, 0], [0, 0, 1], [1, 0, 0], [0, 0, 1]];
  return pool.shores.flatMap(({ x0, x1, z0, z1 }, wall) => {
    const count = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / SPOTLIGHT_SPACING));
    return Array.from({ length: count }, (_, index) => {
      const t = (index + 0.5) / count;
      const x = x0 + t * (x1 - x0), z = z0 + t * (z1 - z0);
      const y = ledges.reduce((height, ledge) => x >= ledge.x0 && x <= ledge.x1 && z >= ledge.z0 && z <= ledge.z1
        ? Math.max(height, ledge.top + SPOTLIGHT_CLEARANCE) : height, pool.surfaceY - SPOTLIGHT_DEPTH);
      return { at: [x, y, z], direction: directions[wall] };
    }).filter(({ at: [, y] }) => y <= pool.surfaceY - COPING_HEIGHT - SPOTLIGHT_CLEARANCE);
  });
}

const FLOOR_LAMP_SPACING = 4;
const FLOOR_LAMP_INSET = 1.6;
const FLOOR_LAMP_LIFT = 0.12;
/** Most lamps the basin shader draws. */
export const MAX_FLOOR_LAMPS = 8;

/** Lamps set into the basin floor along the middle of each water rectangle, clear of the steps. */
export function poolFloorLamps(pool) {
  return pool.water.flatMap(({ x0, x1, z0, z1 }) => {
    const isWide = x1 - x0 >= z1 - z0;
    const [a0, a1] = isWide ? [x0, x1] : [z0, z1];
    const middle = isWide ? (z0 + z1) / 2 : (x0 + x1) / 2;
    const span = a1 - a0 - 2 * FLOOR_LAMP_INSET;
    const count = Math.max(1, Math.floor(span / FLOOR_LAMP_SPACING) + 1);
    return Array.from({ length: count }, (_, index) => {
      const along = count === 1 ? (a0 + a1) / 2 : a0 + FLOOR_LAMP_INSET + span * index / (count - 1);
      return { at: isWide ? [along, pool.floorY + FLOOR_LAMP_LIFT, middle] : [middle, pool.floorY + FLOOR_LAMP_LIFT, along], direction: [0, 1, 0] };
    });
  }).slice(0, MAX_FLOOR_LAMPS);
}
