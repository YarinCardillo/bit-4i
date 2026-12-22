// Everybody's working day, from their seed (the id of their desk): in by the elevator between 7:30 and 9:30, a walk to
// a coffee (half of them), the roof or a stop of the office every 35 to 50 minutes, half of them out to lunch (some
// eat on the roof instead), out between 17:30 and 23:00 (most early). At the weekend one in eight comes, 10:00 to 18:00. The same on every screen, as every choice
// is hashed from the seed and the date.
import { hash } from './hash.js';
import { getOffice } from './office.js';

const ARRIVE_FROM = 450, ARRIVE_SPREAD = 120;
const LEAVE_FROM = 1050, LEAVE_SPREAD = 330, DRAWS = 10000; // the share gone by a time grows with the square root of the time since 17:30
const WEEKEND_HOURS = { start: 600, end: 1080 }, WEEKEND_ONE_IN = 8;
const LUNCH_OUT_FROM = 735, LUNCH_OUT_SPREAD = 91, LUNCH_AWAY_FROM = 35, LUNCH_AWAY_SPREAD = 31;
const SECONDS_SPREAD = 60;
const FIRST_BREAK_AFTER = 30, FIRST_BREAK_SPREAD = 15;
const BREAK_GAP_FROM = 35, BREAK_GAP_SPREAD = 16;
const LAST_BREAK_BEFORE = 20; // minutes before they leave, for lunch or for the day
const STAND_FROM = 40, STAND_SPREAD = 81; // seconds at the stop
const COFFEE_STAND_FROM = 30, COFFEE_STAND_SPREAD = 31;
const ROOF_STAND_FROM = 180, ROOF_STAND_SPREAD = 301;
const ROOF_LUNCH_STAND_FROM = 900, ROOF_LUNCH_STAND_SPREAD = 601;
// The weather is not known where a day is worked out (it is a pure function of the date): the roof is for the daylight hours of a winter day, whatever the sky.
const ROOF_FROM = 600, ROOF_UNTIL = 960, ROOF_BREAK_ONE_IN = 4, ROOF_LUNCH_ONE_IN = 3;
// The low bits of a hash follow the last characters of the text alone, so a yes or no that must change with the date reads the high ones.
const highBits = text => hash(text) >>> 16;
const isByDay = minute => minute >= ROOF_FROM && minute < ROOF_UNTIL;
const MOST_REMEMBERED = 32; // answers kept per question: a few days of breaks

/** The stops a break at `start` (minutes) may walk to, the chosen one first: a map without the first or with no way to it takes the next. */
export const colleagueStops = (seed, date, start) => {
  const stops = getOffice().people.colleagueStops, first = hash(`${seed}${date}stop${start}`) % stops.length;
  return stops.map((_, i) => stops[(first + i) % stops.length]);
};

/**
 * @param {string} seed
 * @returns {{ hoursOf: (date: string) => { start: number, end: number, breaks: number[], lunch?: { out: number, back: number }, roofLunch?: number, offset: number } | null,
 *   kindOf: (date: string, start: number) => 'coffee' | 'roof' | 'stop',
 *   standOf: (date: string, start: number) => { seconds: number, activity: 'standing' } }}
 */
export function colleagueDay(seed) {
  // Asked on every step of every person, and a break's answer never changes: the last few are kept.
  const remembered = work => {
    const answers = new Map();
    return (date, start) => {
      const key = `${date} ${start}`;
      if (!answers.has(key)) {
        if (answers.size >= MOST_REMEMBERED) answers.delete(answers.keys().next().value);
        answers.set(key, work(date, start));
      }
      return answers.get(key);
    };
  };
  let known = { date: '', hours: null };
  const day = {
    // Asked on every step of every person: the day is worked out once.
    hoursOf(date) {
      if (known.date === date) return known.hours;
      const weekday = new Date(date).getUTCDay(), isWeekend = weekday < 1 || weekday > 5;
      if (isWeekend && highBits(`${seed}${date}weekend`) % WEEKEND_ONE_IN) return (known = { date, hours: null }).hours;
      const u = hash(`${seed}${date}out`) % DRAWS / DRAWS;
      const { start, end } = isWeekend ? WEEKEND_HOURS : { start: ARRIVE_FROM + hash(`${seed}${date}in`) % ARRIVE_SPREAD, end: LEAVE_FROM + Math.floor(LEAVE_SPREAD * u * u) };
      const out = LUNCH_OUT_FROM + hash(`${seed}${date}lunch`) % LUNCH_OUT_SPREAD;
      const lunch = highBits(`${seed}${date}goes`) % 2 ? undefined : { out, back: out + LUNCH_AWAY_FROM + hash(`${seed}${date}away`) % LUNCH_AWAY_SPREAD };
      const breaks = [];
      let at = start + FIRST_BREAK_AFTER + hash(`${seed}${date}first`) % FIRST_BREAK_SPREAD;
      for (; at < end - LAST_BREAK_BEFORE; at += BREAK_GAP_FROM + hash(`${seed}${date}gap${at}`) % BREAK_GAP_SPREAD) {
        if (!lunch || at <= lunch.out - LAST_BREAK_BEFORE || at > lunch.back) breaks.push(at);
      }
      // A lunch on the roof is a long break: they stay in the building.
      const roofLunch = lunch && isByDay(lunch.out) && highBits(`${seed}${date}roof-lunch`) % ROOF_LUNCH_ONE_IN === 0 ? lunch.out : undefined;
      if (roofLunch) breaks.push(roofLunch);
      breaks.sort((a, b) => a - b);
      known = { date, hours: { start, end, breaks, lunch: roofLunch ? undefined : lunch, roofLunch, offset: hash(`${seed}${date}second`) % SECONDS_SPREAD } };
      return known.hours;
    },
    kindOf: remembered((date, start) => {
      if (day.hoursOf(date)?.roofLunch === start) return 'roof';
      if (highBits(`${seed}${date}coffee${start}`) % 2) return 'coffee';
      return isByDay(start) && highBits(`${seed}${date}roof${start}`) % ROOF_BREAK_ONE_IN === 0 ? 'roof' : 'stop';
    }),
    standOf: remembered((date, start) => {
      const [from, spread] = day.hoursOf(date)?.roofLunch === start ? [ROOF_LUNCH_STAND_FROM, ROOF_LUNCH_STAND_SPREAD]
        : { coffee: [COFFEE_STAND_FROM, COFFEE_STAND_SPREAD], roof: [ROOF_STAND_FROM, ROOF_STAND_SPREAD], stop: [STAND_FROM, STAND_SPREAD] }[day.kindOf(date, start)];
      return { seconds: from + hash(`${seed}${date}stand${start}`) % spread, activity: /** @type {'standing'} */ ('standing') };
    })
  };
  return day;
}
