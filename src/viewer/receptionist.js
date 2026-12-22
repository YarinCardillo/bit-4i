// The receptionist at her desk, on her breaks, and coming and going by the elevator (office-person.js): in the office's own model
// with her cigarette, or as one of the engine's people on a colleague's breaks.
import { receptionistRoutes } from '../scene/receptionist-routes.js';
import { getOffice } from '../shared/office.js';
import { isReceptionist, lookOf } from '../shared/office-people.js';
import { SMOKE_SECONDS, receptionistHours } from '../shared/receptionist-day.js';
import { createCigarette } from './cigarette.js';
import { colleagueWalk } from './colleagues.js';
import { installOfficePerson } from './office-person.js';

const smoking = clip => ({
  standSeconds: SMOKE_SECONDS,
  routesOf: receptionistRoutes,
  breakOf: ways => ({ routes: { toAshtray: ways.toAshtray } }),
  createCigarette: ({ scene, camera, material, root }) => createCigarette({ scene, camera, material, clip,
    hand: root.getObjectByName('cigarette'), mouth: root.getObjectByName('mouth') })
});

/** @returns {import('./office-person.js').Role} */
function roleOf({ block = '', model = undefined } = {}, mugs) {
  const { model: key, recolour } = lookOf(block);
  return {
    name: 'receptionist',
    matches: isReceptionist,
    ...(model ? { own: model } : { key, recolour }),
    ...(model?.smoke ? smoking(model.smoke) : { ...colleagueWalk(block), mugs }),
    hoursOf: receptionistHours
  };
}

/**
 * Install on the default look's frame loop. Without the model she is not drawn.
 * @param {any} viewer
 * @param {any} initialMap
 * @param {{ getTime?: () => Date, mugs?: { slot: (id: string) => any } }} [options] the instant the map shows, and where the mugs are drawn
 */
export function installReceptionist(viewer, initialMap, options) {
  const { receptionist } = getOffice().people, person = installOfficePerson(viewer, initialMap, roleOf(receptionist, options?.mugs), options);
  return receptionist?.model?.smoke ? person : { ...person, breakAt: () => null }; // the TV follows her to a cigarette only
}
