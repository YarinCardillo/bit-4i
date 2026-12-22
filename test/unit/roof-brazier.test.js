import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import '../support/office.js';

// Materials create canvas textures on import.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { fireGlow, FIRE_FLICKER } = await import('../../src/viewer/roof-brazier.js');
const { partsOf, organicMaterial } = await import('../../src/scene/organic.js');

test('FireGlow_ByPhase_StrongestAtNightWeakByDay', () => {
  const day = fireGlow(0, 0, true), dusk = fireGlow(0.6, 0, true), night = fireGlow(1, 0, true);
  assert.ok(day < dusk && dusk < night, `${day} ${dusk} ${night}`);
  assert.equal(night, 1);
  assert.ok(day <= 0.2);
});

test('FireGlow_ReducedMotion_HoldsStill', () => {
  const still = [0, 0.3, 1.7, 9.2].map(t => fireGlow(1, t, true));
  assert.ok(still.every(v => v === still[0]));
});

test('FireGlow_InMotion_FlickersInStepsWithinItsRange', () => {
  const values = Array.from({ length: 200 }, (_, i) => fireGlow(1, i * 0.05, false));
  assert.ok(new Set(values).size > 10, 'it flickers');
  assert.ok(values.every(v => v >= 1 - FIRE_FLICKER && v <= 1 + FIRE_FLICKER));
  assert.equal(fireGlow(1, 2.001, false), fireGlow(1, 2.002, false), 'held between steps, as hand animation');
});

for (const [model, budget] of [['brazier', 1600], ['fire_bench', 1600]]) {
  test(`RoofBrazierModels_${model}_LoadsWithKnownMaterialsUnderBudget`, async () => {
    const bytes = readFileSync(new URL(`../../public/models/organico/${model}.glb`, import.meta.url));
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
    let triangles = 0;
    for (const { geometry, material } of partsOf(scene)) {
      organicMaterial(material.name, material);
      triangles += (geometry.index ? geometry.index.count : geometry.attributes.position.count) / 3;
    }
    assert.ok(triangles > 100 && triangles <= budget, `${model}: ${triangles} triangles`);
  });
}
