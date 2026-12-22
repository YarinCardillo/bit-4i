// Where somebody stands on the roof by a bench or a table, and the walk grid that leads there from the office.
import { LANDING } from '../shared/elevator.js';
import { snapToGrid } from '../shared/walk-grid.js';
import { roofScenery } from './roof-props.js';
import { roofWalkGrid } from './roof-walk-grid.js';
import { buildingOutline, roofLayout, solidsOfBlocks } from './roof-zones.js';

const SEATING = new Set(['bench', 'bench_weathered', 'fire_bench', 'picnic_table', 'garden_table', 'cafe_table']);
const NEAREST = 6; // the nearest to the elevator: a break is not a trek to the far lawn

const distance = ({ x, z }) => (LANDING ? Math.hypot(x - LANDING.x, z - LANDING.z) : 0);

// Derived once per edit: an edit makes a new `zones` array (applyOps), so the map itself is the wrong key.
const derived = new WeakMap();

/**
 * @param {any} map
 * @param {THREE.Object3D[]} blocks the registry's blocks
 * @returns {{ grid: any, stands: { x: number, z: number, face: { x: number, z: number } }[] }} the open floor of the roof and the
 *   office, and the places to stand by a seat or a table, nearest to the elevator first; no stands without a roof
 */
export function roofStandsOf(map, blocks) {
  if (!derived.has(map.zones)) {
    const building = buildingOutline(solidsOfBlocks(blocks)), layout = roofLayout(building), scenery = layout && roofScenery(layout);
    const grid = scenery && roofWalkGrid(map, layout, building, scenery);
    const stands = (scenery?.placements ?? []).filter(({ model }) => SEATING.has(model)).flatMap(({ at: [x, , z] }) => {
      const stand = snapToGrid(grid, { x, z });
      return stand ? [{ ...stand, face: { x, z } }] : [];
    }).sort((a, b) => distance(a) - distance(b)).slice(0, NEAREST);
    derived.set(map.zones, { grid, stands });
  }
  return derived.get(map.zones);
}
