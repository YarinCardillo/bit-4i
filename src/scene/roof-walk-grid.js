// The walk grid of the whole site: the office floors plus the open roof round the building. Walkers keep off
// the water (pool, pond), the parapet and every roof prop that stands higher than a paving step.
import { buildWalkGrid } from '../shared/walk-grid.js';
import { openExit } from '../shared/elevator.js';
import { floorRects } from '../shared/floor-footprints.js';
import { subtractRects } from './rectangles.js';
import { LAWN_TOP } from './roof-props.js';
import { standingFootprints } from './roof-footprints.js';

const PARAPET_INSET = 0.5; // the glass and its rail along the roof edge
const STEP_HEIGHT = 0.15; // a plain box lower than this (soil, a paving card) is walked over
const WALK_OVER = new Set(['outdoor_rug', 'coping', 'lily_pad']); // models laid flat
const POND_MARGIN = 0.3; // the pond's bank, beyond its water ellipse

const toRect = ({ x0, z0, x1, z1 }) => ({ w: x1 - x0, d: z1 - z0, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, cos: 1, sin: 0 });

/**
 * The walk grid over the office and the roof. The pond is blocked as its bounding square.
 * @param {any} map
 * @param {{ roof: import('./roof-zones.js').Rect, zones: Record<string, import('./roof-zones.js').Rect> }} layout
 * @param {import('./roof-zones.js').Rect} building the building's outline: the roof's deck under it is not a floor
 * @param {ReturnType<typeof import('./roof-props.js').roofScenery>} scenery
 * @param {Parameters<typeof buildWalkGrid>[1]} [options]
 */
export function roofWalkGrid(map, layout, building, scenery, options = {}) {
  const { roof, zones } = layout;
  const edge = { x0: roof.x0 + PARAPET_INSET, z0: roof.z0 + PARAPET_INSET, x1: roof.x1 - PARAPET_INSET, z1: roof.z1 - PARAPET_INSET };
  const deck = [...subtractRects(edge, [building]), zones.courtyard].map(toRect);
  const { pond, pool } = scenery;
  const water = [...pool.openings, { x0: pond.x - pond.rx - POND_MARGIN, x1: pond.x + pond.rx + POND_MARGIN,
    z0: pond.z - pond.rz - POND_MARGIN, z1: pond.z + pond.rz + POND_MARGIN }];
  const props = standingFootprints(scenery).filter(({ placement, model, box }) =>
    placement ? !WALK_OVER.has(model) : box.max.y - LAWN_TOP > STEP_HEIGHT)
    .map(({ box }) => ({ x0: box.min.x, x1: box.max.x, z0: box.min.z, z1: box.max.z }));
  return openExit(buildWalkGrid(map, { ...options, floors: [...floorRects(map), ...deck],
    obstacles: [...water, ...props].map(toRect) }));
}
