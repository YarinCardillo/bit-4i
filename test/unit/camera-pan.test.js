import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box3, Vector3 } from 'three';
import { createViewportPan, panAxis } from '../../src/viewer/viewport-pan.js';

test('Extreme pans ease to either edge without crossing it', () => {
  for (const direction of [-1, 1]) {
    const move = (from, distance) => panAxis(from, direction * distance, -20, 20);
    const plain = move(0, 10);
    const near = move(direction * 18, 1);
    const closer = move(near, 1);
    assert.equal(plain, direction * 10);
    assert.ok(direction * near > 18 && direction * near < 19);
    assert.ok(direction * (closer - near) < direction * (near - 18 * direction));
    assert.ok(Math.abs(move(closer, 10_000)) <= 20);
    assert.equal(move(direction * 20, -1), direction * 19, 'reversing releases the edge immediately');
  }
});

test('The soft stop is independent of pointer event frequency', () => {
  let target = 10;
  for (let i = 0; i < 48; i++) target = panAxis(target, 0.25, -20, 20);
  assert.ok(Math.abs(target - panAxis(10, 12, -20, 20)) < 1e-10);
});

test('The view centre reaches every corner of the footprint plus the margin and no further', () => {
  const pan = createViewportPan();
  pan.setBounds(new Box3(new Vector3(-30, 0, -10), new Vector3(30, 5, 10)));
  for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const target = new Vector3(0, 2, 0);
    pan.constrain(target, new Vector3(dx * 10_000, 0, dz * 10_000));
    assert.ok(Math.abs(target.x - dx * 32) < 1e-6, `x ${target.x}`);
    assert.ok(Math.abs(target.z - dz * 12) < 1e-6, `z ${target.z}`);
    assert.equal(target.y, 2);
  }
});

test('A target left outside the footprint is pulled back, and reversing at an edge moves at once', () => {
  const pan = createViewportPan();
  pan.setBounds(new Box3(new Vector3(-30, 0, -10), new Vector3(30, 0, 10)));
  const target = new Vector3(100, 0, -100);
  pan.constrain(target);
  assert.deepEqual(target.toArray(), [32, 0, -12]);
  pan.constrain(target, new Vector3(-1, 0, 0));
  assert.equal(target.x, 31);
});
