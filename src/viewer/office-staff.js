// The rest of the office (office-workers.js): the placed people who are neither the receptionist nor a colleague, and one
// invented person on each free desk chair. Each comes by the elevator, walks to their chair (or to where their block
// stands), gets up for breaks and lunch and leaves by the elevator, on a colleague's day (colleagues.js).
import { hash } from '../shared/hash.js';
import { officeLookOf } from '../shared/office-people.js';
import { workersOf } from '../shared/office-workers.js';
import { MAT } from '../scene/materials.js';
import { colleagueWalk } from './colleagues.js';
import { createCrowd } from './crowd.js';
import { SEATED_HZ, installOfficePerson } from './office-person.js';

const PHASES = 1000; // the steps of the people are spread over a second

/**
 * Install on the default look's frame loop; a person is added when the map gets their block or chair.
 * @param {any} viewer
 * @param {any} initialMap
 * @param {{ getTime?: () => Date, mugs?: { slot: (id: string) => any } }} [options] the instant the map shows, and where the mugs are drawn
 */
export function installOfficeStaff(viewer, initialMap, options) {
  const installed = new Map(), crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'staff-crowd' });
  viewer.events.addEventListener('frame', () => crowd.update(viewer.isInView));
  const mapChanged = next => {
    for (const entry of workersOf(next)) {
      if (installed.has(entry.id)) continue;
      const { model, recolour } = officeLookOf(entry);
      installed.set(entry.id, installOfficePerson(viewer, next, { key: model, name: `staff-${entry.id}`, recolour, crowd, hz: SEATED_HZ,
        phase: hash(entry.id) % PHASES / PHASES, entryOf: map => workersOf(map).find(({ id }) => id === entry.id), mugs: options?.mugs, ...colleagueWalk(entry.id) }, options));
    }
    installed.forEach(person => person.mapChanged(next));
  };
  mapChanged(initialMap);
  return { mapChanged, crowd, walkers: () => [...installed.values()].flatMap(person => person.walkers()) };
}
