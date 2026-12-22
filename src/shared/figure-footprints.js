import { worldRect } from './floor-footprints.js';
import { isShownPerson } from './office-people.js';

/** The posed cat, including its tail, seated legs and raised arms. Also encloses the fallback figure. */
function personFootprint({ seated, thumbsUp }) {
  const back = 0.45, front = seated || thumbsUp ? 0.37 : 0.30;
  return { w: thumbsUp ? 1.08 : 0.65, d: back + front, cx: 0, cz: (front - back) / 2, minY: 0 };
}

/** The map's shown people (office-people.js) in world coordinates, including the vertical range used by the drone. */
export function personObstacles(map) {
  return map.zones.flatMap(({ blocks }) => blocks.filter(isShownPerson).map(entry => ({
    ...worldRect(entry, personFootprint(entry)), bottom: entry.pos[1], top: entry.pos[1] + 1.57
  })));
}

/** Squared distance from a point to the nearest point of a rotated rectangle. */
export function distanceToFootprint({ w, d, cx, cz, cos, sin }, x, z) {
  const dx = x - cx, dz = z - cz;
  const across = Math.max(0, Math.abs(dx * cos - dz * sin) - w / 2);
  const along = Math.max(0, Math.abs(dx * sin + dz * cos) - d / 2);
  return across * across + along * along;
}

/** Whether a figure's horizontal radius and vertical range clear every placed person. */
export function clearsPeople(people, { x, z }, radius, bottom = 0, top = 1.6) {
  return people.every(person => person.top <= bottom || person.bottom >= top || distanceToFootprint(person, x, z) >= radius * radius);
}
