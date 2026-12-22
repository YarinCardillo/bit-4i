// Where somebody makes a coffee: the coffee machine and the kitchen counter, found as the server finds the kitchen
// (furniture.js). A map with neither has no coffee breaks.
import { COFFEE, furnitureOf, KITCHEN } from './furniture.js';
import { placesOf } from './office-workers.js';

const NOT_FURNITURE = new Set(['wall', 'person', 'plant', 'chair', 'desk', 'monitor', 'laptop']);
const ON_THE_FLOOR = 0.3; // a microwave or a roll of paper on a counter is not the counter
const MACHINE_MIN_TOP = 1.2; // a coffee table is not a coffee machine

const derived = new WeakMap();

const topOf = ({ pos, parts }) => pos[1] + (parts ? Math.max(...parts.map(({ at, size }) => at[1] + size[1] / 2)) : 0);

/**
 * @param {any} map
 * @returns {{ id: string, kind: 'machine' | 'counter', x: number, z: number, face: { x: number, z: number }, top: number }[]}
 *   the open floor in front of each, with the point it looks at; derived once per edit (an edit makes a new `zones` array)
 */
export function coffeeSpotsOf(map) {
  if (!derived.has(map.zones)) {
    const { standNear } = placesOf(map);
    const spots = [];
    const furniture = map.zones.flatMap(({ blocks }) => blocks).filter(({ kind, pos }) => !NOT_FURNITURE.has(kind) && pos[1] <= ON_THE_FLOOR);
    const machines = furnitureOf(furniture, COFFEE), counters = furnitureOf(furniture, KITCHEN);
    for (const block of furniture) {
      const top = topOf(block);
      const kind = machines.includes(block) && top >= MACHINE_MIN_TOP ? 'machine' : counters.includes(block) ? 'counter' : null;
      if (!kind) continue;
      const face = { x: block.pos[0], z: block.pos[2] }, { x, z } = standNear(face, []);
      spots.push({ id: block.id, kind, x, z, face, top });
    }
    derived.set(map.zones, spots);
  }
  return derived.get(map.zones);
}
