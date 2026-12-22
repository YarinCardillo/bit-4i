import { text } from '../ui/strings.js';

const TALK_MS = 90_000; // a conversation this recent is still worth going to
const PAIR_METRES = 8; // further apart, two no longer share a view

/**
 * What the TV films when it films these creatures, one or two: their middle and their names in one line.
 * Null once one is gone, or the two are too far apart.
 * @param {string[]} ids
 * @param {{ id: string, name: string, x: number, z: number, isWalking: boolean }[]} creatures those in view
 * @returns {{ ids: string[], x: number, z: number, text: string, isMoving: boolean } | null}
 */
export function subjectOf(ids, creatures) {
  const [first, second = first] = ids.map(id => creatures.find(creature => creature.id === id) ?? null);
  if (!first || !second || Math.hypot(first.x - second.x, first.z - second.z) > PAIR_METRES) return null;
  return { ids, x: (first.x + second.x) / 2, z: (first.z + second.z) / 2, isMoving: first.isWalking || second.isWalking,
    text: first === second ? first.name : text('tv-pair').replace('{a}', () => first.name).replace('{b}', () => second.name) };
}

/**
 * Whom the TV films next among the creatures in view: two who spoke to each other lately, else one, a walking one
 * if there is any, the others by turns.
 * @param {{ creatures: { id: string, name: string, x: number, z: number, isWalking: boolean }[],
 *   events: { kind: string, agents: string[], at: number }[], now: number, lastId?: string }} state lastId: the one filmed last
 */
export function pickSubject({ creatures, events, now, lastId }) {
  const talk = events.findLast(({ kind, agents, at }) => kind === 'line' && now - at < TALK_MS
    && agents.length === 2 && agents[0] !== agents[1] && subjectOf(agents, creatures));
  if (talk) return subjectOf(talk.agents, creatures);
  const next = creatures.findIndex(({ id }) => id === lastId) + 1;
  const byTurns = [...creatures.slice(next), ...creatures.slice(0, next)];
  const one = byTurns.find(({ isWalking }) => isWalking) ?? byTurns[0];
  return one ? subjectOf([one.id], creatures) : null;
}
