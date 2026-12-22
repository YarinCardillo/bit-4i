import { test } from 'node:test';
import assert from 'node:assert/strict';
import { visitWalk } from '../../src/shared/visit-walk.js';

const legs = [[{ x: 0, z: 0 }, { x: 4, z: 0 }], [{ x: 4, z: 0 }, { x: 4, z: 6 }], [{ x: 4, z: 6 }, { x: 0, z: 6 }]];
const stops = [{ seconds: 30, heading: 1 }, { seconds: 20, heading: 2 }];

test('VisitWalk_Walks_ThenStandsFacingTheirWayThenWalksOnAndIsDone', () => {
  assert.deepEqual(visitWalk(legs, stops, 1, 2), { activity: 'walking', x: 2, z: 0, heading: Math.PI / 2, needs: -1 });
  assert.deepEqual(visitWalk(legs, stops, 1, 10), { activity: 'standing', x: 4, z: 0, heading: 1, needs: -1 });
  assert.equal(visitWalk(legs, stops, 1, 4 + 30 + 3).activity, 'walking');
  assert.deepEqual(visitWalk(legs, stops, 1, 4 + 30 + 6 + 20 + 4 + 1), { activity: 'done', x: 0, z: 6, heading: -Math.PI / 2, needs: -1 });
});

test('VisitWalk_ALegNotKnownYet_SaysWhichOneIsNeeded', () => {
  assert.equal(visitWalk([legs[0], undefined, undefined], stops, 1, 10).needs, -1);
  assert.equal(visitWalk([legs[0], undefined, undefined], stops, 1, 40).needs, 1);
  assert.equal(visitWalk([undefined, undefined, undefined], stops, 1, 0).needs, 0);
});
