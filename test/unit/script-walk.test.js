import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HOP_METRES, WALK_SPEED, pointOnTheWay } from '../../src/shared/script-walk.js';

const at = metres => metres / WALK_SPEED * 1000;
const walkOf = (...route) => ({ route, startedAt: 0 });

test('PointOnTheWay_FollowsTheRouteThenIsOver', () => {
  const script = walkOf({ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 4 });
  const { x, z } = pointOnTheWay(script, at(3));
  assert.deepEqual([x, Math.round(z * 1000)], [2, 1000]);
  assert.equal(pointOnTheWay(script, at(6.1)), null);
});

test('PointOnTheWay_NeverHalfWayOnAChairOrThroughAWall', () => {
  const seated = walkOf({ x: 0, z: 0 }, { x: 0, z: 1, isSeat: true });
  assert.deepEqual(pointOnTheWay(seated, at(0.5)), { x: 0, z: 0 });
  const hopping = walkOf({ x: 0, z: 0 }, { x: 30, z: 0, warp: true });
  assert.deepEqual(pointOnTheWay(hopping, at(HOP_METRES)), { x: 30, z: 0 });
});
