import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { phaseWeights, createTimePalettes, PALETTES } from '../../src/scene/time-palettes.js';
import { T3SSEL8R_TINTS } from '../../src/scene/t3ssel8r-palette.js';

const sum = w => w.day + w.golden + w.dusk + w.night;

test('phaseWeights: one phase at each anchor, always summing to 1, blending in between', () => {
  assert.deepEqual(phaseWeights(40), { day: 1, golden: 0, dusk: 0, night: 0 });
  assert.deepEqual(phaseWeights(-30), { day: 0, golden: 0, dusk: 0, night: 1 });
  for (let e = -20; e <= 50; e += 0.5) assert.ok(Math.abs(sum(phaseWeights(e)) - 1) < 1e-9, String(e));
  const between = phaseWeights(-8.5);
  assert.ok(between.dusk > 0 && between.night > 0 && between.day === 0);
});

function entry(name, hex) {
  const source = { name, color: new THREE.Color(hex) };
  return { source, material: { color: new THREE.Color(0) } };
}

test('time palettes: the day phase leaves every material exactly as it was', () => {
  const entries = [entry('wood', '#c08040'), entry('wall', '#e6dcc0')];
  const palettes = createTimePalettes(() => entries, s => s.name);
  palettes.apply(60);
  for (const { source, material } of entries) assert.ok(material.color.equals(source.color));
});

test('time palettes: each phase takes the tint fitted at its anchor, and unknown classes stay put', () => {
  const entries = [entry('plant', '#808080'), entry('path', '#808080'), entry('wood', '#808080'), entry('none', '#808080')];
  const palettes = createTimePalettes(() => entries, s => s.name);
  const expected = (name, tint) => {
    const c = new THREE.Color('#808080');
    return [c.r * tint[0], c.g * tint[1], c.b * tint[2]];
  };
  for (const [elevation, phase] of [[2, 'golden'], [-5, 'dusk'], [-12, 'night']]) {
    palettes.apply(elevation);
    for (const { source, material } of entries.slice(0, 3)) {
      const [r, g, b] = expected(source.name, PALETTES[source.name][phase]);
      assert.ok(Math.abs(material.color.r - r) + Math.abs(material.color.g - g) + Math.abs(material.color.b - b) < 1e-9, source.name + ' ' + phase);
    }
  }
  assert.ok(entries[3].material.color.equals(entries[3].source.color));
});

test('time palettes: plants and the outdoor paving take the tints fitted on his frames, indoor classes keep their own', () => {
  for (const tints of Object.values(T3SSEL8R_TINTS)) {
    for (const tint of Object.values(tints).flat()) assert.ok(tint >= 0.3 && tint <= 3, 'clamped: ' + tint);
  }
  // The golden hour's colour is in the light, so its tints stay near 1.
  for (const tint of Object.values(T3SSEL8R_TINTS.golden).flat()) assert.ok(tint >= 0.7 && tint <= 1.6, 'golden: ' + tint);
  for (const phase of ['golden', 'dusk', 'night']) {
    assert.deepEqual(PALETTES.plant[phase], T3SSEL8R_TINTS[phase].plant);
    assert.deepEqual(PALETTES.path[phase], T3SSEL8R_TINTS[phase].other);
  }
  assert.deepEqual(PALETTES.stone, { golden: [1.08, 0.96, 0.8], dusk: [0.94, 0.86, 1.0], night: [0.85, 0.92, 1.08] }, 'indoor tile');
  assert.deepEqual(PALETTES.wood, { golden: [1.1, 0.94, 0.76], dusk: [0.96, 0.8, 0.92], night: [0.8, 0.9, 1.12] });
  // Our dusk light is already blue: the dusk tint must not push blue the way the old single tint did.
  assert.ok(PALETTES.plant.dusk[2] < 2 && PALETTES.path.dusk[2] <= 1);
});

test('time palettes: apply is idempotent and tints from the source colour, not the last result', () => {
  const entries = [entry('wall', '#e6dcc0')];
  const palettes = createTimePalettes(() => entries, s => s.name);
  palettes.apply(-8);
  const once = entries[0].material.color.clone();
  palettes.apply(-8);
  assert.ok(entries[0].material.color.equals(once));
});
