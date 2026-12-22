// Short moments that break up an activity, such as a stretch at the desk or a jump after a good call.
// Only their names and lengths are here: agent-poses.js draws them, agent-schedule.js plays them.

import { fractionOf } from './agent-gait.js';

/**
 * `when` says what starts a moment: the beginning or the end of the activity, somebody walking past
 * ('greeting') or an announcement of good news ('news'). Without it, it comes now and then.
 * @type {Record<string, { name: string, seconds: number, when?: 'start' | 'end' | 'greeting' | 'news' }[]>}
 */
export const MOMENTS = {
  code: [
    { name: 'typeFast', seconds: 2.5 }, { name: 'think', seconds: 3.5 }, { name: 'sip', seconds: 2.5 },
    { name: 'stretch', seconds: 3 }, { name: 'cheer', seconds: 2 }, { name: 'despair', seconds: 3 }, { name: 'doze', seconds: 4 }
  ],
  calls: [
    { name: 'phone', seconds: 2.5, when: 'start' }, { name: 'pitch', seconds: 3 }, { name: 'nod', seconds: 2 },
    { name: 'joy', seconds: 2.4, when: 'end' }, { name: 'slump', seconds: 2.4, when: 'end' }
  ],
  clients: [
    { name: 'wave', seconds: 2, when: 'start' }, { name: 'show', seconds: 3.5 }, { name: 'notes', seconds: 3.5 },
    { name: 'nod', seconds: 2 }, { name: 'laugh', seconds: 2 }
  ],
  idle: [
    { name: 'stretch', seconds: 3 }, { name: 'phone', seconds: 3 }, { name: 'doze', seconds: 4 },
    { name: 'wave', seconds: 2, when: 'greeting' }, { name: 'dance', seconds: 3, when: 'news' }
  ]
};

const MOMENT_EVERY_SECONDS = 12;

/**
 * The moment a game figure is in at an instant, as applyPose takes it, or null between two of them. It comes from
 * the clock and the id alone, so every screen shows the same agent in the same moment.
 * @param {string} id
 * @param {string} activity
 * @param {number} seconds the game's clock
 */
export function momentAt(id, activity, seconds) {
  // Game figures stand: one that dozes off on its feet shows only the top of its head.
  const options = MOMENTS[activity]?.filter(({ name, when }) => !when && name !== 'doze');
  if (!options) return null;
  const slot = Math.floor(seconds / MOMENT_EVERY_SECONDS);
  const draw = trait => fractionOf(`${trait}:${id}:${slot}`);
  const { name, seconds: length } = options[Math.floor(draw('moment') * options.length)];
  const progress = (seconds - slot * MOMENT_EVERY_SECONDS - draw('at') * (MOMENT_EVERY_SECONDS - length)) / length;
  return progress >= 0 && progress < 1 ? { name, seconds: length, progress } : null;
}
