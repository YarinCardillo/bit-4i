// The streak of consecutive days: a small Buzz reward for whoever comes back, read from the check-ins of the ledger.
// Rewards: +2 at the 2nd check-in, +3 at the 4th, +5 at the 7th, then again;
// one missed day per cycle is forgiven and does not count.
import { post } from './buzz-ledger.js';

export const STREAK_REWARDS = { 2: 2, 4: 3, 7: 5 };
export const STREAK_DAYS = 7;
const FORGIVEN_DAYS = 1;
const DAY_MS = 24 * 60 * 60 * 1000;

const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);

/** Where the cycle stands after these check-in days, given in order: `count` from 1 to 7, `missed` days inside it. */
function cycle(days) {
  let count = 0, missed = 0, last = null;
  for (const day of days) {
    const gap = last ? daysBetween(last, day) - 1 : 0;
    if (count === STREAK_DAYS || missed + gap > FORGIVEN_DAYS) [count, missed] = [0, 0];
    else missed += gap;
    count++;
    last = day;
  }
  return { count, missed, last };
}

// Check-ins are written in time order, one a day.
const checkIns = (draft, agentId) => draft.ledger.filter(e => e.agentId === agentId && e.reason === 'checkIn').map(e => e.day);

/** Pay today's reward, if today's check-in reaches one. */
export function payStreak(draft, agentId, day, at) {
  const reward = STREAK_REWARDS[cycle(checkIns(draft, agentId)).count];
  if (reward) post(draft, agentId, day, at, 'streak', reward, null);
}

/** The streak as it stands on `today`, and the next reward. A broken or finished cycle shows the one about to start. */
export function streakOf(draft, agentId, today) {
  const { count, missed, last } = cycle(checkIns(draft, agentId));
  const gap = last && last !== today ? daysBetween(last, today) - 1 : 0;
  const isOver = missed + gap > FORGIVEN_DAYS || (count === STREAK_DAYS && last !== today);
  const days = isOver ? 0 : count;
  const nextAt = Number(Object.keys(STREAK_REWARDS).find(n => Number(n) > days) ?? Object.keys(STREAK_REWARDS)[0]);
  return { days, length: STREAK_DAYS, nextAt, nextBuzz: STREAK_REWARDS[nextAt] };
}
