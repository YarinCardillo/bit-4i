import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Vector3, Scene } from 'three';
import { sunAxis, activeBeams, beamPoint, beamContains, beamQuads, shaftBands, createSunbeams, sunBeamsOf, rayAxis, rayColour, WINDOW_HEIGHT, MAX_REACH, MAX_RAY_QUADS, SLAB_LAYERS } from '../../src/viewer/sunbeams.js';

// A room in x 0..10, z 0..10; a south window (z = 10) three metres wide, and an inner partition.
const isIndoor = (x, z) => x > 0 && x < 10 && z > 0 && z < 10;
const south = { x: 5, z: 10, rotationY: 0, length: 3 };
const clear = { sunElevation: 40, sunAzimuth: 180, cloudiness: 0, isRaining: false };

test('sunAxis: due south at 40 degrees points to the south and up; no beams below the horizon or under cloud', () => {
  const axis = sunAxis(clear);
  assert.ok(axis.z > 0.7 && axis.y > 0.6 && Math.abs(axis.x) < 1e-9, 'south is +Z on this map');
  assert.equal(sunAxis({ ...clear, sunElevation: 2 }), null);
  assert.equal(sunAxis({ ...clear, cloudiness: 0.9 }), null);
  assert.equal(sunAxis({ ...clear, isRaining: true }), null);
});

test('activeBeams: only a window with the sun outside and a room inside lets a beam in', () => {
  const north = { x: 5, z: 0, rotationY: 0, length: 3 };
  const beams = activeBeams([south, north], sunAxis(clear), isIndoor);
  assert.equal(beams.length, 1);
  assert.equal(beams[0].centre.z, 10);
  assert.ok(beams[0].normal.z > 0, 'the normal faces the sun');
});

test('beamQuads: the floor patch starts at the wall and reaches H over tan(elevation) inside', () => {
  const axis = sunAxis(clear);
  const [beam] = activeBeams([south], axis, isIndoor);
  const [slab, , , , patch] = beamQuads(beam, axis, true);
  assert.ok(Math.abs(patch.origin.z - 10) < 1e-9 && patch.origin.y < 0.1);
  const reach = WINDOW_HEIGHT / Math.tan(40 * Math.PI / 180);
  assert.ok(Math.abs(patch.v.z - -reach) < 1e-6 && Math.abs(patch.u.x) === 3);
  assert.ok(Math.abs(slab.origin.y - WINDOW_HEIGHT) < 1e-9);
});

test('beamQuads: a low sun is clamped to the maximum reach', () => {
  const axis = sunAxis({ ...clear, sunElevation: 9 });
  const [beam] = activeBeams([south], axis, isIndoor);
  const patch = beamQuads(beam, axis, true)[4];
  assert.ok(Math.hypot(patch.v.x, patch.v.z) <= MAX_REACH + 1e-9);
});

test('beamPoint: every point it gives lies inside the beam, so dust placed there is lit', () => {
  const axis = sunAxis({ ...clear, sunAzimuth: 150, sunElevation: 30 });
  const [beam] = activeBeams([south], axis, isIndoor);
  assert.ok(beam);
  const p = new Vector3();
  for (const [s, h, m] of [[0, 0, 0], [1, 1, 1], [0.5, 0.5, 0.5], [0.2, 0.9, 0.7], [0.9, 0.1, 0.3]]) {
    beamPoint(beam, axis, s, h, m, p);
    assert.ok(beamContains(beam, axis, p), [s, h, m].join());
    assert.ok(p.y >= -1e-9);
  }
  assert.ok(!beamContains(beam, axis, new Vector3(5, 1, 3).setX(40)));
});

test('shaftBands: a few flat steps of equal alpha, narrowing to a thin core, that add up to the full shaft', () => {
  const bands = shaftBands();
  assert.equal(bands.length, 3);
  assert.ok(bands[0].width < 1 && bands[0].width > bands[1].width && bands[1].width > bands[2].width, 'a gap is left at the window edges');
  assert.ok(bands.every(b => b.alpha === bands[0].alpha));
  assert.ok(Math.abs(bands.reduce((sum, b) => sum + b.alpha, 0) - 1) < 1e-9);
});

test('beamQuads: bands alone are nested centred strips and a narrower, fainter, tinted patch', () => {
  const axis = sunAxis({ ...clear, sunElevation: 4 });
  const [beam] = activeBeams([south], axis, isIndoor);
  const quads = beamQuads(beam, axis, false);
  assert.equal(quads.length, 4);
  assert.ok(Math.abs(quads[2].u.length() - 0.6) < 1e-9, 'the narrowest strip is a fifth of the 3 m window');
  for (const q of quads) assert.ok(Math.abs(q.origin.x + q.u.x / 2 - 5) < 1e-9, 'strips and patch share the window centre');
  assert.ok(Math.abs(quads[3].u.length() - 2.1) < 1e-9 && quads[3].alpha < 0.2);
  assert.ok(Math.abs(quads[0].alpha - 0.14 / 3 * 2.2) < 1e-9);
  assert.ok(quads.every(q => q.isTinted === 1));
});

test('rayAxis: the sun by day, the fixed moon axis after dark, nothing under cloud or rain', () => {
  const moon = new Vector3(0, 1, 0);
  assert.ok(rayAxis(clear, moon).z > 0.7);
  assert.ok(rayAxis({ ...clear, sunElevation: 4 }, moon), 'a low sun still shines in');
  assert.equal(rayAxis({ ...clear, sunElevation: -20 }, moon), moon);
  assert.equal(rayAxis({ ...clear, sunElevation: -20, isRaining: true }, moon), null);
  assert.equal(rayAxis({ ...clear, cloudiness: 0.9 }, moon), null);
});

test('rayColour: near neutral by day, orange towards the horizon, cool by night', () => {
  const noon = rayColour(60), low = rayColour(4), night = rayColour(-20);
  assert.ok(noon.r > noon.b && low.r > low.b && night.b > night.r);
  assert.ok(low.g < noon.g, 'the low sun is the deeper orange');
});

test('beamQuads: high sun overlays the fixed-strength strips on a full-width slab and patch', () => {
  const axis = sunAxis(clear);
  const [beam] = activeBeams([south], axis, isIndoor);
  const quads = beamQuads(beam, axis, true);
  assert.equal(quads.length, 8, 'full-width slab, 3 strips, full-width patch, 3 floor strips');
  assert.deepEqual([quads[0], quads[4]].map(q => [q.u.length(), q.alpha, q.isTinted]), [[3, 0.14, 0], [3, 0.2, 0]]);
  assert.ok(Math.abs(quads[1].alpha - 0.14 / 3 * 3.2) < 1e-9);
  assert.ok(Math.abs(quads[5].alpha - 0.2 / 3 * 3.2 * 0.5) < 1e-9);
  assert.ok([...quads.slice(1, 4), ...quads.slice(5)].every(q => q.isTinted === 1));
});

test('beamQuads: a low sun does not draw the floor patch past the interior floor', () => {
  const lowSun = sunAxis({ ...clear, sunElevation: 4 });
  const shallow = (x, z) => x > 0 && x < 10 && z > 7 && z < 10; // a room only three metres deep
  const [beam] = activeBeams([south], lowSun, shallow);
  assert.ok(beam);
  for (const hasBaseLight of [false, true]) {
    const quads = beamQuads(beam, lowSun, hasBaseLight);
    const patches = quads.filter(q => Math.abs(q.origin.y - 0.03) < 1e-9);
    assert.ok(patches.length > 0);
    for (const p of patches) assert.ok(Math.hypot(p.v.x, p.v.z) <= 3 + 1e-6, 'patch depth ' + Math.hypot(p.v.x, p.v.z));
  }
});

test('beamQuads: a corner can clip one edge while the indoor floor remains lit', () => {
  const axis = sunAxis({ ...clear, sunAzimuth: 135 });
  const [beam] = activeBeams([{ ...south, x: 1.5 }], axis, isIndoor);
  assert.ok(beam);
  for (const hasBaseLight of [false, true]) {
    const patches = beamQuads(beam, axis, hasBaseLight).filter(q => q.isFloor);
    assert.ok(patches.some(q => q.v.length() > 0.5), 'some of the floor is lit');
    for (const patch of patches) {
      for (const across of [0, 0.5, 1]) {
        const [left, right] = patch.vScale;
        const length = left + (right - left) * across;
        if (length <= 0) continue;
        const end = patch.origin.clone().addScaledVector(patch.u, across).addScaledVector(patch.v, length);
        assert.ok(isIndoor(end.x, end.z), 'the clipped patch ends inside the floor');
      }
    }
  }
});

test('sunBeamsOf: the shaft axis and colour are a snapshot, so a later change to the moon axis does not move them', () => {
  const moon = new Vector3(0, 1, 0);
  const sun = sunBeamsOf([], { ...clear, sunElevation: -20 }, moon);
  moon.set(1, 0, 0);
  assert.deepEqual(sun.axis.toArray(), [0, 1, 0]);
  assert.deepEqual(sun.colour.toArray(), rayColour(-20).toArray());
});

test('createSunbeams: when the buffer fills, the full-width quads are kept', () => {
  const [beam] = activeBeams([south], sunAxis(clear), isIndoor);
  const built = createSunbeams(new Scene());
  built.update(Array(40).fill(beam), sunAxis(clear), 1, rayColour(40), true);
  const { instanceCount } = built.mesh.geometry;
  assert.equal(instanceCount, MAX_RAY_QUADS);
  const plain = [...built.mesh.geometry.getAttribute('aTint').array.slice(0, instanceCount)].filter(t => t === 0).length;
  assert.equal(plain, 80, 'two plain quads per window, all 40 windows');
});

test('createSunbeams: the light in the air is a stack of sheets sharing its strength, so it does not cut a figure in two', () => {
  const { mesh } = createSunbeams(new Scene());
  const sheets = new Set(Array.from({ length: mesh.geometry.getAttribute('position').count }, (_, i) => mesh.geometry.getAttribute('position').getZ(i)));
  assert.ok(SLAB_LAYERS >= 6, 'fewer sheets leave steps the eye reads as cuts');
  assert.deepEqual([...sheets].sort((a, b) => a - b), Array.from({ length: SLAB_LAYERS }, (_, i) => i));
  assert.match(mesh.material.vertexShader, new RegExp(`aAlpha / ${SLAB_LAYERS}\\.0`));
});
