import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTwos, TWOS_HZ } from '../../src/viewer/twos.js';

test('twos: a new pose only at each tick, held in between, stepped time is the tick start', () => {
  const twos = createTwos(10);
  assert.equal(twos.advance(0.00), 0);
  assert.equal(twos.advance(0.016), null);
  assert.equal(twos.advance(0.099), null);
  assert.equal(twos.advance(0.101), 0.1);
  assert.equal(twos.advance(0.35), 0.3);
});

test('twos: reset makes the next call a new pose, and the default rate is 8 to 12 Hz', () => {
  const twos = createTwos();
  twos.advance(1.02);
  assert.equal(twos.advance(1.03), null);
  twos.reset();
  assert.equal(twos.advance(1.03), 1);
  assert.ok(TWOS_HZ >= 8 && TWOS_HZ <= 12);
});

test('twos: the rate may change between calls, a seated person at 5 Hz and a walker at 10 Hz', () => {
  const twos = createTwos(10);
  assert.equal(twos.advance(1.01, 5), 1);
  assert.equal(twos.advance(1.15, 5), null);
  assert.equal(twos.advance(1.21, 5), 1.2);
  assert.equal(twos.advance(1.31, 10), 1.3);
});
