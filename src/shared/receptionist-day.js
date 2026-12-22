// A working day without three.js, the receptionist's and the colleagues': when someone comes, gets up for a break and
// goes, and where they are on the way.
import { RIDE_SECONDS } from './elevator.js';
import { getOffice } from './office.js';
import { civilMinute } from './office-location.js';

/** Her hours of an office date, in minutes from midnight: none at the weekend. */
export const receptionistHours = date => { const weekday = new Date(date).getUTCDay(); return weekday < 1 || weekday > 5 ? null : getOffice().people.receptionist?.hours ?? null; };
export const SMOKE_SECONDS = 600;
/** @type {{ seconds: number, activity: 'smoking' | 'standing' }} */
const SMOKING = { seconds: SMOKE_SECONDS, activity: 'smoking' };
const RISE_SECONDS = 1; // up from the chair to the first step, and the same to sit down

/**
 * The part of the day an instant falls in, the seconds since it began and the minute it began. 'break' lasts until the
 * next part.
 * @param {Date} time
 * @param {(date: string) => { start: number, end: number, breaks: number[], lunch?: { out: number, back: number }, offset?: number } | null} hoursOf
 *   the day's hours (minutes from midnight) of an office date, null on a day off; `lunch` is a leave and a return in
 *   the middle of the day, `offset` the seconds every part of the day is late by
 * @returns {{ name: 'away' | 'arrival' | 'break' | 'departure', elapsed: number, start: number, date: string }}
 */
export function partOfDay(time, hoursOf) {
  const civil = civilMinute(time), date = civil.slice(0, 10), hours = hoursOf(date);
  const seconds = (Number(civil.slice(11, 13)) * 60 + Number(civil.slice(14))) * 60 + time.getUTCSeconds() + time.getUTCMilliseconds() / 1000 - (hours?.offset ?? 0);
  if (!hours || seconds < hours.start * 60) return { name: 'away', elapsed: 0, start: 0, date };
  const { start: dayStart, end: dayEnd, breaks, lunch } = hours;
  const start = [dayStart, ...breaks, ...(lunch ? [lunch.out, lunch.back] : []), dayEnd].sort((a, b) => a - b).findLast(value => value * 60 <= seconds);
  const name = start === dayStart || start === lunch?.back ? 'arrival' : start === dayEnd || start === lunch?.out ? 'departure' : 'break';
  return { name, elapsed: seconds - start * 60, start, date };
}

/**
 * The receptionist's part of the day.
 * @param {Date} time
 * @returns {{ name: 'away' | 'arrival' | 'break' | 'departure', elapsed: number }}
 */
export function dayPart(time) {
  const { name, elapsed } = partOfDay(time, receptionistHours);
  return { name, elapsed };
}

const lengthOf = (from, to) => Math.hypot(to.x - from.x, to.z - from.z);
const totalLength = points => points.slice(1).reduce((sum, point, i) => sum + lengthOf(points[i], point), 0);

/** The point and heading `metres` along a polyline. */
function along(points, metres) {
  let i = 1, left = metres;
  while (i < points.length - 1 && left > lengthOf(points[i - 1], points[i])) left -= lengthOf(points[i - 1], points[i++]);
  const from = points[i - 1], to = points[i], share = Math.min(1, left / (lengthOf(from, to) || 1));
  return { x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share, heading: Math.atan2(to.x - from.x, to.z - from.z) };
}

/**
 * Her walk between the chair and the end of a route, `fromSeat` seconds away from the chair; `isBack` when she comes back.
 * @typedef {{ x: number, z: number }} Point
 * @typedef {{ activity: 'rising' | 'walking' | 'smoking' | 'standing', x: number, z: number, heading: number, seated: number, seconds?: number }
 *   | { activity: 'riding' | 'away', seated: number }} DayState `seated` goes from 1 in the chair to 0 on her feet;
 *   `seconds` is how long she has been at the ashtray; 'riding' is her ride up, which the elevator places
 * @param {Point[]} route the seat, the first step beside it, then the way
 * @param {number} speed metres per second
 * @returns {DayState}
 */
function walkState(route, fromSeat, speed, isBack) {
  if (fromSeat < RISE_SECONDS) {
    const risen = fromSeat / RISE_SECONDS;
    return { ...along(route.slice(0, 2), risen * lengthOf(route[0], route[1])), activity: 'rising', seated: 1 - risen };
  }
  const walk = route.slice(1), metres = (fromSeat - RISE_SECONDS) * speed;
  return { ...(isBack ? along(walk.toReversed(), totalLength(walk) - metres) : along(walk, metres)), activity: 'walking', seated: 0 };
}

const secondsAlong = (route, speed) => RISE_SECONDS + totalLength(route.slice(1)) / speed;

/** How long a break lasts from getting up to sitting down again: the way there, the stand and the way back. */
export const breakSeconds = (toStop, stand, speed) => 2 * secondsAlong(toStop, speed) + stand.seconds;
/** Seconds into a break at which they start back. */
export const startBackSeconds = (toStop, stand, speed) => secondsAlong(toStop, speed) + stand.seconds;

/**
 * Where she is `elapsed` seconds into a part of the day, or null at her desk. Without the way for it she is simply at
 * the desk, or gone. On a break she walks to the end of `toStop`, stays `stand.seconds` and walks back.
 * @param {ReturnType<typeof dayPart>['name']} name
 * @param {number} elapsed
 * @param {{ toStop?: Point[] | null, toAshtray?: Point[] | null, toLift?: Point[] | null }} routes all from the seat; toLift ends inside the cabin;
 *   toAshtray is the receptionist's name for toStop
 * @param {number} speed metres per second
 * @param {{ seconds: number, activity: 'smoking' | 'standing', heading?: number }} [stand] how long and doing what at the end of the way on a break, and which way they face (the way they came by default)
 * @returns {DayState | null}
 */
export function dayState(name, elapsed, { toAshtray, toStop = toAshtray, toLift }, speed, stand = SMOKING) {
  /** @type {DayState} */
  const away = { activity: 'away', seated: 0 };
  if (name === 'away') return away;
  if (name === 'departure') {
    const toDoors = toLift?.slice(0, -1); // the ride down walks her in
    return toDoors && elapsed < secondsAlong(toDoors, speed) ? walkState(toDoors, elapsed, speed, false) : away;
  }
  if (name === 'arrival') {
    if (!toLift) return null;
    if (elapsed < RIDE_SECONDS) return { activity: 'riding', seated: 0 };
    const fromSeat = RIDE_SECONDS + secondsAlong(toLift, speed) - elapsed;
    return fromSeat > 0 ? walkState(toLift, fromSeat, speed, true) : null;
  }
  if (!toStop) return null;
  const arrival = secondsAlong(toStop, speed), fromSeat = 2 * arrival + stand.seconds - elapsed;
  if (elapsed < arrival) return walkState(toStop, elapsed, speed, false);
  if (fromSeat > arrival) return { ...along(toStop.slice(1), Infinity), ...(stand.heading === undefined ? {} : { heading: stand.heading }), activity: stand.activity, seated: 0, seconds: elapsed - arrival };
  return fromSeat > 0 ? walkState(toStop, fromSeat, speed, true) : null;
}
