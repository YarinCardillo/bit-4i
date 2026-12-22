// Invented agents, for a map whose server has none yet, and the short talks they have on a timer.
// The talks are written lines (src/ui/strings.js): no model is called.
import { ACCESSORIES, COLOURS, JOBS, SPECIES } from '../shared/agent-look.js';
import { WALKS } from '../shared/agent-walk.js';
import { text } from '../ui/strings.js';

const FIRST_TALK_SECONDS = 10, SECONDS_BETWEEN = 30, SECONDS_BETWEEN_MANY = 5;
const AGENTS_PER_TALK = 8;

export const DEMO_AGENTS = [
  { id: 'demo-pixel', name: 'Pixel', look: { species: 'cat', colour: '#ff7a66', accessory: 'headphones' }, job: 'code', walk: 'lively' },
  { id: 'demo-honey', name: 'Honey', look: { species: 'bear', colour: '#f2b544', accessory: 'cap' }, job: 'clients', walk: 'calm' },
  { id: 'demo-hop', name: 'Hop', look: { species: 'bunny', colour: '#b99bf0', accessory: 'glasses' }, job: 'calls', walk: 'runner' },
  { id: 'demo-ribbit', name: 'Ribbit', look: { species: 'frog', colour: '#8fd17f', accessory: 'scarf' }, job: 'code', walk: 'dreamer' }
];

const NAME_STARTS = ['Pi', 'Mo', 'Zu', 'Ka', 'Le', 'To'], NAME_ENDS = ['lo', 'bi', 'na', 'ku', 'ri'];

/** Many invented agents of every kind, always the same ones, to see the map with a crowd on it. */
export function demoCrowd(count) {
  const at = (list, i) => list[i % list.length];
  return Array.from({ length: count }, (_, i) => ({
    id: `crowd-${i + 1}`,
    name: at(NAME_STARTS, i) + at(NAME_ENDS, i) + (i < 30 ? '' : ` ${Math.floor(i / 30) + 1}`),
    // Each list moves on at its own rhythm, so the combinations differ.
    look: { species: at(SPECIES, i), colour: at(COLOURS, i + Math.floor(i / 12)), accessory: at(ACCESSORIES, i) },
    job: at(JOBS, i),
    walk: at(WALKS, i + Math.floor(i / 5))
  }));
}

/**
 * Keeps about one conversation going for every eight agents.
 * @param {any} viewer
 * @param {any} agents what installAgents returned
 */
export function installDemoTalks(viewer, agents) {
  const talks = /** @type {string[][]} */ (text('agentDemoTalks'));
  const count = Math.max(1, Math.round(agents.list().length / AGENTS_PER_TALK));
  const tables = Array.from({ length: count }, (_, i) => ({ nextAt: FIRST_TALK_SECONDS + i, isTalking: false }));
  const rest = count > 1 ? SECONDS_BETWEEN_MANY : SECONDS_BETWEEN;
  let round = 0, turn = 0, now = 0;

  async function talk(a, b) {
    const lines = talks[round++ % talks.length];
    const meeting = await agents.meet(a.id, b.id);
    for (const [i, line] of lines.entries()) await meeting.say(i % 2 ? b.id : a.id, line);
    meeting.end();
  }

  viewer.events.addEventListener('frame', ({ elapsed }) => {
    now = elapsed;
    const table = tables.find(({ isTalking, nextAt }) => !isTalking && now >= nextAt);
    if (!table) return;
    const everyone = agents.list(), free = everyone.filter(({ partnerId }) => !partnerId);
    if (free.length < 2) return;
    // The pairs change from round to round.
    const first = turn % free.length, step = 1 + Math.floor(turn / free.length) % (free.length - 1);
    turn++;
    table.isTalking = true;
    talk(free[first], free[(first + step) % free.length]).catch(error => console.warn('demo talk', error)).finally(() => {
      table.isTalking = false;
      table.nextAt = now + rest;
    });
  });
}
