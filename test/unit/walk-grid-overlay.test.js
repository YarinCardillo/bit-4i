import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OrthographicCamera, Scene } from 'three';
import { setTimeout as delay } from 'node:timers/promises';

test('floor clicks draw a route that disappears after an obstacle edit', async () => {
  const { installWalkGrid } = await import('../../src/viewer/walk-grid-overlay.js');
  const canvas = new EventTarget();
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 100, height: 100 });
  const scene = new Scene(), camera = new OrthographicCamera(-5, 5, 5, -5, 1, 20);
  camera.position.set(0, 10, 0);
  camera.up.set(0, 0, -1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const floor = { kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [{ at: [0, 0, 0], size: [10, 0.1, 10] }] };
  const map = { zones: [{ blocks: [floor] }] };
  const overlay = installWalkGrid({ scene, rig: { camera, renderer: { domElement: canvas } } }, map);
  assert.ok(scene.getObjectByName('walk-grid-floor').visible);
  for (const clientX of [20, 80]) {
    for (const type of ['pointerdown', 'click']) {
      canvas.dispatchEvent(Object.assign(new Event(type), { clientX, clientY: 50, button: 0 }));
    }
  }
  const route = scene.getObjectByName('walk-grid-path');
  assert.equal(route.visible, true);
  assert.equal(route.geometry.attributes.position.count, 2);
  map.zones[0].blocks.push({ kind: 'wall', pos: [0, 0, 0], rot: 90, len: 10 });
  overlay.mapChanged(map);
  await delay(200);
  assert.equal(route.visible, false);
  assert.equal(overlay.findPath({ x: -3, z: 0 }, { x: 3, z: 0 }), null);
});
