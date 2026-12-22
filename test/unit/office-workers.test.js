// The people of the office on any map: the placed staff and one invented person on each free desk chair, until twenty
// free chairs are left for agents; the server gives agents none of theirs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map as bundled } from '../support/office.js';
import { resolveRole } from '../../server/map-roles.js';
import { applyOps } from '../../src/shared/map-ops.js';
import { officeLookOf } from '../../src/shared/office-people.js';
import { AGENT_SEATS_KEPT, agentSeatsOf, placesOf, workersOf } from '../../src/shared/office-workers.js';

const blocks = map => map.zones.flatMap(({ blocks }) => blocks);
const invented = map => workersOf(map).filter(({ chairId }) => chairId);

test('OfficeWorkers_BundledMap_LeavesTwentyFreeChairsForAgents', () => {
  const map = structuredClone(bundled), before = JSON.stringify(map);
  const free = [...agentSeatsOf(map)];
  assert.equal(free.length, AGENT_SEATS_KEPT);
  assert.ok(invented(map).length > 0);
  assert.equal(workersOf(map).length - invented(map).length, blocks(map).filter(officeLookOf).length, 'all the placed staff too');
  assert.equal(JSON.stringify(map), before, 'the map is not written');
});

test('OfficeWorkers_SameMapOnAnotherScreen_SamePeopleInTheSameChairs', () => {
  const [one, other] = [structuredClone(bundled), structuredClone(bundled)];
  assert.deepEqual(workersOf(one), workersOf(other));
  assert.equal(new Set(workersOf(one).map(({ id }) => id)).size, workersOf(one).length, 'every id once');
  const looks = invented(one).map(entry => JSON.stringify(officeLookOf(entry)));
  assert.ok(new Set(looks).size > looks.length * 0.8, 'few twins');
});

test('OfficeWorkers_TheServer_NeverGivesAnAgentAWorkersChair', () => {
  const map = structuredClone(bundled);
  for (const entry of blocks(map)) delete entry.role;
  const theirs = new Set(invented(map).map(({ chairId }) => chairId)), given = new Set();
  for (;;) {
    const { objectId } = resolveRole(map, 'seat', given);
    if (!objectId || given.has(objectId)) break;
    given.add(objectId);
  }
  assert.ok(given.size > 0 && given.size <= AGENT_SEATS_KEPT);
  for (const chairId of given) assert.ok(!theirs.has(chairId), `${chairId} is a worker's`);
});

test('OfficeWorkers_AnEditOfTheMap_RefreshesThePeopleAndTheChairs', () => {
  const map = structuredClone(bundled), [first] = invented(map);
  applyOps(map, [{ op: 'remove', id: first.chairId }]);
  assert.ok(!workersOf(map).some(({ chairId }) => chairId === first.chairId));
  assert.equal(agentSeatsOf(map).length, AGENT_SEATS_KEPT);
});

test('OfficeWorkers_ChairsAreDeskChairsByTheServersOwnRule', () => {
  const map = structuredClone(bundled), seats = new Set(placesOf(map).seats.map(({ chairId }) => chairId));
  for (const { chairId } of invented(map)) assert.ok(seats.has(chairId));
});

test('OfficeWorkers_FewerFreeChairsThanTheKeptOnes_InventNobody', () => {
  const map = structuredClone(bundled);
  const seatIds = new Set(placesOf(map).seats.map(({ chairId }) => chairId));
  const keep = [...seatIds].slice(0, 5);
  map.zones = map.zones.map(zone => ({ ...zone, blocks: zone.blocks.filter(({ id, kind }) => kind !== 'chair' || keep.includes(id)) })); // a new array, as an edit makes
  assert.deepEqual(invented(map), []);
});

test('OfficeWorkers_FirstTheDesksOfRoomsWhereNobodySitsYet', () => {
  const floor = z => ({ id: `floor${z}`, label: 'Floor', kind: 'custom', pos: [0, 0, z], rot: 0, isFloor: true, parts: [{ at: [0, 0, 0], size: [36, 0.1, 6], mat: 'wood' }] });
  const row = (room, z) => Array.from({ length: 12 }, (_, i) => [
    { id: `chair-${room}-${i}`, kind: 'chair', label: 'Chair', pos: [-16 + i * 2.8, 0, z], rot: 0 },
    { id: `desk-${room}-${i}`, kind: 'desk', label: 'Desk', pos: [-16 + i * 2.8, 0, z + 0.75], rot: 0 }]).flat();
  const walls = [-9.5, 9.5].map(x => ({ id: `wall${x}`, kind: 'wall', len: 17, thick: 0.2, rot: 0, pos: [x, 0, 0] }));
  const door = { id: 'door', kind: 'custom', category: 'Struttura', isPassable: true, label: 'Door', pos: [0, 0, 0], rot: 0, parts: [{ at: [0, 1, 0], size: [2, 2, 0.1], mat: 'wood' }] };
  const somebody = { id: 'somebody', kind: 'person', label: 'Somebody', pos: [-17, 0, -4.5], rot: 0, seated: true };
  const map = { zones: [{ name: 'Rooms', blocks: [floor(-3), floor(3), ...walls, door, somebody, ...row('a', -2), ...row('b', 2)] }] };
  const rooms = invented(map).map(({ chairId }) => chairId.split('-')[1]);
  assert.ok(rooms.length > 0, 'somebody is invented');
  assert.ok(rooms.every(room => room === 'b'), `${rooms} all in the room where nobody sits`);
});
