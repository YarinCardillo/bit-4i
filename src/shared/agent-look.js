// What an agent looks like: the choices of the onboarding page, checked the same way by the
// server and by the figure builder. Provisional until the character is settled.
import { fractionOf } from './agent-gait.js';

export const SPECIES = ['cat', 'bear', 'bunny', 'frog'];
/** The kinds of creature a player can pick: Germoglio, Macchinette (screen face), Lumi (antenna and pods) and Cappelli (hood and cape). */
export const FAMILIES = ['germoglio', 'macchinette', 'lumi', 'cappelli'];
/** What a family comes in: the Germogli are the four species, the Macchinette six looks (the last two glide), Lumi and Cappelli four variants (antenna, hat). */
export const VARIANTS = {
  germoglio: SPECIES,
  macchinette: ['sky', 'mint', 'coral', 'lilac', 'honey', 'rose'], // honey and rose glide on a base instead of walking
  lumi: ['pearl', 'leaf', 'double', 'ring'],
  cappelli: ['moss', 'ember', 'tide', 'plum']
};
export const COLOURS = ['#ff7a66', '#5fc4ff', '#f2b544', '#8fd17f', '#b99bf0', '#f29ac0'];
export const ACCESSORIES = ['none', 'cap', 'headphones', 'glasses', 'scarf'];
export const JOBS = ['code', 'calls', 'clients'];

/** @typedef {{ species: string, colour: string, accessory: string }} AgentLook */

/** @type {AgentLook} */
export const DEFAULT_LOOK = Object.freeze({ species: 'cat', colour: COLOURS[0], accessory: 'none' });

/**
 * The agents of a list that came from outside: whoever has no id, or the id of another, is left out,
 * and a missing name or job gets a default. Anything else than a list is an empty one.
 * @param {any} list
 */
export function agentsOf(list) {
  const ids = new Set();
  return (Array.isArray(list) ? list : []).flatMap(agent => {
    const id = agent?.id;
    if (typeof id !== 'string' || !id || ids.has(id)) return [];
    ids.add(id);
    return [{ ...agent, id, name: typeof agent.name === 'string' ? agent.name : '', job: JOBS.includes(agent.job) ? agent.job : JOBS[0] }];
  });
}

/** @typedef {{ family: string, species: string }} AgentModel species is the family's variant: a Lumi or Cappelli has no species. */

/** Whether a value from outside names a family and one of its variants that exist. */
export function isModel(value) {
  return typeof value?.family === 'string' && Object.hasOwn(VARIANTS, value.family) && VARIANTS[value.family].includes(value?.species);
}

/** The model of a player who did not choose one: the same for the same id, spread over every family and variant. */
export function defaultModel(agentId) {
  const pick = (list, trait) => list[Math.floor(fractionOf(`${trait}:${agentId}`) * list.length)];
  const family = pick(FAMILIES, 'family');
  return { family, species: pick(VARIANTS[family], 'species') };
}

/**
 * The creature of a signed-in player whose connected agent is not in the office: it waits for them by the elevator,
 * drawn with the agent's own look. Null without a connected agent, and while the agent is drawn in the office itself.
 * @param {{ you?: any, creatures: any[] }} snapshot what GET /api/game answers
 */
export function waitingCreature({ you, creatures }) {
  if (!you?.hasAgent) return null;
  const own = creatures.find(({ agentId }) => agentId === you.agentId);
  return own?.script ? null : { agentId: you.agentId, model: you.model, equippedBySlot: own?.equippedBySlot ?? {}, crowned: own?.crowned ?? false };
}

/** A valid look: unknown or missing choices fall back to the default ones. */
export function lookOf(value) {
  const pick = (list, choice, fallback) => (list.includes(choice) ? choice : fallback);
  return {
    species: pick(SPECIES, value?.species, DEFAULT_LOOK.species),
    colour: pick(COLOURS, value?.colour, DEFAULT_LOOK.colour),
    accessory: pick(ACCESSORIES, value?.accessory, DEFAULT_LOOK.accessory)
  };
}

/** Half of the figure's widest extent seen from above, in metres: the walk grid keeps this far from every obstacle. Germoglio head: 0.68 m wide. */
export const FIGURE_HALF_WIDTH = 0.34;

/** Space to turn against another figure, including the tail and moving limbs. */
export const FIGURE_PERSON_RADIUS = 0.5;
