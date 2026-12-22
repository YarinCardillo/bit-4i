import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createTvCamera, fitStep, frameOf } from '../../src/viewer/tv-camera.js';
import { ZOOM_STEPS, createPixelArt } from '../../src/viewer/pixel-art.js';
import { VIEW_FROM } from '../../src/viewer/camera-rig.js';

const size = { width: 384, height: 216 }; // a 1920x1080 screen

function rigAt(density) {
  const camera = new THREE.OrthographicCamera(-size.width / 2 / density, size.width / 2 / density, size.height / 2 / density, -size.height / 2 / density, 0.4, 300);
  const controls = { target: new THREE.Vector3(5, 1, 5) };
  const rig = {
    camera, controls, pixelArt: { viewport: size, fine: 1, pixelsPerMetre: density, setDensity(...args) { rig.zooms.push(args); } }, zooms: [],
    setPose(target) {
      controls.target.copy(target);
      camera.position.copy(target).addScaledVector(VIEW_FROM, 70);
      camera.lookAt(target);
      camera.updateMatrixWorld();
    }
  };
  rig.setPose(controls.target.clone());
  return rig;
}

test('the closest step that fits is a whole zoom step, further out for people further apart', () => {
  const { camera } = rigAt(16);
  const near = fitStep(frameOf([{ x: 0, z: 0 }, { x: 1.2, z: 0 }], camera), size);
  const far = fitStep(frameOf([{ x: 0, z: 0 }, { x: 9, z: 0 }], camera), size);
  assert.ok(ZOOM_STEPS.includes(near) && ZOOM_STEPS.includes(far));
  assert.ok(near > far);
});

test('TV framing fits the visible viewport', () => {
  const rig = rigAt(16), camera = createTvCamera(rig, () => false);
  const points = [{ x: 0, z: 0 }, { x: 9, z: 0 }];
  camera.aim(points);
  assert.equal(camera.fit(), fitStep(frameOf(points, rig.camera), size));
});

test('a glide ends with both people on screen and above the text, without passing the goal', () => {
  const pair = [{ x: -3, z: 2 }, { x: -2, z: 3 }];
  const rig = rigAt(32), camera = createTvCamera(rig, () => false);
  camera.aim(pair, 0.24);
  const xs = [];
  for (let i = 0; i < 240; i++) { camera.step(1 / 60); xs.push(rig.controls.target.x); }
  assert.ok(xs.every((x, i) => !i || x <= xs[i - 1] + 1e-9), 'no swing back');
  for (const { x, z } of pair) {
    for (const y of [0, 1.6]) {
      const point = new THREE.Vector3(x, y, z).project(rig.camera);
      assert.ok(Math.abs(point.x) < 0.5 && point.y > -0.3 && point.y < 0.85, JSON.stringify(point));
    }
  }
});

test('with reduced motion the view is at its goal at once', () => {
  const rig = rigAt(32), camera = createTvCamera(rig, () => true);
  camera.aim([{ x: -3, z: 2 }]);
  camera.zoomTo(16);
  camera.step(1 / 60);
  const there = rig.controls.target.clone();
  camera.step(1);
  assert.ok(there.distanceTo(rig.controls.target) < 1e-9 && there.x < 5);
});

test('a zoom can be given its own duration; without one it still takes 0.16 s', () => {
  const renderer = /** @type {any} */ ({
    info: {}, domElement: { classList: { add() {} } }, shadowMap: {}, setPixelRatio() {}, setSize() {}
  });
  const originalWindow = globalThis.window;
  globalThis.window = /** @type {any} */ ({ devicePixelRatio: 1 });
  try {
    const camera = new THREE.OrthographicCamera();
    const art = createPixelArt(renderer, { clientWidth: 1920, clientHeight: 1080 }, camera);
    const shown = () => art.viewport.width / (2 * camera.right * art.fine);
    art.setDensity(48, true, 2);
    art.step(1, false);
    assert.ok(Math.abs(shown() - 36) < 1e-6, 'half way at half time');
    art.step(1, false);
    assert.equal(Math.round(shown() * 1e6) / 1e6, 48);
    art.setDensity(24);
    art.step(0.16, false);
    assert.equal(Math.round(shown() * 1e6) / 1e6, 24);
  } finally {
    globalThis.window = originalWindow;
  }
});

test('TvCamera_Jump_IsAtTheZoomAndTheViewAtOnce', () => {
  const rig = rigAt(32), camera = createTvCamera(rig, () => false);
  camera.aim([{ x: -3, z: 2 }], 0.24);
  camera.jump(32, 0);
  assert.deepEqual(rig.zooms, [[32, false]], 'no zoom glide');
  const gliding = rigAt(32), flight = createTvCamera(gliding, () => false);
  flight.aim([{ x: -3, z: 2 }], 0.24);
  for (let i = 0; i < 600; i++) flight.step(1 / 60);
  assert.ok(rig.controls.target.distanceTo(gliding.controls.target) < 1e-6, 'where a glide ends');
  camera.step(1 / 60);
  assert.ok(rig.controls.target.distanceTo(gliding.controls.target) < 1e-6, 'and it stays there');
});

test('TvCamera_Jump_StartsAsideByTheGivenMetres', () => {
  const rig = rigAt(16), camera = createTvCamera(rig, () => false);
  camera.aim([{ x: 0, z: 0 }]);
  camera.jump(16, 0);
  const middle = rig.controls.target.clone();
  camera.jump(16, -1.5);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rig.camera.quaternion);
  assert.ok(Math.abs(rig.controls.target.clone().sub(middle).dot(right) + 1.5) < 1e-9);
});
