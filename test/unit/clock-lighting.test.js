import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
globalThis.location = { search: '?caldo=0' };
const { createLighting } = await import('../../src/viewer/lighting.js');
delete globalThis.location;

test('lamps fade for two seconds, then stop requesting frames; reduced motion and hidden tabs settle immediately', (t) => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const motion = Object.assign(new EventTarget(), { matches: false });
  const callbacks = new Map();
  let time = 0, id = 0;
  t.mock.method(performance, 'now', () => time);
  Object.assign(globalThis, { document: page, matchMedia: () => motion,
    requestAnimationFrame: (fn) => { callbacks.set(++id, fn); return id; },
    cancelAnimationFrame: (key) => callbacks.delete(key) });
  t.after(() => {
    for (const key of ['document', 'matchMedia', 'requestAnimationFrame', 'cancelAnimationFrame']) delete globalThis[key];
  });
  const scene = new THREE.Scene();
  const lights = createLighting(scene, [[0, 3, 0]], { isFlat: true });
  const lamp = scene.children.find((child) => child.isPointLight);
  const state = { sunElevation: 30, daylight: 1, cloudiness: 0 };
  const frame = (ms) => {
    time += ms;
    const batch = [...callbacks.values()];
    callbacks.clear();
    batch.forEach((fn) => fn(time));
  };
  lights.setClock(state, 'auto');
  assert.equal(callbacks.size, 0);
  lights.setClock(state, 'night');
  frame(1000);
  assert.equal(lamp.intensity, 2.25);
  frame(1000);
  assert.equal(lamp.intensity, 4.5);
  lights.setClock(state, 'night');
  assert.equal(callbacks.size, 0);
  lights.setClock(state, 'day');
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  assert.equal(callbacks.size, 0);
  assert.equal(lamp.intensity, 0);
  page.hidden = false;
  motion.matches = true;
  lights.setClock(state, 'night');
  assert.equal(callbacks.size, 0);
  assert.equal(lamp.intensity, 4.5);
});

function clockScene(t) {
  const page = Object.assign(new EventTarget(), { hidden: true });
  Object.assign(globalThis, { document: page, matchMedia: () => new EventTarget(), cancelAnimationFrame() {} });
  t.after(() => {
    for (const key of ['document', 'matchMedia', 'cancelAnimationFrame']) delete globalThis[key];
  });
  const scene = new THREE.Scene();
  const lights = createLighting(scene, [[0, 3, 0]], { isFlat: true });
  return {
    scene, ambient: scene.getObjectByProperty('isHemisphereLight', true),
    sun: scene.getObjectByProperty('isDirectionalLight', true), lamp: scene.getObjectByProperty('isPointLight', true),
    set(sunElevation, cloudiness = 0) {
      const daylight = THREE.MathUtils.clamp((sunElevation + 6) / 24, 0, 1) * (1 - 0.18 * cloudiness);
      lights.setClock({ sunElevation, cloudiness, daylight }, 'auto');
    }
  };
}

test('golden hour: orange sun and sky, a cool sky light, lamps already on', (t) => {
  const { set, scene, ambient, sun, lamp } = clockScene(t);
  set(3);
  for (const color of [sun.color, scene.background]) assert.ok(color.r > color.b * 1.25, color.getHexString());
  // As in t3ssel8r's frames the sky light is cool, so only the faces the sun lights turn orange.
  for (const color of [ambient.color, ambient.groundColor]) assert.ok(color.b > color.r, color.getHexString());
  assert.ok(lamp.intensity > 0 && lamp.intensity < 1);
});

test('the retired warmth flag leaves golden hour 15 percent towards the warmer light', t => {
  const { set, sun } = clockScene(t);
  set(2);
  const colour = new THREE.Color('#ff9a48').lerp(new THREE.Color('#ff7a1e'), 0.15);
  assert.deepEqual(sun.color.toArray(), colour.toArray());
  assert.ok(Math.abs(sun.intensity - 1.417) < 1e-9);
});

test('below the horizon the moon takes over: its light is cool within a degree and a half of sunset', (t) => {
  const { set, sun } = clockScene(t);
  const warmth = () => sun.color.r - sun.color.b;
  set(1);
  assert.ok(warmth() > 0.3, 'the sun is orange above the horizon');
  set(-0.3);
  const justBelow = warmth();
  set(-1.5);
  assert.ok(warmth() < 0 && warmth() < justBelow, 'cool by 1.5 degrees below');
  set(-5);
  assert.ok(warmth() < 0);
});

test('blue hour cools the hemisphere and lights the lamps before full night', (t) => {
  const { set, scene, ambient, lamp } = clockScene(t);
  set(-3);
  assert.ok(ambient.color.b > ambient.color.r, ambient.color.getHexString());
  assert.ok(ambient.groundColor.b > ambient.groundColor.r);
  assert.ok(scene.background.b > scene.background.r);
  assert.ok(lamp.intensity > 0 && lamp.intensity < 1.25);
  // The sky light gets darker towards night even as its colour deepens into indigo.
  const light = () => ambient.intensity * (0.2126 * ambient.color.r + 0.7152 * ambient.color.g + 0.0722 * ambient.color.b);
  set(-6);
  const blue = light();
  set(-9);
  assert.ok(light() < blue && light() > 0);
});

test('clear light reaches the exact toon day preset from ten degrees upwards', (t) => {
  const { set, scene, ambient, sun, lamp } = clockScene(t);
  set(0);
  for (const elevation of [10, 30]) {
    set(elevation);
    assert.deepEqual([scene.background.getHexString(), ambient.color.getHexString(), ambient.groundColor.getHexString(),
      sun.color.getHexString(), ambient.intensity, sun.intensity, lamp.intensity],
    ['8faac5', 'cadeff', '9a91a6', 'ffe295', 2.72, 1.6, 0]);
  }
});

test('cloud cover above sixty percent progressively neutralises golden hour', (t) => {
  const { set, sun } = clockScene(t);
  const warmth = () => sun.color.r - sun.color.b;
  set(2);
  const clear = warmth();
  set(2, 0.6);
  assert.equal(warmth(), clear);
  set(2, 0.8);
  assert.ok(warmth() < clear && warmth() > 0);
  set(2, 1);
  assert.ok(Math.abs(warmth()) <= sun.color.r * 0.1);
});

test('lighting: lamps fill the space from ceiling height; cool lamps are moderate and bluer, amber ones golden', () => {
  const scene = new THREE.Scene();
  createLighting(scene, [[0, 1.6, 0, 'warm'], [2, 0.8, 0, 'amber'], [4, 1.1, 0, 'cool']]).setNight(true);
  const [warm, amber, cool] = scene.children.filter((c) => c.isPointLight);
  assert.ok([warm, amber, cool].every((l) => l.position.y >= 2.8), 'the diffuse fill of the old ceiling lights');
  assert.equal(amber.position.x, 2);
  assert.ok(cool.intensity < warm.intensity && cool.intensity >= 0.75 * warm.intensity);
  assert.ok(cool.color.b > cool.color.r && warm.color.r > warm.color.b);
  assert.ok(amber.color.g > 0.55 * amber.color.r && amber.color.r > amber.color.b);
});
