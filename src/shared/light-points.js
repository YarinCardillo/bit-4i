import { containsPoint, indoorFloorRects } from './floor-footprints.js';

/** Lit part material -> light tone. */
export const LAMP_MATERIALS = { lampWarm: 'warm', lampAmber: 'amber', lampCool: 'cool' };

export const CEILING_HEIGHT = 2.8;
export const CEILING_SWITCH_MINUTES = 9;
const FLOOR_HEIGHT_MARGIN = 0.1; // fixtures may sit at the floor block's origin, just below the top

/** Parts whose material marks them as light sources. */
export const litPartsOf = entry => (entry.parts ?? []).filter(p => typeof p.mat === 'string' && Object.hasOwn(LAMP_MATERIALS, p.mat));

/** Tests whether a fixture sits within the height and footprint of an indoor floor. */
export const createIndoorCheck = floors => ([x, y, z]) => floors.some(floor =>
  y >= floor.top - FLOOR_HEIGHT_MARGIN && y < floor.top + CEILING_HEIGHT && containsPoint(floor, x, z));

/** Centre of a fixture's rendered lit parts, including its world rotation and shade height.
 * @returns {[number, number, number, string] | undefined}
 */
export function lightPointOf(block) {
  const lit = block.kind === 'custom' ? litPartsOf(block) : [];
  if (!lit.length) return undefined;
  const [lx, ly, lz] = [0, 1, 2].map(i => lit.reduce((sum, p) => sum + p.at[i], 0) / lit.length);
  const a = (block.rot ?? 0) * Math.PI / 180;
  return [block.pos[0] + lx * Math.cos(a) + lz * Math.sin(a), block.pos[1] + ly,
    block.pos[2] - lx * Math.sin(a) + lz * Math.cos(a), LAMP_MATERIALS[lit[0].mat]];
}

/**
 * One point per exterior fixture at the centre of its lit parts, rotated with the block.
 * @param {{ zones: { name?: string, blocks: any[] }[], indoorLights?: number[][] }} map
 * @param {ReturnType<typeof createIndoorCheck>} [isIndoors]
 * @returns {[number, number, number, string][]}
 */
export function lightPoints(map, isIndoors = createIndoorCheck(indoorFloorRects(map))) {
  const points = [];
  for (const { blocks } of map.zones) {
    for (const block of blocks) {
      if (isIndoors(block.pos)) continue;
      const point = lightPointOf(block);
      if (point) points.push(point);
    }
  }
  return points;
}
