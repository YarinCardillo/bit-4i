// The places a visitor may stand at, found from the map's own kinds, models and roles: the reception
// desk, the tables where people meet, the coffee machine and the kitchen counter, the roof's benches and tables. A kind
// the map has no place for is simply not visited.
import { resolveStop } from '../shared/characters.js';
import { gridWithExit } from '../shared/elevator.js';
import { furnitureOf, RECEPTION } from '../shared/furniture.js';
import { coffeeSpotsOf } from '../shared/coffee-spots.js';
import { getOffice } from '../shared/office.js';
import { placesOf } from '../shared/office-workers.js';
import { roofStandsOf } from './roof-spots.js';

const TABLES_APART = 3; // metres between two meeting places

// Derived once per edit: an edit makes a new `zones` array (applyOps), so the map itself is the wrong key.
const derived = new WeakMap();

/**
 * @param {any} map
 * @param {THREE.Object3D[]} blocks the registry's blocks, for the roof
 * @returns {{ grid: any, places: Record<'reception' | 'gathering' | 'kitchen' | 'roof', { x: number, z: number, face: { x: number, z: number } }[]>, staffAt: { x: number, z: number }[] }}
 *   `grid` is the open floor all their ways are on: the office and the roof when the map has one; `staffAt` the points the staff stand at on
 *   their breaks: the coffee places, the roof's and the stops of the colleagues (colleague-day.js)
 */
export function visitPlacesOf(map, blocks) {
  if (!derived.has(map.zones)) {
    const { standNear, seats } = placesOf(map), all = map.zones.flatMap(zone => zone.blocks);
    const standAt = ({ pos: [x, , z] }) => ({ ...standNear({ x, z }, []), face: { x, z } });
    const tables = [];
    for (const seat of seats.filter(({ use }) => use === 'clients')) {
      if (tables.every(table => Math.hypot(table.x - seat.stand.x, table.z - seat.stand.z) >= TABLES_APART)) tables.push({ ...seat.stand, face: { x: seat.x, z: seat.z } });
    }
    const roof = roofStandsOf(map, blocks);
    const grid = roof.grid ?? gridWithExit(map), { stops, colleagueStops } = getOffice().people;
    derived.set(map.zones, {
      grid,
      staffAt: [...coffeeSpotsOf(map), ...roof.stands, ...colleagueStops.map(name => resolveStop(map, grid, stops[name])).filter(Boolean)],
      places: {
        reception: furnitureOf(all, RECEPTION).map(standAt),
        gathering: [...all.filter(({ role }) => role === 'gathering').map(standAt), ...tables],
        kitchen: coffeeSpotsOf(map),
        roof: roof.stands
      }
    });
  }
  return derived.get(map.zones);
}
