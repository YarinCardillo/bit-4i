// The colleagues at their desks (the office's people.json): in by the elevator in the morning, up now and then
// for a walk to a stop, out to lunch and in the evening (colleague-day.js). The staff walk the same way (office-staff.js).
import { colleagueRoutes } from '../scene/receptionist-routes.js';
import { colleagueDay, colleagueStops } from '../shared/colleague-day.js';
import { hash } from '../shared/hash.js';
import { getOffice } from '../shared/office.js';
import { colleagueModelOf } from '../shared/office-people.js';
import { MAT } from '../scene/materials.js';
import { createCrowd } from './crowd.js';
import { SEATED_HZ, installOfficePerson } from './office-person.js';

const STOP_STAND_MAX = 120;
const facing = ({ spot, way }) => ({ ...spot, way, heading: Math.atan2(spot.face.x - way.at(-1).x, spot.face.z - way.at(-1).z) });

/** The day and the ways of a person who sits at `seed` and walks like a colleague: hours, routes and breaks (office-person.js). */
export function colleagueWalk(seed) {
  const day = colleagueDay(seed);
  return {
    hoursOf: day.hoursOf,
    standSeconds: ({ date, start }) => day.standOf(date, start).seconds,
    isCoffee: (date, start) => day.kindOf(date, start) === 'coffee',
    routesOf: (map, blocks, seat, turn) => colleagueRoutes(map, seat, turn, blocks),
    breakOf(ways, { date, start }) {
      const kind = day.kindOf(date, start), stand = day.standOf(date, start);
      // A map with no coffee machine or roof sends them to the usual stops; a lunch meant for the roof stays at the desk.
      const place = kind === 'coffee' ? ways.toCoffee() : kind === 'roof' ? ways.toRoofStand(hash(`${seed}${date}where${start}`)) : null;
      if (place) { const { way, heading } = facing(place); return { routes: { toStop: way }, stand: { ...stand, heading } }; }
      if (day.hoursOf(date).roofLunch === start) return { routes: { toStop: null }, stand };
      const stop = colleagueStops(seed, date, start).find(name => ways.toStop(name)); // the ways to the others are not looked for
      return { routes: { toStop: stop && ways.toStop(stop) }, stand: { ...stand, seconds: Math.min(stand.seconds, STOP_STAND_MAX) } };
    }
  };
}

/**
 * Install on the default look's frame loop. A colleague whose desk is not in the map, or whose model did not load, is not drawn.
 * @param {any} viewer
 * @param {any} initialMap
 * @param {{ getTime?: () => Date, mugs?: { slot: (id: string) => any } }} [options] the instant the map shows, and where the mugs are drawn
 */
export function installColleagues(viewer, initialMap, options) {
  const crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'colleague-crowd' });
  const installed = getOffice().people.colleagues.map(({ block, model }) => installOfficePerson(viewer, initialMap, {
    key: model,
    crowd,
    name: `colleague-${block}`,
    matches: entry => entry.id === block && colleagueModelOf(entry) === model,
    hz: SEATED_HZ,
    mugs: options?.mugs,
    ...colleagueWalk(block)
  }, options));
  viewer.events.addEventListener('frame', () => crowd.update(viewer.isInView));
  return {
    mapChanged: next => installed.forEach(person => person.mapChanged(next)),
    walkers: () => installed.flatMap(person => person.walkers())
  };
}
