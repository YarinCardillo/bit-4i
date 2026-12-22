import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nearestTarget } from '../../src/shared/tap-target.js';

const at = left => ({ box: { left, top: 100, right: left + 20, bottom: 120 } });
const one = at(100), two = at(130), over = at(110);

test('NearestTarget_ANearMissWithinReach_Counts_AndAFarOneDoesNot', () => {
  assert.equal(nearestTarget([one], 110, 140, 24), one);
  assert.equal(nearestTarget([one], 110, 150, 24), undefined);
  assert.equal(nearestTarget([], 0, 0, 24), undefined);
});

test('NearestTarget_BetweenTwo_TheNearerOneWins', () => {
  assert.equal(nearestTarget([one, two], 128, 110, 24), two);
  assert.equal(nearestTarget([one, two], 121, 110, 24), one);
});

test('NearestTarget_ThePointInsideTwo_TheOneWhoseMiddleIsNearerWins', () => assert.equal(nearestTarget([one, over], 118, 110, 24), over));
