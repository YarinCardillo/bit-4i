import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import '../support/lawn-props.js';

// Materials create canvas textures on import.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { MAT } = await import('../../src/scene/materials.js');
const { organicMaterial, partsOf, setOrganicAssets, modelParts, recolourOrganic, tintOrganic } = await import('../../src/scene/organic.js');
const { setSaturation, saturate } = await import('../../src/scene/saturation.js');
const { createTimePalettes, MATERIAL_CLASSES } = await import('../../src/scene/time-palettes.js');

async function load(name) {
  const buf = readFileSync(new URL(`../../public/models/organico/${name}.glb`, import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  return partsOf(scene);
}
const hexes = attribute => new Set(Array.from({ length: attribute.count }, (_, i) =>
  new THREE.Color().fromBufferAttribute(attribute, i).getHexString()));

test('the opaque parts of a model become one geometry with its palette colours per vertex, on one material shared by all models', async t => {
  t.after(() => { setOrganicAssets(null); setSaturation(0); });
  setOrganicAssets({ parts: { potted_plant: await load('potted_plant'), christmas_tree: await load('christmas_tree'), floor_lamp: await load('floor_lamp') } });
  for (const name of ['potted_plant', 'christmas_tree']) {
    const own = new Map([...new Set((await load(name)).map(p => p.material))].map(m => [m.name, m]));
    const [surface, ...separate] = modelParts(name);
    assert.deepEqual(separate.map(p => p.material.name), name === 'christmas_tree' ? ['tree_star'] : []);
    assert.equal(surface.material, modelParts('potted_plant')[0].material, 'one material for every model');
    assert.equal(surface.material.vertexColors, true);
    for (const { material } of separate) own.delete(material.name);
    const expected = new Set([...own].map(([n, m]) => organicMaterial(n, m).color.getHexString()));
    assert.deepEqual(hexes(surface.geometry.attributes.color), expected, name);
  }
  const lamp = modelParts('floor_lamp');
  assert.ok(lamp.some(p => p.material.name !== 'organicSurface' && organicMaterial(p.material.name, p.material) === MAT.lampWarm), 'a lit shade keeps its own material');
  assert.equal(lamp.length, 2);
});

test('retinting the palette rewrites the colours of models already built', async t => {
  t.after(() => { setOrganicAssets(null); setSaturation(0); });
  setOrganicAssets({ parts: { potted_plant: await load('potted_plant') } });
  const { geometry } = modelParts('potted_plant')[0];
  const before = [...geometry.attributes.color.array];
  setSaturation(60);
  recolourOrganic();
  assert.notDeepEqual([...geometry.attributes.color.array], before);
});

test('the time-of-day tint of each palette class multiplies the colours of models already built', async t => {
  t.after(() => { setOrganicAssets(null); tintOrganic(null); });
  setOrganicAssets({ parts: { desk: await load('desk') } });
  const { geometry } = modelParts('desk')[0];
  const before = [...geometry.attributes.color.array];
  tintOrganic(() => [0.5, 1, 1]);
  assert.ok(geometry.attributes.color.array.every((v, i) => i % 3 ? v === before[i] : Math.abs(v - before[i] / 2) < 1e-6));
  tintOrganic(null);
  assert.deepEqual([...geometry.attributes.color.array], before);
});

test('the leaves of a potted plant keep their green at any hour, its pot follows the tint', async t => {
  t.after(() => { setOrganicAssets(null); tintOrganic(null); });
  setOrganicAssets({ parts: { potted_plant: await load('potted_plant') } });
  const { geometry } = modelParts('potted_plant')[0];
  const before = hexes(geometry.attributes.color);
  tintOrganic(() => [0.5, 1, 1]);
  const after = hexes(geometry.attributes.color);
  assert.ok(before.has(saturate('#35594a').getHexString()) && after.has(saturate('#35594a').getHexString()));
  assert.ok(!after.has(MAT.potGrey.color.getHexString()));
});

test('after a clock or saturation change the drawn colour equals the palette entry, tinted for the hour', async t => {
  t.after(() => { setOrganicAssets(null); setSaturation(0); tintOrganic(null); });
  setOrganicAssets({ parts: { potted_plant: await load('potted_plant') } });
  const { geometry } = modelParts('potted_plant')[0];
  const names = new Map(Object.entries(MAT).map(([name, material]) => [material, name]));
  const classOf = source => MATERIAL_CLASSES[source.name || names.get(source)];
  const palettes = createTimePalettes(() => [], classOf, tintOrganic);
  const drawn = () => Array.from(new Set(Array.from({ length: geometry.attributes.color.count }, (_, i) =>
    new THREE.Color().fromBufferAttribute(geometry.attributes.color, i).getHexString())));
  const colourOf = hex => new THREE.Color('#' + hex);

  palettes.apply(-30);
  const night = drawn();
  palettes.apply(40);
  const day = drawn();
  assert.notDeepEqual(night, day, 'the clock changes the drawn colours');
  const pot = MAT.potGrey.color;
  assert.ok(day.includes(pot.getHexString()), 'by day the drawn pot is the palette entry');
  palettes.apply(-30);
  assert.ok(drawn().some(hex => colourOf(hex).b > pot.b * 1.05 && colourOf(hex).r < pot.r), 'by night the stone class tints it blue');

  palettes.apply(40);
  setSaturation(80);
  recolourOrganic();
  const leaf = saturate('#35594a');
  assert.ok(drawn().includes(leaf.getHexString()), 'the leaf green follows the saturation slider');
});

test('a merged copy of a model (few copies on the floor) follows the saturation and the clock like an instanced one', async t => {
  t.after(() => { setOrganicAssets(null); setSaturation(0); tintOrganic(null); });
  const { TEST_ZONE } = await import('../../src/scene/organic.js');
  const zone = [...new Set(TEST_ZONE.map(z => z.model))];
  setOrganicAssets({ parts: { potted_plant: await load('potted_plant'), ...Object.fromEntries(await Promise.all(zone.map(async n => [n, await load(n)]))) } });
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const { buildMap } = await import('../../src/scene/map.js');
  const scene = new THREE.Scene();
  const blocks = [{ id: 'p1', kind: 'plant', pos: [0, 0, 0], isTall: true }, { id: 'p2', kind: 'plant', pos: [2, 0, 0], isTall: true }];
  const registry = buildMap(scene, { ground: [], zones: [{ name: 'z', blocks }] }, { mapMaterial: toonMaterial, viewFrom: new THREE.Vector3(1, 1, 1) });
  registry.batches.flush();
  const merged = [];
  scene.traverseVisible(o => { if (o.userData.sourceColors) merged.push(o); });
  assert.equal(merged.length, 1, 'two copies are merged, not instanced');
  const colours = () => hexes(merged[0].geometry.attributes.color);

  setSaturation(80);
  recolourOrganic();
  registry.batches.flush();
  assert.ok(colours().has(saturate('#35594a').getHexString()), 'the leaf green follows the saturation slider');

  tintOrganic(() => [0.5, 1, 1]);
  registry.batches.flush();
  const half = MAT.potGrey.color.clone();
  half.r *= 0.5;
  assert.ok(colours().has(half.getHexString()), 'the hour tint reaches the merged copy');
});

test('removing one desk does not dispose the material a second desk still draws with', async t => {
  t.after(() => setOrganicAssets(null));
  setOrganicAssets({ parts: { desk: await load('desk') } });
  const { createBlockRegistry } = await import('../../src/scene/blocks.js');
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const world = new THREE.Group();
  new THREE.Scene().add(world);
  const registry = createBlockRegistry(world, toonMaterial, new THREE.Vector3(1, 1, 1));
  const desks = ['a', 'b'].map(id => registry.add({ id, kind: 'desk', pos: [0, 0, 0] }, 'z'));
  let disposed = 0;
  const surface = desks[1].children.find(m => m.material.vertexColors).material;
  surface.addEventListener('dispose', () => disposed++);
  registry.remove('a');
  assert.equal(disposed, 0);
});

test('the lawn models follow the saturation slider like every other model', async t => {
  t.after(() => { setOrganicAssets(null); setSaturation(0); });
  const { TEST_ZONE, buildTestZone } = await import('../../src/scene/organic.js');
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const zone = [...new Set(TEST_ZONE.map(z => z.model))];
  setOrganicAssets({ parts: { potted_plant: await load('potted_plant'), ...Object.fromEntries(await Promise.all(zone.map(async n => [n, await load(n)]))) } });
  setSaturation(80);
  recolourOrganic();
  const lawn = new Set();
  buildTestZone(toonMaterial).traverse(o => { if (o.isMesh) hexes(o.geometry.attributes.color).forEach(h => lawn.add(h)); });
  assert.ok(lawn.has(saturate('#35594a').getHexString()), 'the lawn leaf_dark is the potted plant leaf_dark');
});

test('two lamps with an identical body share one geometry, so their bodies instance together', async t => {
  t.after(() => setOrganicAssets(null));
  const { shareIdenticalParts } = await import('../../src/scene/organic.js');
  const { createBlockRegistry } = await import('../../src/scene/blocks.js');
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const models = { desk_lamp: await load('desk_lamp'), shelf_lamp: await load('shelf_lamp') };
  shareIdenticalParts(models);
  setOrganicAssets({ parts: models });
  const scene = new THREE.Scene(), world = new THREE.Group();
  scene.add(world);
  const registry = createBlockRegistry(world, toonMaterial, new THREE.Vector3(1, 1, 1));
  const lamp = (model, mat) => ({ id: model, model, kind: 'custom', pos: [0, 0, 0], parts: [{ mat, size: [0.22, 0.43, 0.22], at: [0, 0.215, 0] }] });
  registry.add({ ...lamp('desk-lamp', 'lampCool') }, 'z');
  registry.add({ ...lamp('shelf-lamp', 'lampWarm') }, 'z');
  registry.batches.flush();
  const draws = [];
  scene.traverseVisible(o => { if (o.isMesh) draws.push(o); });
  assert.equal(draws.length, 3, 'one shared body and the two shades');
});
