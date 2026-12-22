// Where each visitor of a day stands, so that nobody stands in somebody else: around every place the spots one can stand
// at (open floor, in plain reach, ROOM apart), and each visit given the first spot nobody holds while it is there. Pure:
// a function of the date and the map, as the visits are, so every screen sees the same people at the same spot.
import { RIDE_SECONDS } from './elevator.js';
import { hasClearWay, snapToGrid } from './walk-grid.js';
import { visitsOf } from './visit-day.js';

export const ROOM = 1.1; // metres from one who stands to the next: two people need one (FIGURE_PERSON_RADIUS)
const REACH = 3.3, RING = ROOM / 2, MOST_SPOTS = 8; // metres a spot may be from its place, between the rings looked at, and spots kept per place
const PAIR_REACH = 1.5 * ROOM; // the second of a pair stands this close to the first at most
const LEG_SLACK = 60; // seconds a walk may take beyond the plan: the walks are not known where the day is shared out
const EPSILON = 1e-6;

const apart = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const spotsOfPlace = new WeakMap();

/**
 * @typedef {{ x: number, z: number }} Point
 * @typedef {{ place: Point, x: number, z: number }} Stand where a visitor stands at one stop
 */

/**
 * @param {{ grid: any, places: Record<string, Point[]>, staffAt: Point[] }} here the open floor, the places by kind, and the points the staff
 *   stand at on their breaks (which no visitor is given, nor the floor ROOM around them)
 */
export function createVisitSpots({ grid, places, staffAt }) {
  /** The spots around a place, nearest first; none when no way leads to it. */
  function spotsAround(place) {
    if (!spotsOfPlace.has(place)) {
      const main = snapToGrid(grid, place), candidates = main ? [main] : [];
      for (let radius = RING; main && radius <= REACH; radius += RING) {
        for (let i = 0, count = Math.ceil(2 * Math.PI * radius / RING); i < count; i++) {
          const wanted = { x: main.x + Math.sin(2 * Math.PI * i / count) * radius, z: main.z + Math.cos(2 * Math.PI * i / count) * radius }, spot = snapToGrid(grid, wanted);
          if (spot && apart(spot, wanted) < ROOM / 4 && hasClearWay(grid, main, spot)) candidates.push(spot);
        }
      }
      const spots = [];
      for (const spot of candidates.sort((a, b) => apart(a, main) - apart(b, main))) {
        if (spots.length < MOST_SPOTS && [...spots, ...staffAt].every(other => apart(other, spot) >= ROOM - EPSILON)) spots.push(spot);
      }
      spotsOfPlace.set(place, spots);
    }
    return spotsOfPlace.get(place);
  }

  return {
    /**
     * Each visit's stands, one per stop (null where the stop is left out: every place of its kind was full), by visit id; the second of a pair
     * has the stands beside the first's. A visit holds a spot from the earliest it can get there until the latest it can leave, walks allowed for.
     * @param {string} date
     * @param {{ isStill?: boolean, includes?: (visit: import('./visit-day.js').Visit) => boolean }} [options] `isStill`: nobody walks, each stands
     *   at their first place all their stay
     * @returns {Map<number, (Stand | null)[]>}
     */
    standsOf(date, { isStill = false, includes = () => true } = {}) {
      const all = visitsOf(date), held = [], stands = new Map();
      const isFree = (spot, from, to) => held.every(other => other.to <= from || other.from >= to || apart(other, spot) >= ROOM - EPSILON);
      const leaders = all.filter(visit => !visit.isFollower && includes(visit)).sort((a, b) => a.arrive - b.arrive || a.id - b.id);
      for (const leader of leaders) {
        const party = [leader, ...(leader.partner === null ? [] : [all[leader.partner]])], ahead = isStill ? 1 : leader.stops.length;
        let planned = 0, kept = 0; // the stops left out take no time: the next come earlier
        for (const { id } of party) stands.set(id, []);
        for (let i = 0; i < ahead; i++) {
          const stop = leader.stops[i], from = leader.arrive + (isStill ? 0 : planned);
          const to = isStill ? leader.arrive + leader.stay : Math.max(...party.map(({ arrive }) => arrive)) + planned + stop.seconds + RIDE_SECONDS + (kept + 1) * LEG_SLACK;
          const options = places[stop.kind], found = [];
          for (let j = 0; j < options.length && !found.length; j++) {
            const place = options[(stop.pick + j) % options.length], free = spotsAround(place).filter(spot => isFree(spot, from, to));
            for (const first of free) {
              const second = party.length === 1 ? first : free.filter(spot => spot !== first && apart(spot, first) <= PAIR_REACH && hasClearWay(grid, first, spot)).sort((a, b) => apart(a, first) - apart(b, first))[0];
              if (second) { found.push({ place, first, second }); break; }
            }
          }
          const [one] = found;
          if (one) {
            planned += stop.seconds;
            kept++;
            for (const spot of party.length === 1 ? [one.first] : [one.first, one.second]) held.push({ x: spot.x, z: spot.z, from, to });
          }
          party.forEach((visit, k) => stands.get(visit.id).push(one ? { place: one.place, x: (k ? one.second : one.first).x, z: (k ? one.second : one.first).z } : null));
        }
      }
      return stands;
    }
  };
}
