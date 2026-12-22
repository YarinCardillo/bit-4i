import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.location = { search: '?palette=ab&nitido=oggi&organico=1' };
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { vividGroundColor } = await import('../../src/scene/vivid-palette.js');
const { PALETTES } = await import('../../src/scene/time-palettes.js');
const { patternTone } = await import('../../src/scene/patterns.js');
const { toonMaterial } = await import('../../src/scene/toon.js');
const { MeshLambertMaterial } = await import('three');

test('the retired palette flag leaves the measured ground colour and golden-hour tint in use', () => {
  assert.equal(vividGroundColor('#243b2f'), '#ceddb1');
  assert.deepEqual(PALETTES.plant.golden, [0.91, 1.28, 1.58]);
});

test('the retired sharpness flag leaves the calm texture in use', () => {
  assert.equal(patternTone('carpet', 0, 0), '#dde1da');
});

test('the organic flag still enables toon band perturbation alongside retired flags', () => {
  const material = toonMaterial(new MeshLambertMaterial());
  assert.equal(material.customProgramCacheKey(), 'organic-bands');
});
