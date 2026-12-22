import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createViewerClock } from '../../src/viewer/game-clock.js';

test('ViewerClock_Scaled_AdvancesAtTheServerRateBetweenFetches', () => {
  let real = 1000;
  const clock = createViewerClock(() => real);
  real += 500;
  assert.equal(clock.now(), 1500);
  clock.sync(1_000_000, 60);
  real += 1000;
  assert.equal(clock.now(), 1_060_000);
  assert.equal(clock.realDelay(1_120_000), 1000);
  clock.sync(2_000_000, NaN);
  real += 1000;
  assert.equal(clock.now(), 2_001_000);
});
