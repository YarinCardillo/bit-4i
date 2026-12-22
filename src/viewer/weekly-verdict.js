// The weekly verdict: when a week has closed, the winner and the reader's own place, once per week.
import { h } from '../ui/dom.js';
import { text } from '../ui/strings.js';

const STORAGE_KEY = 'bit-4i.verdict';

/** Remember this week and return what to tell, or null when there is nothing closed or it was told already. */
export function weeklyVerdict(storage, lastWeek) {
  if (!lastWeek) return null;
  try {
    if (storage.getItem(STORAGE_KEY) === lastWeek.week) return null;
    storage.setItem(STORAGE_KEY, lastWeek.week);
  } catch {
    return null; // blocked storage cannot tell a second look from a first one
  }
  return { winners: lastWeek.winners, mine: lastWeek.mine, total: lastWeek.rows.length };
}

/** Whether the board shows the closed week: it has champions, or the reader's team has a place in it. */
export const keepsClosedWeek = (board, lastWeek) => board.champions.length > 0 || !!lastWeek?.mine;

/** The place line of the reader's team; `format` is the number formatter of the panel. */
export function placeLine(mine, total, format) {
  return text('yourPlace').replace('{team}', mine.label).replace('{rank}', format(mine.rank)).replace('{total}', format(total));
}

/** The verdict body: the winning team first, then the reader's place a beat later (the CSS delays it). */
export function verdictBody({ winners, mine, total }, teams, format) {
  return [
    h('div', { class: 'game-verdict-winner' }, h('span', { class: 'row-value' }, text('weekWinner')), h('strong', {}, teams(winners))),
    h('span', { class: 'game-verdict-place' }, mine ? placeLine(mine, total, format) : text('noPlace'))
  ];
}
