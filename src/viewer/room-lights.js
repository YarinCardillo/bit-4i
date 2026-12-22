// Switches the office lights room by room, from who is in the building (room-occupancy.js): the ceilings, desk lamps and
// screen light through the room levels, the monitors and their halos through one list. On the TV the monitors are in the
// pictures: the list still feeds the halos, but no material is swapped.
import { colleagueDay } from '../shared/colleague-day.js';
import { colleagueModelOf, isReceptionist } from '../shared/office-people.js';
import { workersOf } from '../shared/office-workers.js';
import { receptionistHours } from '../shared/receptionist-day.js';
import { roomOccupancy } from '../shared/room-occupancy.js';

const UPDATE_SECONDS = 0.5;

/** Everybody with a desk and where it is: the receptionist, the colleagues and the staff. */
export function deskOwnersOf(map) {
  const placed = map.zones.flatMap(({ blocks }) => blocks).filter(entry => isReceptionist(entry) || colleagueModelOf(entry));
  return [...placed, ...workersOf(map)].map(entry => {
    const [x, y, z] = entry.pos;
    return { x, y, z, hoursOf: isReceptionist(entry) ? receptionistHours : colleagueDay(entry.id).hoursOf };
  });
}

const hasScreen = ({ userData: { kind, screenFaces } }) => kind === 'monitor' || kind === 'laptop' || screenFaces?.length > 0;
const isSame = (a, b) => a.size === b.size && [...a].every(id => b.has(id));

/**
 * Install on the default look's frame loop.
 * @param {any} viewer
 * @param {any} initialMap
 * @param {{ getTime: () => Date, walkersOf?: () => { x: number, y: number, z: number }[], peopleOf?: typeof deskOwnersOf, canSwapScreens?: boolean }} options getTime is the instant the people use
 */
export function installRoomLights(viewer, initialMap, { getTime, walkersOf = () => [], peopleOf = deskOwnersOf, canSwapScreens = true }) {
  const { localLights, registry } = viewer;
  let people = peopleOf(initialMap), screens = [], monitors = new Set(), lastAt = -Infinity, isApplied = false;
  let actors = new Map(), seatMonitors = new Set();

  function update() {
    const walkers = [...[...actors.values()].map(({ figure }) => figure.position), ...walkersOf()];
    const { levels, staffed } = roomOccupancy({ people, walkers, time: getTime(), roomAt: localLights.roomAt, deskRooms: localLights.deskRooms() });
    if (levels.some((level, room) => level !== localLights.roomLevel[room])) localLights.roomLevel.set(levels);
    const next = new Set(seatMonitors);
    for (const { id, room } of screens) if (staffed[room]) next.add(id);
    if (isApplied && isSame(next, monitors)) return;
    isApplied = true;
    monitors = next;
    if (canSwapScreens) registry.setScreensOn(false, monitors);
  }

  const api = {
    /** The screens: after the map or its blocks changed. */
    mapChanged(next) {
      people = peopleOf(next);
      screens = registry.blocks.filter(hasScreen).map(({ userData: { id }, position }) => ({ id, room: localLights.roomAt(position.x, position.y, position.z) }));
      lastAt = -Infinity;
    },
    /** The agents' figures by id, and the monitors of the seats they sit at. */
    setAgents(figures, seats) {
      actors = figures;
      seatMonitors = seats;
      lastAt = -Infinity;
    },
    get monitors() { return monitors; }
  };
  viewer.events.addEventListener('frame', ({ elapsed }) => {
    if (elapsed - lastAt < UPDATE_SECONDS) return;
    lastAt = elapsed;
    update();
  });
  api.mapChanged(initialMap);
  viewer.roomLights = api;
  return api;
}
