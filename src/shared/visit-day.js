// The visitors of a day, from the date alone: who comes by the elevator when, how long they stay, whom they come with and
// which places they visit (kinds of place; the viewer finds each one on the map). Pure: every screen sees the same people.
import { hash } from './hash.js';

const MINUTE = 60;
// Ten bodies take turns at being visitors: each comes, stays a while, goes, and comes back later as the next one. More would
// only weigh on the page, as every body is skinned and posed. Six come alone, the others in two pairs.
export const VISITOR_BODIES = 10;
const PARTIES = [[0], [1], [2], [3], [4], [5], [6, 7], [8, 9]], WEEKEND_PARTIES = 3;
const DAY = { from: 540 * MINUTE, to: 1170 * MINUTE }; // 9:00 to 19:30
const FULL = { from: 600 * MINUTE, to: 1080 * MINUTE }; // before 10:00 and after 18:00 every other visit is left out
const FIRST_WITHIN = 40 * MINUTE;
const GAP = { least: 12 * MINUTE, most: 34 * MINUTE }; // longer than a visit can run over its plan (visitors.js)
const WEEKEND_FROM = 660 * MINUTE, WEEKEND_GAP = 100 * MINUTE;
const STAY = { least: 15 * MINUTE, most: 50 * MINUTE }; // seconds
const WALK_ALLOWANCE = 40; // seconds a leg is expected to take, when the stay is shared out
const ROOF_FROM = 10 * 3600, ROOF_UNTIL = 16 * 3600; // daylight, whatever the weather: see colleague-day.js
const FOLLOW_SECONDS = 3; // the second of a pair is this far behind
const PICKS = ['gathering', 'gathering', 'kitchen', 'roof']; // after the reception: a table twice as likely
const highBits = text => hash(text) >>> 16;

const cache = new Map(), MOST_DATES = 7;

/**
 * @typedef {{ kind: 'reception' | 'gathering' | 'kitchen' | 'roof', seconds: number, pick: number }} Stop `pick` chooses among
 *   the places of its kind
 * @typedef {{ date: string, id: number, body: number, partner: number | null, isFollower: boolean, arrive: number, stay: number, stops: Stop[] }} Visit
 *   `id` is its place in the day's list and `partner` the other's; times are seconds from midnight in the office; a follower arrives a few seconds after their partner
 */

/** @returns {Visit[]} the day's visits */
export function visitsOf(date) {
  if (cache.has(date)) return cache.get(date);
  const weekday = new Date(date).getUTCDay(), isWeekend = weekday < 1 || weekday > 5, visits = [];
  const within = (seed, { least, most }) => least + highBits(`${date}${seed}`) % (most - least + 1);
  const add = (party, arrive, stay) => {
    const seed = `${party[0]}-${Math.floor(arrive)}`, leader = visits.length, stops = stopsOf(date, { seed, arrive, stay });
    party.forEach((body, i) => visits.push({ date, id: leader + i, body, partner: party.length > 1 ? leader + 1 - i : null, isFollower: i > 0, arrive: arrive + i * FOLLOW_SECONDS, stay, stops }));
  };
  PARTIES.forEach((party, i) => {
    if (isWeekend) {
      if (i < WEEKEND_PARTIES) add(party, WEEKEND_FROM + i * WEEKEND_GAP + within(`when${i}`, { least: 0, most: WEEKEND_GAP / 2 }), within(`stay${i}`, STAY));
      return;
    }
    let arrive = DAY.from + within(`first${i}`, { least: 0, most: FIRST_WITHIN });
    for (let turn = 0; ; turn++) {
      const stay = within(`stay${i}-${turn}`, STAY);
      if (arrive + stay > DAY.to) return;
      const isQuiet = arrive < FULL.from || arrive >= FULL.to;
      if (!isQuiet || highBits(`${date}quiet${i}-${turn}`) % 2) add(party, arrive, stay);
      arrive += stay + within(`gap${i}-${turn}`, GAP);
    }
  });
  if (cache.size > MOST_DATES) cache.clear();
  cache.set(date, visits);
  return visits;
}

/** The visit a body is on at a time (seconds from midnight), or the last one it began; undefined before its first. */
export const visitAt = (date, body, seconds) => visitsOf(date).findLast(visit => visit.body === body && visit.arrive <= seconds);

function stopsOf(date, { seed, arrive, stay }) {
  const count = 2 + hash(`${date}${seed}count`) % 3, kinds = ['reception'];
  for (let i = 1; i < count; i++) {
    const options = PICKS.filter(kind => kind !== kinds.at(-1) && (kind !== 'roof' || (arrive >= ROOF_FROM && arrive < ROOF_UNTIL)));
    kinds.push(options[hash(`${date}${seed}kind${i}`) % options.length]);
  }
  const weights = kinds.map((_, i) => 1 + (hash(`${date}${seed}dwell${i}`) % 100) / 100), total = weights.reduce((a, b) => a + b, 0);
  const dwelling = stay - WALK_ALLOWANCE * (count + 1);
  return kinds.map((kind, i) => ({ kind, seconds: Math.floor(dwelling * weights[i] / total), pick: hash(`${date}${seed}pick${i}`) }));
}

/** How many visitors the plan has in the building at a time (seconds from midnight), the walks being as long as allowed. */
export function visitorsAround(date, seconds) {
  return visitsOf(date).filter(({ arrive, stay }) => arrive <= seconds && seconds < arrive + stay).length;
}
