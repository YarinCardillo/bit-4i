import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeWay } from '../../src/shared/agent-crowd.js';
import { createAgentPlaces, pointAlong } from '../../src/shared/agent-places.js';
import { DEFAULT_LOOK, lookOf } from '../../src/shared/agent-look.js';
import { demoCrowd } from '../../src/viewer/agents-demo.js';

// Heading 0 looks along +z; the right hand is then at -x.
const walker = (x, z, heading = 0, isMoving = true) => ({ x, z, heading, isMoving });

test('a free way is taken at full speed, and whoever is behind or far does not matter', () => {
  const me = walker(0, 0);
  assert.deepEqual(makeWay(me, [me, walker(0, -1), walker(0, 3), walker(2, 1)]), { pace: 1, shift: null });
});

test('two who come towards each other both step to their right and clear each other', () => {
  const north = walker(0, 0), south = walker(0, 1.4, Math.PI);
  const one = makeWay(north, [south]), two = makeWay(south, [north]);
  assert.ok(one.shift > 0 && two.shift > 0);
  assert.ok(Math.abs(one.shift + two.shift - 0.7) < 1e-9);
});

test('somebody standing is passed on the side with more room, and not walked into', () => {
  assert.ok(makeWay(walker(0, 0), [walker(0.2, 1, 0, false)]).shift > 0, 'it is on the left');
  assert.ok(makeWay(walker(0, 0), [walker(-0.2, 1, 0, false)]).shift < 0, 'it is on the right');
  const paces = [1.3, 0.9, 0.4].map(ahead => makeWay(walker(0, 0), [walker(0, ahead, 0, false)]).pace);
  assert.ok(paces[0] === 1 && paces[1] > 0 && paces[1] < 1 && paces[2] === 0);
  assert.deepEqual(makeWay(walker(0, 0), [walker(0.8, 0.2, 0, false)]), { pace: 1, shift: 0 }, 'beside: no drifting back yet');
});

const floor = { id: 'floor', kind: 'custom', isFloor: true, pos: [0, 0, 0], parts: [{ size: [16, 0.1, 16], at: [0, 0, 0] }] };
const VIEW = { x: 0, z: 1 };
const PAIR = [{ x: -0.5, z: 0 }, { x: 0.5, z: 0 }];

test('a walk goes around a pair that talks and the floor the camera sees in front of it', () => {
  const places = createAgentPlaces({ zones: [{ blocks: [floor] }] }, VIEW);
  const from = { x: -5, z: 0.6 }, to = { x: 5, z: 0.6 };
  places.reserve([PAIR]);
  assert.ok(places.isCrossing([from, to]) && !places.isCrossing([from, to], PAIR));
  const path = places.route(from, to);
  for (let share = 0; share <= 1; share += 0.005) {
    const { x, z } = pointAlong(path, share).point;
    assert.ok(Math.abs(x) > 0.85 || z < -0.25 || z > 1.4, `${x}, ${z}`);
  }
  const spot = places.standNear({ x: 0, z: 0.6 }, []);
  assert.ok(Math.abs(spot.x) > 0.9 || spot.z < -0.3 || spot.z > 1.4);
  places.reserve([]);
  assert.equal(places.route(from, to).length, 2);
});

test('a pair that fills a corridor does not stop anybody', () => {
  const corridor = { ...floor, parts: [{ size: [16, 0.1, 1.6], at: [0, 0, 0] }] };
  const places = createAgentPlaces({ zones: [{ blocks: [corridor] }] }, { x: 1, z: 0 });
  const across = [{ x: 0, z: -0.5 }, { x: 0, z: 0.5 }];
  places.reserve([across]);
  const ends = [{ x: -5, z: 0 }, { x: 5, z: 0 }];
  assert.deepEqual(places.route(ends[0], ends[1]), ends);
});

test('two meet on open floor rather than in a passage or at a door', () => {
  const wall = (id, x, z, len) => ({ id, kind: 'wall', pos: [x, 0, z], rot: 0, len });
  const door = { id: 'door', kind: 'custom', isPassable: true, pos: [0, 0, 0], parts: [{ size: [2, 2, 0.1], at: [0, 1, 0] }] };
  const places = createAgentPlaces({ zones: [{ blocks: [floor, wall('a', -4.6, 0, 6.8), wall('b', 4.6, 0, 6.8), door] }] }, VIEW);
  const [a, b] = places.meetingSpots({ x: 0, z: -5 }, { x: 0, z: 5 }, []);
  assert.ok(Math.hypot((a.x + b.x) / 2, (a.z + b.z) / 2) > 1.5);
});

test('the demo crowd is always the same and mixes every kind', () => {
  const crowd = demoCrowd(30);
  assert.deepEqual(crowd, demoCrowd(30));
  assert.equal(new Set(crowd.map(({ id }) => id)).size, 30);
  for (const { look } of crowd) assert.deepEqual(lookOf(look), look);
  for (const key of Object.keys(DEFAULT_LOOK)) assert.ok(new Set(crowd.map(({ look }) => look[key])).size >= 4, key);
  assert.equal(new Set(crowd.map(({ walk }) => walk)).size, 5);
  assert.equal(new Set(crowd.map(({ job }) => job)).size, 3);
});
