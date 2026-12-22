// The people of the office on any map: the placed staff (office-people.js) and one invented person on each free desk
// chair, until AGENT_SEATS_KEPT free chairs are left for agents. Same map, same people, same chairs on every screen:
// every choice is hashed from an id. Nothing is written to the map.
import { createAgentPlaces } from './agent-places.js';
import { hash } from './hash.js';
import { officeLookOf } from './office-people.js';
import { roomRegions } from './room-regions.js';

export const AGENT_SEATS_KEPT = 12;
const PERSON_CLEARANCE = 1; // a chair nearer than this to a placed person is theirs
const SEAT_VIEW = { x: -1, z: 1 }; // only the seats and the open floor are used, so the view does not matter

// All derived once per edit: an edit makes a new `zones` array (applyOps), so the map itself is the wrong key.
const derivedPlaces = new WeakMap(), derivedWorkers = new WeakMap(), derivedSeats = new WeakMap();
const memo = (cache, map, make) => {
  const key = map.zones;
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key);
};

/** The places of a map: its desk chairs (`seats`), the open floor and the rest (agent-places.js). */
export const placesOf = map => memo(derivedPlaces, map, () => createAgentPlaces(map, SEAT_VIEW));

const blocksOf = map => map.zones.flatMap(({ blocks }) => blocks);

/** The desk chairs no placed person sits at or beside. */
function freeSeatsOf(map) {
  const people = blocksOf(map).filter(({ kind }) => kind === 'person');
  return placesOf(map).seats.filter(seat => !people.some(({ pos }) => Math.hypot(pos[0] - seat.x, pos[2] - seat.z) < PERSON_CLEARANCE));
}

/**
 * @param {any} map
 * @returns {any[]} the placed staff as they are in the map, then the invented ones: { id, kind: 'person', seated: true,
 *   chairId, pos, rot }, each on the chair `chairId`
 */
export function workersOf(map) {
  return memo(derivedWorkers, map, () => {
    const placed = blocksOf(map).filter(entry => officeLookOf(entry));
    const free = freeSeatsOf(map), invented = Math.max(0, free.length - AGENT_SEATS_KEPT);
    const { labelAt } = roomRegions(map);
    const roomOf = ({ x, z }) => labelAt(x, z);
    const occupied = new Set(blocksOf(map).filter(({ kind }) => kind === 'person').map(({ pos }) => roomOf({ x: pos[0], z: pos[2] })));
    const chairs = new Map(blocksOf(map).filter(({ kind }) => kind === 'chair').map(chair => [chair.id, chair]));
    const taken = free.map(seat => ({ seat, isOccupied: occupied.has(roomOf(seat)) }))
      .sort((a, b) => a.isOccupied - b.isOccupied || hash(a.seat.chairId) - hash(b.seat.chairId)).slice(0, invented);
    return [...placed, ...taken.map(({ seat: { chairId } }) => ({ id: `worker-${hash(chairId).toString(36)}`, kind: 'person', seated: true,
      chairId, pos: chairs.get(chairId).pos, rot: chairs.get(chairId).rot ?? 0 }))];
  });
}

/** The chairs an agent may be given: the desk chairs free of placed people and of the invented ones. */
export function agentSeatsOf(map) {
  return memo(derivedSeats, map, () => {
    const taken = new Set(workersOf(map).map(({ chairId }) => chairId));
    return freeSeatsOf(map).filter(({ chairId }) => !taken.has(chairId));
  });
}
