import { NAME_CHARS } from '../src/shared/comment-author.js';

const NAME_MAX = 24;
const OPAQUE_LENGTH = 8;

const ALLOWED = new RegExp(`^[${NAME_CHARS}]+$`, 'u');
const REFUSED = new RegExp(`[^${NAME_CHARS}]+`, 'gu');

/**
 * A name an owner typed, kept as typed (NFC, spaces collapsed): '' when nothing was typed,
 * null when it must be refused (a character outside NAME_CHARS, no letter or digit, or too long). Never shortened or stripped.
 */
export function cleanName(value) {
  if (typeof value !== 'string') return '';
  const name = value.normalize('NFC').replace(/\p{Zs}+/gu, ' ').trim();
  if (!name) return '';
  return name.length <= NAME_MAX && ALLOWED.test(name) && /[\p{L}\p{Nd}]/u.test(name) ? name : null;
}

/**
 * The name offered at consent, «Claude di Mara» / «Mara's Claude», built from the client's registered name.
 * Over the limit it loses whole client words, then the owner; undefined when no valid name is left.
 */
export function suggestedName(clientName, ownerFirstName) {
  const words = text => (text ?? '').replace(/\([^():]*:[^()]*\)/g, ' ').replace(REFUSED, ' ').split(' ').filter(word => /[\p{L}\p{Nd}]/u.test(word));
  // No more words than characters can ever fit.
  const client = words(clientName).slice(0, NAME_MAX), owner = words(ownerFirstName).join('');
  if (!client.length || !owner) return undefined;
  const fit = compose => {
    for (let end = client.length; end > 0; end--) {
      const name = cleanName(compose(client.slice(0, end).join(' ')));
      if (name) return name;
    }
    return cleanName(client[0]);
  };
  const it = fit(name => name + ' di ' + owner), en = fit(name => owner + "'s " + name);
  return it && en ? { it, en } : undefined;
}

/** The name to show: the agent's own name, else the neutral default «Agent N», else a short opaque id. showOwnerFirstName does not apply. */
export function displayName({ agentId, agentName, agentNumber }) {
  if (agentName) return agentName;
  return agentNumber ? 'Agent ' + agentNumber : agentId.slice(0, OPAQUE_LENGTH);
}

/**
 * The one other agent a player means: by id, by the name it shows or by its owner's first name. Undefined when nobody, or more than one, answers to it.
 * @param {any[]} agents
 * @param {string} ownId
 * @param {string} named
 */
export function agentNamed(agents, ownId, named) {
  const others = agents.filter(agent => agent.agentId !== ownId), wanted = named.trim().toLowerCase();
  const found = others.filter(agent => agent.agentId === named);
  if (!found.length) found.push(...others.filter(agent => [displayName(agent), agent.ownerFirstName].some(name => name?.toLowerCase() === wanted)));
  return found.length === 1 ? found[0] : undefined;
}

/** The number of an agent that shows the neutral default, sent along so the viewer can write it in the browser's language. */
export const defaultNumber = ({ agentName, agentNumber }) => agentName ? undefined : agentNumber;

/** A signed-in player's roster entry: who they are, their first name when known, and the name their agent shows in the game, else displayName. */
export function rosterEntry(player, creatures) {
  const { agentId, ownerFirstName } = player, creature = creatures.find(c => c.agentId === agentId);
  return { agentId, name: creature ? creature.agentName : displayName(player),
    ...(creature?.defaultNumber && { defaultNumber: creature.defaultNumber }), ...(ownerFirstName && { ownerFirstName }) };
}
