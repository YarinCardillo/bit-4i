// Where a mug stands on a desk: on the desk top in front of the chair, beside the keyboard. No desk of the map's `desk` kind
// there, no mug.
import { isOver } from './agent-places.js';
import { hash } from './hash.js';
import { DESK_TOP } from './kinds-schema.js';

const REACH = 0.55, ASIDE = 0.35; // metres in front of the chair and to its side

/**
 * @param {any} map
 * @param {{ x: number, z: number }} chair
 * @param {number} heading the way the chair faces, radians
 * @param {string} id who it is for: which side of the keyboard
 * @returns {{ x: number, y: number, z: number } | null}
 */
export function mugSpotOf(map, chair, heading, id) {
  const desks = map.zones.flatMap(({ blocks }) => blocks).filter(({ kind }) => kind === 'desk');
  const side = hash(`${id}mug`) % 2 ? 1 : -1;
  for (const aside of [side * ASIDE, -side * ASIDE]) {
    const x = chair.x + Math.sin(heading) * REACH + Math.cos(heading) * aside, z = chair.z + Math.cos(heading) * REACH - Math.sin(heading) * aside;
    if (desks.some(desk => isOver(desk, { x, z }))) return { x, y: DESK_TOP, z };
  }
  return null;
}
