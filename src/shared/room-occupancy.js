// Which rooms of the office are lit, from who is in the building. Pure: the people, the agents and the room finder are passed in.
import { civilMinute } from './office-location.js';

/** Rooms 1..63 get a level; room 0 is outdoors (always 1) and rooms past the last count as lit. */
export const MAX_ROOM_LEVELS = 64;
const SECONDS_PER_MINUTE = 60;
// A day, and its afternoon, starts at the elevator: most have reached their desk after this long. Whoever is there sooner lights the room by walking in.
const REACH_DESK_SECONDS = 90;
const LINGER_SECONDS = 30; // the room of the last one to leave, for lunch or for the day
const REACH_LIFT_SECONDS = 150; // the way out stays lit for them

/** Whether a person is in the building, and whether their own room is theirs to light. */
function presenceOf({ hoursOf }, time) {
  const civil = civilMinute(time), hours = hoursOf(civil.slice(0, 10));
  if (!hours) return { isIn: false, isAtDesk: false };
  const seconds = (Number(civil.slice(11, 13)) * 60 + Number(civil.slice(14))) * SECONDS_PER_MINUTE + time.getUTCSeconds() - (hours.offset ?? 0);
  // A lunch out by the elevator is a leave and a return; one on the roof is a break.
  const { start, end, lunch } = hours, stays = lunch ? [[start, lunch.out], [lunch.back, end]] : [[start, end]];
  const isBetween = (late, linger) => stays.some(([from, to]) => seconds >= from * SECONDS_PER_MINUTE + late && seconds < to * SECONDS_PER_MINUTE + linger);
  return { isIn: isBetween(0, REACH_LIFT_SECONDS), isAtDesk: isBetween(REACH_DESK_SECONDS, LINGER_SECONDS) };
}

/**
 * @param {{ people: { x: number, y: number, z: number, hoursOf: (date: string) => { start: number, end: number, lunch?: { out: number, back: number }, offset?: number } | null }[],
 *   walkers: { x: number, y: number, z: number }[], time: Date, roomAt: (x: number, y: number, z: number) => number,
 *   deskRooms: Set<number> }} input people own the desk at x, y, z; walkers are the present agents, and the people on their feet, where they are now
 * @returns {{ levels: Uint8Array, staffed: Uint8Array }} levels: 1 lit, 0 dark; staffed: 1 where an owner of a desk is in
 */
export function roomOccupancy({ people, walkers, time, roomAt, deskRooms }) {
  const levels = new Uint8Array(MAX_ROOM_LEVELS), staffed = new Uint8Array(MAX_ROOM_LEVELS);
  const mark = (room, list) => { if (room > 0 && room < MAX_ROOM_LEVELS) list[room] = 1; };
  const owned = new Set();
  let isAnybodyIn = false;
  for (const person of people) {
    const room = roomAt(person.x, person.y, person.z);
    owned.add(room);
    const { isIn, isAtDesk } = presenceOf(person, time);
    if (isIn) isAnybodyIn = true;
    if (isAtDesk) mark(room, staffed);
  }
  for (const { x, y, z } of walkers) {
    isAnybodyIn = true;
    mark(roomAt(x, y, z), levels);
  }
  levels[0] = 1;
  for (let room = 1; room < MAX_ROOM_LEVELS; room++) {
    // A room with a desk of a person follows that person; one without follows the building.
    if (staffed[room] || (isAnybodyIn && !(deskRooms.has(room) || owned.has(room)))) levels[room] = 1;
  }
  return { levels, staffed };
}
