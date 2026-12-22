// Which placed people of a map are drawn, and which take room. Every `person` block but the `hidden` ones is a human of the office: the
// receptionist and the colleagues of the office's people.json by their own looks and ways, the others (office-staff.js, with the invented workers of office-workers.js) at their chair or where
// the block stands, in one of the three models and colours chosen from the id, so every screen agrees.
import { hash } from './hash.js';
import { originalId } from './map-ops.js';
import { getOffice } from './office.js';

const MODELS = ['ponytail', 'tuft', 'stocky'];
const SKIN = ['#dba173', '#c68a5a', '#a86a42', '#7d4a2b', '#4d2a17'];
const HAIR = ['#2b1a12', '#5a2e14', '#8a5a2b', '#c9a050', '#a8321e', '#1c1c24', '#8c8c94', '#d8d2c0'];
const TOP = ['#1d4ed8', '#b91c1c', '#15803d', '#a21caf', '#d97706', '#0f766e', '#475569', '#e5e7eb', '#be185d', '#4338ca', '#65a30d', '#0e7490'];
const BOTTOM = ['#1e293b', '#334155', '#44403c', '#1e3a5f', '#3f3f46', '#6b5b45'];

const pick = (list, id, part) => list[hash(`${id}${part}`) % list.length];

/** One of the three models and the colours of skin, hair, top and trousers, all from a block's id. */
export const lookOf = id => ({ model: pick(MODELS, id, 'model'), recolour: { skin: pick(SKIN, id, 'skin'), hair: pick(HAIR, id, 'hair'), top: pick(TOP, id, 'top'), bottom: pick(BOTTOM, id, 'bottom') } });

/** The seated person the office names as its receptionist, or a copy of her. */
export const isReceptionist = entry => entry.kind === 'person' && originalId(entry.id ?? '') === getOffice().people.receptionist?.block && Boolean(entry.seated);

/** The model of a seated colleague's desk (a key of src/data/people.json), or undefined. */
export const colleagueModelOf = entry => entry.kind === 'person' && entry.seated
  ? getOffice().people.colleagues.find(({ block }) => block === entry.id)?.model : undefined;

/** Whether a placed person takes room on the floor for the cleaner, the drone and the agents: the receptionist and the colleagues, who get up and walk. The others (office-staff.js) walk too, but take no room here: the map keeps their own place. */
export const isShownPerson = entry => isReceptionist(entry) || colleagueModelOf(entry) !== undefined;

const isPerson = entry => entry.kind === 'person';

// Somebody who stands in the only way through: drawn, everybody walks through them; as an obstacle, they close it.
const isHidden = entry => getOffice().people.hidden.includes(entry.id);

/**
 * The look of a person who is neither the receptionist nor a colleague. Undefined for those, who have their own, and for
 * the one who is not drawn.
 * @returns {{ model: string, recolour: { skin: string, hair: string, top: string, bottom: string } } | undefined}
 */
export const officeLookOf = entry => isPerson(entry) && !isShownPerson(entry) && !isHidden(entry) ? lookOf(entry.id) : undefined;
