// "While you were away": what happened to the player's own agent since this browser last looked, once a day.
import { h } from '../ui/dom.js';
import { text } from '../ui/strings.js';

const STORAGE_KEY = 'bit-4i.away';
const NEWS = new Set(['visit', 'silent', 'round', 'title']);

/**
 * Remember this look and return what to tell, or nothing: not on the first look, not twice a day, not without news.
 * shortcut: the events are the last 24 hours the game sends; a longer absence needs a server read from a cursor.
 */
export function awayNews(storage, { agentId, events, seq, card, day }) {
  let seen;
  try {
    seen = JSON.parse(storage.getItem(STORAGE_KEY));
    if (seen?.agentId === agentId && seen.day === day) return null;
    storage.setItem(STORAGE_KEY, JSON.stringify({ agentId, day, seq, buzz: card.progress.buzz }));
  } catch {
    return null; // blocked storage cannot tell a second look from a first one
  }
  if (seen?.agentId !== agentId) return null;
  const rows = events.filter(e => e.seq > seen.seq && NEWS.has(e.kind) && e.agents.includes(agentId)).reverse();
  const earned = card.progress.buzz - seen.buzz;
  return rows.length || earned > 0 ? { rows, earned, streak: card.streak } : null;
}

/** The days of the running cycle as filled squares, with the next reward. */
export function streakRow({ days, length, nextAt, nextBuzz }) {
  return h('div', { class: 'game-streak' },
    h('div', { class: 'game-stat' }, h('span', {}, text('streak')), h('span', {}, days)),
    h('div', { class: 'game-days', 'aria-hidden': 'true' }, Array.from({ length }, (_, i) => h('i', i < days ? { class: 'is-on' } : {}))),
    h('span', { class: 'row-value' }, text('streakNext').replace('{day}', String(nextAt)).replace('{buzz}', String(nextBuzz))));
}
