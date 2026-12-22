import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../support/office.js';
import { createCoverFade } from '../../src/viewer/roof-cover-fade.js';

const down = new THREE.Vector3(0, -1, 0);
const pointerAt = (x, z) => new THREE.Ray(new THREE.Vector3(x, 10, z), down);
const point = (x, y, z) => new THREE.Vector3(x, y, z);

function cover(x, width, height) {
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(width, width).rotateX(-Math.PI / 2).translate(x, height, 0));
  return {
    picks: [{ mesh }],
    isAbove: at => Math.abs(at.x - x) <= width / 2 && Math.abs(at.z) <= width / 2 && at.y >= -0.5 && at.y < height,
  };
}

test('the pointer targets only the front covering object while characters can fade several objects', () => {
  const fade = createCoverFade([cover(0, 4, 3), cover(3, 4, 5), cover(-6, 4, 4)]);
  const set = (pointer, characters) => {
    fade.update(pointer, characters, 0, true);
    return Array.from(fade.opacity.value, value => Math.round(value * 10) / 10);
  };

  assert.deepEqual(set(pointerAt(1.5, 0), []), [1, 1, 0.4, 1]);
  assert.deepEqual(set(pointerAt(0, 0), [point(-6, 0, 0)]), [1, 0.4, 1, 0.4]);
  assert.deepEqual(set(null, [point(1.5, 0, 0), point(-6, 0, 0)]), [1, 0.4, 0.4, 0.4]);
  assert.deepEqual(set(pointerAt(0, 3), [point(0, 3, 0), point(-6, -2, 0)]), [1, 1, 1, 1]);
});

test('each covering object eases to 40 percent and back with the scene spring', () => {
  const fade = createCoverFade([cover(0, 4, 3)]);
  const step = pointer => fade.update(pointer, [], 1 / 60, false);
  const pointer = pointerAt(0, 0);
  const opacity = () => fade.opacity.value[1];

  step(pointer);
  assert.ok(opacity() < 1 && opacity() > 0.4);
  for (let frame = 0; frame < 60; frame++) step(pointer);
  assert.ok(Math.abs(opacity() - 0.4) < 1e-6);
  step(null);
  assert.ok(opacity() < 1 && opacity() > 0.4);
  for (let frame = 0; frame < 60; frame++) step(null);
  assert.equal(opacity(), 1);
});
