// Outside, a repeated piece uses one model and every copy is a little different:
// a shade seeded by its position, stable across loads, painted into the one static mesh.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { map } from '../support/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { buildingOutline, roofLayout, solidsOfBlocks } = await import('../../src/scene/roof-zones.js');
const { roofScenery } = await import('../../src/scene/roof-props.js');
const { buildStatic, setOrganicAssets } = await import('../../src/scene/organic.js');

const layout = roofLayout(buildingOutline(solidsOfBlocks(buildMap(new THREE.Scene(), map).blocks)));
const scenery = roofScenery(layout);
const variationOf = ({ shade, scale }) => JSON.stringify({ shade, scale });

test('RoofVariation_RepeatedModels_NoTwoCopiesAlike', () => {
  const byModel = Map.groupBy(scenery.placements, p => p.model);
  for (const [model, copies] of byModel) {
    if (copies.length < 2) continue;
    assert.ok(copies.every(p => p.shade), `${model}: every copy has a shade`);
    assert.equal(new Set(copies.map(variationOf)).size, copies.length, `${model}: two copies vary alike`);
  }
});

test('RoofVariation_SameLayout_SameVariationOnEveryLoad', () => {
  assert.deepEqual(roofScenery(layout).placements.map(variationOf), scenery.placements.map(variationOf));
});

test('RoofVariation_Shade_IsSubtle', () => {
  for (const { shade } of scenery.placements.filter(p => p.shade)) assert.ok(shade.every(c => Math.abs(c - 1) <= 0.08), `${shade}`);
});

test('RoofVariation_Shade_PaintsTheCopyInTheOneMesh', t => {
  t.after(() => setOrganicAssets(null));
  setOrganicAssets({ parts: { cube: [{ geometry: new THREE.BoxGeometry(1, 1, 1), material: new THREE.MeshLambertMaterial({ name: 'oak' }) }] } });
  const meshes = buildStatic([{ model: 'cube', at: [0, 0, 0] }, { model: 'cube', at: [5, 0, 0], shade: [0.9, 0.9, 0.9] }]);
  assert.equal(meshes.length, 1, 'no extra draw');
  const colors = meshes[0].geometry.attributes.color, half = colors.count / 2;
  assert.ok(Math.abs(colors.getX(half) - 0.9 * colors.getX(0)) < 1e-6);
});
