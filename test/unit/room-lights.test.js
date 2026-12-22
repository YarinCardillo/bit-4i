import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map } from '../support/office.js';
import { MAX_ROOM_LEVELS } from '../../src/shared/room-occupancy.js';
import { workersOf } from '../../src/shared/office-workers.js';
import { deskOwnersOf, installRoomLights } from '../../src/viewer/room-lights.js';

const setup = (time, options = {}) => {
  const calls = [];
  const events = new EventTarget();
  const levels = new Float32Array(MAX_ROOM_LEVELS).fill(1);
  const block = (id, x) => ({ userData: { id, kind: 'monitor' }, position: { x, y: 0, z: 0 } });
  const viewer = {
    events,
    registry: { blocks: [block('m1', 2), block('m2', 7)], setScreensOn: (on, set) => calls.push([on, [...set]]) },
    localLights: { roomLevel: levels, roomAt: x => (x < 5 ? 1 : 2), deskRooms: () => new Set([1, 2]) }
  };
  const worker = { x: 2, y: 0, z: 0, hoursOf: () => ({ start: 540, end: 1020 }) };
  const lights = installRoomLights(viewer, { zones: [] }, { getTime: () => time.now, peopleOf: () => [worker], ...options });
  const frame = elapsed => events.dispatchEvent(Object.assign(new Event('frame'), { elapsed }));
  return { calls, levels, lights, frame, viewer };
};

test('RoomLights_OwnerIn_OnlyTheirMonitorAndRoomAreOn_WrittenOnceWhileNothingChanges', () => {
  const time = { now: new Date('2026-12-21T11:00:00Z') };
  const { calls, levels, frame, viewer } = setup(time);
  frame(0); frame(0.6); frame(1.2);
  assert.deepEqual(calls, [[false, ['m1']]]);
  assert.deepEqual([levels[1], levels[2]], [1, 0]);
  assert.equal(viewer.roomLights.monitors.has('m1'), true);
  time.now = new Date('2026-12-21T22:00:00Z');
  frame(1.8);
  assert.deepEqual(calls.at(-1), [false, []]);
  assert.equal(levels[1], 0);
});

test('RoomLights_AgentSitsInDarkRoom_ItsSeatMonitorAndRoomLight', () => {
  const time = { now: new Date('2026-12-21T22:00:00Z') };
  const { calls, levels, lights, frame } = setup(time);
  frame(0);
  lights.setAgents(new Map([['a', { figure: { position: { x: 7, y: 0, z: 0 } } }]]), new Set(['m2']));
  frame(0.1);
  assert.equal(levels[2], 1);
  assert.deepEqual(calls.at(-1), [false, ['m2']]);
});

test('RoomLights_NobodyIn_TheFirstUpdateSwitchesEveryMonitorOff', () => {
  const { calls, frame } = setup({ now: new Date('2026-12-21T22:00:00Z') });
  frame(0);
  assert.deepEqual(calls, [[false, []]]);
});

test('RoomLights_OnTheTv_NeverSwapsAMonitorsMaterial_ButTheRoomsAndTheHalosFollow', () => {
  const { calls, levels, lights, frame } = setup({ now: new Date('2026-12-21T11:00:00Z') }, { canSwapScreens: false });
  frame(0);
  assert.deepEqual(calls, []);
  assert.deepEqual([levels[1], levels[2]], [1, 0]);
  assert.deepEqual([...lights.monitors], ['m1']);
});

test('DeskOwners_BundledMap_AreEverybodyWithADesk', () => {
  const owners = deskOwnersOf(map);
  assert.equal(owners.length, workersOf(map).length + 4, 'the staff, three colleagues and the receptionist');
  assert.ok(owners.every(({ hoursOf }) => hoursOf('2026-12-21').end >= 1050));
});
