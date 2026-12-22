import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { fitMapDepth, VIEW_FROM } from '../../src/viewer/camera-rig.js';
import { snapCamera } from '../../src/viewer/pixel-art.js';

test('map camera fits the actual scene heights at both zoom ends and copies depth into the snap camera', () => {
  const heightClips = { min: -48.1, max: 8 };
  const sceneMid = new THREE.Vector3(-3, 0, 7);
  const camera = new THREE.OrthographicCamera(-36, 36, 16, -16, 0.4, 300);
  const snapped = camera.clone();
  for (const [density, halfHeight] of [[12, 16], [48, 4]]) {
    camera.top = halfHeight;
    camera.bottom = -halfHeight;
    camera.position.copy(sceneMid).addScaledVector(VIEW_FROM, 70);
    camera.lookAt(sceneMid);
    camera.updateMatrixWorld();
    fitMapDepth(camera, heightClips);
    snapCamera(camera, snapped, density, new THREE.Vector2());
    assert.ok(camera.near > 0.4);
    assert.ok(camera.far < 300);
    assert.equal(snapped.near, camera.near);
    assert.equal(snapped.far, camera.far);
    for (const height of [heightClips.min, heightClips.max]) {
      for (const y of [camera.bottom, camera.top]) {
        const eyeHeight = camera.position.y + camera.matrixWorld.elements[5] * y;
        const depth = (eyeHeight - height) / VIEW_FROM.y;
        const point = new THREE.Vector3(0, y, -depth).applyMatrix4(camera.matrixWorld);
        assert.ok(Math.abs(point.clone().project(camera).z) < 1);
        assert.ok(Math.abs(point.project(snapped).z) < 1);
      }
    }
  }
});
