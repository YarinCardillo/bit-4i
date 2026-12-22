import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import * as lights from '../../src/viewer/lighting.js';
import '../support/office.js';

test('the sun covers the visible floor and its shadow centre stays on a light-space grid', () => {
  const sun = new THREE.DirectionalLight();
  sun.shadow.mapSize.set(512, 512);
  const camera = new THREE.OrthographicCamera(-7.5, 7.5, 4.6875, -4.6875);
  camera.position.set(-24, 28, 21);
  const target = new THREE.Vector3();
  camera.lookAt(target);
  const fit = lights.createShadowFit(sun);
  fit(camera, target, 24);
  const start = sun.position.clone();
  const diameter = sun.shadow.camera.right * 2;
  assert.ok(diameter >= 15 && diameter / 512 >= 1 / 24);
  target.x += 0.00001;
  fit(camera, target, 24);
  const delta = sun.position.clone().sub(start);
  const lightDir = sun.position.clone().sub(sun.target.position).normalize();
  assert.ok(delta.cross(lightDir).length() < 1e-8);
  camera.right *= 4;
  camera.left *= 4;
  fit(camera, target, 6);
  assert.ok(sun.shadow.camera.right * 2 >= 60);
});

test('pinned solar angles steer the fitted shadow through noon and night switches to the moon and lamps', async t => {
  const { clockPins, clockState } = await import('../../src/viewer/map-clock.js');
  const motion = Object.assign(new EventTarget(), { matches: true });
  Object.assign(globalThis, { document: new EventTarget(), matchMedia: () => motion, cancelAnimationFrame() {} });
  t.after(() => {
    for (const key of ['document', 'matchMedia', 'cancelAnimationFrame']) delete globalThis[key];
  });
  const scene = new THREE.Scene();
  const lighting = lights.createLighting(scene, [[0, 3, 0]], { isFlat: true });
  const sun = scene.children.find(o => o.isDirectionalLight);
  const lamp = scene.children.find(o => o.isPointLight);
  const camera = new THREE.OrthographicCamera(-8, 8, 5, -5);
  camera.position.set(-24, 28, 21);
  const target = new THREE.Vector3(2, 0, 1);
  camera.lookAt(target);
  for (const [hour, shadowSign] of [['09:00', -1], ['17:00', 1], ['00:00', 0]]) {
    const { time, weather } = clockPins(new URLSearchParams('debug&clock=2026-06-22T' + hour + '&weather=clear'));
    const state = clockState(time, weather);
    lighting.setClock(state, 'auto');
    lighting.fitShadow(camera, target, 24);
    if (!shadowSign) {
      // At night a dimmer cool moon still casts shadows, beside the lamps.
      const moon = sun.intensity;
      assert.equal(sun.castShadow, true);
      assert.ok(moon > 0);
      assert.ok(sun.color.b > sun.color.r);
      assert.ok(lamp.intensity > 0);
      lighting.setClock(state, 'day');
      assert.equal(sun.castShadow, true);
      assert.ok(sun.intensity > moon);
      continue;
    }
    const axis = sun.position.clone().sub(sun.target.position).normalize();
    assert.equal(Math.sign(-axis.x), shadowSign);
    const radians = Math.PI / 180;
    assert.ok(Math.abs(Math.atan2(axis.x, -axis.z) - ((state.sunAzimuth + 180) % 360 - 180) * radians) < 1e-8);
    assert.ok(Math.abs(Math.hypot(axis.x, axis.z) / axis.y - 1 / Math.tan(state.sunElevation * radians)) < 1e-8);
  }
});
