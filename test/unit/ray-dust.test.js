import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Scene, Color } from 'three';
import { sunAxis, activeBeams, beamContains } from '../../src/viewer/sunbeams.js';
import { dustPoint, createRayDust, DUST_COUNT } from '../../src/viewer/ray-dust.js';

const isIndoor = (x, z) => x > 0 && x < 10 && z > 0 && z < 10;
const axis = sunAxis({ sunElevation: 40, sunAzimuth: 150, cloudiness: 0 });
const [beam] = activeBeams([{ x: 5, z: 10, rotationY: 0, length: 3 }], axis, isIndoor);

test('dustPoint: a mote is always inside the beam, at any time', () => {
  const p = new Vector3();
  for (let i = 0; i < 50; i++) {
    for (const t of [0, 3.7, 120, 5000]) {
      dustPoint(beam, axis, [(i * 0.137) % 1, (i * 0.291) % 1, (i * 0.449) % 1, (i * 0.613) % 1], t, p);
      assert.ok(beamContains(beam, axis, p), `${i} at ${t}`);
    }
  }
});

test('dustPoint: time zero (reduced motion) keeps a mote where it was, and a later time moves it', () => {
  const a = new Vector3(), b = new Vector3(), c = new Vector3();
  const seed = [0.2, 0.6, 0.3, 0.8];
  dustPoint(beam, axis, seed, 0, a);
  dustPoint(beam, axis, seed, 0, b);
  dustPoint(beam, axis, seed, 30, c);
  assert.ok(a.equals(b) && !a.equals(c));
  assert.ok(DUST_COUNT > 0 && DUST_COUNT <= 300, 'a cheap handful');
});

test('createRayDust: a mote stays one art pixel whatever the renderer pixel ratio', () => {
  globalThis.matchMedia = () => ({ matches: false });
  const dust = createRayDust(new Scene(), { getPixelRatio: () => 2 });
  dust.update(0, { axis, beams: [beam] }, new Color('#ffffff'));
  assert.equal(dust.points.material.size * 2, 1);
  delete globalThis.matchMedia;
});
