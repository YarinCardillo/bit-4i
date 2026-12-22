import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { setRidgeLight } from '../../src/viewer/outline.js';

test('ink light: the edge light takes the colour of the sun and its direction in view space', () => {
  const camera = new THREE.OrthographicCamera();
  camera.position.set(0, 0, 10);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const uniforms = { lightDirView: { value: new THREE.Vector3() }, lightColor: { value: new THREE.Color() } };
  // A sun straight above the camera's view axis tilts to +Y in view space when the camera looks along -Z.
  setRidgeLight(uniforms, camera, new THREE.Vector3(0, 1, 0), new THREE.Color('#ffb16b'));
  assert.ok(Math.abs(uniforms.lightDirView.value.y - 1) < 1e-9);
  assert.ok(Math.abs(uniforms.lightDirView.value.length() - 1) < 1e-9);
  assert.ok(uniforms.lightColor.value.equals(new THREE.Color('#ffb16b')));
  camera.position.set(0, 10, 0.001);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  setRidgeLight(uniforms, camera, new THREE.Vector3(0, 1, 0), new THREE.Color('#7fa6ff'));
  assert.ok(uniforms.lightDirView.value.z > 0.99, 'a camera looking down sees the sun behind it');
  assert.ok(uniforms.lightColor.value.b > uniforms.lightColor.value.r, 'the night light is blue');
});
