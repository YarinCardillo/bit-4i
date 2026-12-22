import { solarPosition } from '../src/viewer/map-clock.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const POLAR_EVENING = 18 * 60;

/** Local date and its Monday, independent of the server's own time zone. */
export function mapDate(at, zone) {
  const day = new Intl.DateTimeFormat('sv-SE', { timeZone: zone }).format(at);
  const date = new Date(day);
  const sinceMonday = (date.getUTCDay() + 6) % 7;
  return { day, week: new Date(+date - sinceMonday * DAY).toISOString().slice(0, 10) };
}

// Find the first instant matching a boundary between two samples.
function crossing(before, after, reached) {
  while (after - before > 1) {
    const middle = Math.floor((before + after) / 2);
    if (reached(middle)) after = middle;
    else before = middle;
  }
  return after;
}

// Offset of the zone's wall clock from UTC at an instant, in milliseconds.
function offsetAt(at, dates, wall) {
  return Date.parse(`${dates.format(at)}T${wall.format(at)}:00Z`) - Math.floor(at / MINUTE) * MINUTE;
}

// Sample from the start of the day so a repeated hour uses the first occurrence.
// A skipped minute runs at the first valid minute after the jump.
function localMinute(start, end, minute, dates, wall) {
  const reached = (at) => {
    const [hour, min] = wall.format(at).split(':').map(Number);
    return hour * 60 + min >= minute;
  };
  // Each offset in force during the day gives one candidate instant; the earliest that reads right is the first occurrence.
  const label = `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`;
  const day = dates.format(start);
  const exact = [offsetAt(start, dates, wall), offsetAt(end - 1, dates, wall)]
    .map((offset) => Date.parse(`${day}T${label}:00Z`) - offset)
    .filter((at) => at >= start && at < end && dates.format(at) === day && wall.format(at) === label);
  if (exact.length) return Math.min(...exact);
  if (reached(start)) return start;
  for (let at = start; at < end; at += HOUR) {
    const next = Math.min(at + HOUR - MINUTE, end - 1);
    if (reached(next)) return crossing(at - 1, next, reached);
  }
  return end - 1;
}

function sunset(start, end, location, dates, wall) {
  const elevation = (at) => solarPosition(new Date(at), location).sunElevation;
  const below = (at) => elevation(at) <= 0;
  for (let at = start; at < end; at += HOUR) {
    const next = Math.min(at + HOUR, end - 1);
    if (!below(at) && below(next)) return crossing(at, next, below);
  }
  // The sun can dip below the horizon and rise again between two samples: refine the lowest sample.
  let lowest = start;
  for (let at = start; at < end; at += HOUR) {
    if (elevation(at) < elevation(lowest)) lowest = at;
  }
  let low = Math.max(start, lowest - HOUR), high = Math.min(end - 1, lowest + HOUR);
  while (high - low > MINUTE) {
    const a = low + Math.floor((high - low) / 3), b = high - Math.floor((high - low) / 3);
    if (elevation(a) < elevation(b)) high = b;
    else low = a;
  }
  const bottom = Math.floor((low + high) / 2), before = Math.max(start, bottom - HOUR);
  if (below(bottom) && !below(before)) return crossing(before, bottom, below);
  // Even a day without a horizon crossing has one ritual.
  return localMinute(start, end, POLAR_EVENING, dates, wall);
}

/** Return calendar boundaries and rituals in (fromExclusive, throughInclusive]. */
export function advance(fromExclusive, throughInclusive, schedule, zone, location) {
  const { time } = schedule;
  if (schedule.name !== 'ritual' || (time !== 'sunset' && !(Number.isInteger(time) && time >= 0 && time < 1440))) {
    throw new RangeError('Expected a ritual at sunset or a local minute from 0 to 1439');
  }
  const dates = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
  const wall = new Intl.DateTimeFormat('sv-SE', { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const ticks = [];
  const first = dates.format(fromExclusive);
  let start = crossing(fromExclusive - 2 * DAY, fromExclusive, (at) => dates.format(at) === first);
  while (start <= throughInclusive) {
    const { day, week } = mapDate(start, zone);
    const end = crossing(start, start + 2 * DAY, (at) => dates.format(at) !== day);
    if (start > fromExclusive) ticks.push({ at: start, day, week, kind: 'midnight' });
    const at = time === 'sunset' ? sunset(start, end, location, dates, wall) : localMinute(start, end, time, dates, wall);
    if (at > fromExclusive && at <= throughInclusive) ticks.push({ at, day, week, kind: 'ritual' });
    start = end;
  }
  return ticks;
}
