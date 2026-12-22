import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createSpring, MAX_SPRING_SECONDS } from '../../src/viewer/spring.js';

function run(spring, target, seconds, dt = 1 / 60) {
  const path = [];
  for (let t = 0; t < seconds; t += dt) path.push(spring.update(dt, [target])[0]);
  return path;
}

test('spring: critically damped with r 0 reaches the target and never overshoots', () => {
  const path = run(createSpring({ f: 2, zeta: 1, r: 0 }, [0]), 1, 3);
  assert.ok(path.every(v => v <= 1 + 1e-6), 'no overshoot');
  assert.ok(Math.abs(path.at(-1) - 1) < 1e-3);
});

test('spring: zeta below 1 with r 2 overshoots then settles', () => {
  const path = run(createSpring({ f: 2, zeta: 0.4, r: 2 }, [0]), 1, 4);
  assert.ok(Math.max(...path) > 1.05);
  assert.ok(Math.abs(path.at(-1) - 1) < 1e-2);
});

test('spring: negative r anticipates by first moving away from the target', () => {
  const path = run(createSpring({ f: 2, zeta: 0.5, r: -2 }, [0]), 1, 3);
  assert.ok(Math.min(...path) < -0.01);
  assert.ok(Math.abs(path.at(-1) - 1) < 1e-2);
});

test('spring: a long pause or a coarse step stays finite and converges', () => {
  const spring = createSpring({ f: 6, zeta: 0.5, r: -2 }, [0, 0, 0]);
  const out = spring.update(30, [1, 2, 3]);
  assert.ok(out.every(Number.isFinite));
  for (let i = 0; i < 100; i++) spring.update(0.1, [1, 2, 3]);
  assert.deepEqual(spring.value.map(v => Math.round(v * 100) / 100), [1, 2, 3]);
  assert.ok(MAX_SPRING_SECONDS <= 0.1);
});

test('spring: reset places it at rest on a value, and isAtRest reports settling', () => {
  const spring = createSpring({ f: 2, zeta: 1, r: 0 }, [5]);
  spring.reset([2]);
  assert.deepEqual(spring.value, [2]);
  assert.ok(spring.isAtRest([2]));
  spring.update(1 / 60, [3]);
  assert.ok(!spring.isAtRest([3]));
});
