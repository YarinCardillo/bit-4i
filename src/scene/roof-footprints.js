// Ground exclusions for the roof's procedural vegetation, measured from the geometry that gets placed.
import * as THREE from 'three';
import { FOOTPRINT_MARGIN, surfaceBounds } from './vegetation-footprints.js';
import { footprintOf } from './organic.js';
import { GLASS_THICKNESS, LAWN_TOP, LIGHT_PAVERS, PAVERS, WATER_Y } from './roof-props.js';

const TREES = new Set(['tree_1', 'tree_2']);
const FOLIAGE = new Set([...TREES, 'bush', 'hedge', 'planter', 'potted_plant']);
const GROUND_REACH = 0.3; // metres above the lawn, including low plinths
const POND_BANK_MAX = 1.21; // upper bound of the pond shader's three bank offsets

/** @typedef {ReturnType<typeof import('./roof-props.js').roofScenery>} RoofScenery */

/** @param {THREE.Box3} a @param {THREE.Box3} b */
function overlapsGround(a, b) {
  return a.max.x > b.min.x && a.min.x < b.max.x && a.max.z > b.min.z && a.min.z < b.max.z;
}

/**
 * The footprint of each model and box. Use only a tree's lowest geometry so lawn can grow below its crown.
 * @param {Pick<RoofScenery, 'placements' | 'chess' | 'boxes'>} scenery
 */
export function standingFootprints({ placements, chess, boxes }) {
  const standing = [];
  for (const placement of [...placements, ...chess]) {
    const { model } = placement;
    const box = footprintOf(placement, TREES.has(model) ? placement.at[1] + GROUND_REACH : Infinity);
    if (box) standing.push({ placement, model, box });
  }
  for (const box of boxes) standing.push({ placement: null, model: box.material, box: surfaceBounds(box) });
  return standing;
}

/**
 * Keep the water and its stone band free of garden foliage. Elsewhere, keep authored plants and discard scatter that reaches
 * an occupied clearing. Earlier survivors reserve their footprint for later scatter and grass.
 * @param {RoofScenery} scenery
 */
export function withoutBuriedGreenery(scenery) {
  const { pond, pool } = scenery;
  const poolClearings = [...pool.openings, ...pool.stone].map(rect =>
    new THREE.Box3(new THREE.Vector3(rect.x0, pool.surfaceY, rect.z0), new THREE.Vector3(rect.x1, Math.max(pool.surfaceY, LAWN_TOP), rect.z1)));
  const blockers = scenery.ground.filter(({ color, at, size }) =>
    (color === PAVERS || color === LIGHT_PAVERS) && at[1] + size[1] / 2 >= LAWN_TOP).map(surfaceBounds);
  blockers.push(...poolClearings);
  for (const { x0, x1, z0, z1, y0, y1 } of scenery.panes) {
    blockers.push(surfaceBounds({ at: [(x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2],
      size: [Math.max(x1 - x0, GLASS_THICKNESS), y1 - y0, Math.max(z1 - z0, GLASS_THICKNESS)] }));
  }
  blockers.push(surfaceBounds({ at: [pond.x, WATER_Y, pond.z], size: [2 * pond.rx * POND_BANK_MAX, 0.1, 2 * pond.rz * POND_BANK_MAX] }));
  const candidates = new Map();
  const insidePool = new Set();
  for (const { placement, model, box } of standingFootprints(scenery)) {
    if (placement && FOLIAGE.has(model)) {
      const crown = TREES.has(model) ? footprintOf(placement) : box;
      if (crown && poolClearings.some(rect => overlapsGround(crown, rect))) {
        insidePool.add(placement);
        continue;
      }
    }
    if (box.max.y < LAWN_TOP) continue;
    if (placement?.isScattered) candidates.set(placement, box);
    else blockers.push(box);
  }
  const placements = scenery.placements.filter(placement => {
    if (insidePool.has(placement)) return false;
    const box = candidates.get(placement);
    if (!box) return true;
    const withMargin = box.clone().expandByScalar(FOOTPRINT_MARGIN);
    if (blockers.some(other => overlapsGround(withMargin, other))) return false;
    blockers.push(box);
    return true;
  });
  return { placements, blockers };
}

/**
 * Squares on the lawn that a walking figure must not cross: the measured footprint of each placed model and box
 * (a model whose assets are not loaded yet has none).
 * @param {Pick<RoofScenery, 'placements' | 'chess' | 'boxes'>} scenery
 */
export function roofProps(scenery) {
  return standingFootprints(scenery).map(({ box }) => ({ x0: box.min.x, x1: box.max.x, z0: box.min.z, z1: box.max.z }));
}
