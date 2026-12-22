import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import '../support/office.js';
import { EMPTY_OFFICE, setOffice } from '../../src/shared/office.js';
import { lightPoints } from '../../src/shared/light-points.js';
import { createLighting } from '../../src/viewer/lighting.js';
import { haloSources } from '../../src/viewer/halos.js';

// Materials create canvas textures on import.
globalThis.document = { addEventListener() {}, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { MAT } = await import('../../src/scene/materials.js');
const { modelFor, partsOf, setOrganicAssets, modelParts } = await import('../../src/scene/organic.js');
const { createBlockRegistry } = await import('../../src/scene/blocks.js');
const { buildMap } = await import('../../src/scene/map.js');

const litPart = (mat, y, x = 0) => ({ mat, size: [0.05, 0.05, 0.05], at: [x, y, 0] });

const examples = [
  { model: 'potted_plant_small', isTall: false },
  { model: 'potted_plant', isTall: true },
  { names: 'christmas-tree', model: 'christmas_tree', size: [0.55, 1.16, 0.55] },
  { names: 'floor-lamp', model: 'floor_lamp', size: [0.34, 1.68, 0.34], light: 'lampWarm', height: 1.55 },
  { names: 'desk-lamp', model: 'desk_lamp', size: [0.22, 0.43, 0.22], light: 'lampCool', height: 0.36 },
  { names: 'shelf-lamp', model: 'shelf_lamp', size: [0.22, 0.43, 0.22], light: 'lampWarm', height: 0.36 },
  { names: 'post-lantern', model: 'post_lantern', size: [0.3, 2.255, 0.3], light: 'lampAmber', height: 2.05 },
  { names: 'bollard', model: 'bollard', size: [0.24, 0.9, 0.24], light: 'lampAmber', height: 0.78 }
];

test('every plant, tree and lamp loads an instanced model at the original bounds and keeps the lamp centre and tone', async t => {
  t.after(() => setOrganicAssets(null));
  const pos = [0, 0, 0];
  for (const { names, model, isTall, size, light, height } of examples) {
    const entry = size
      ? { kind: 'custom', id: model, model: names, pos, parts: [{ mat: 'darkMetal', size, at: [0, size[1] / 2, 0] }, ...(light ? [litPart(light, height)] : [])] }
      : { kind: 'plant', id: model, pos, isTall };
    assert.equal(modelFor(entry), model);
    const bytes = readFileSync(new URL(`../../public/models/organico/${model}.glb`, import.meta.url));
    const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
    const parts = partsOf(scene);
    setOrganicAssets({ parts: { [model]: parts } });
    assert.ok(parts.length > 0 && modelParts(model).length <= 3, model);
    const triangles = parts.reduce((sum, { geometry }) => sum + (geometry.index ?? geometry.attributes.position).count / 3, 0);
    assert.ok(triangles <= (model.startsWith('potted_plant') ? 500 : 1500), `${model} has ${triangles} triangles`);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(scene).min.y) < 1e-6, model);
    setOrganicAssets(null);
    const original = createBlockRegistry(new THREE.Group()).add(entry);
    setOrganicAssets({ parts: { [model]: parts } });
    const fitted = createBlockRegistry(new THREE.Group()).add(entry);
    const drawn = modelParts(model);
    const body = fitted.children.filter(mesh => !mesh.instanceColor);
    assert.equal(body.length, drawn.length);
    assert.ok(body.every((m, i) => m.userData.isInstanced && m.geometry === drawn[i].geometry));
    // A lamp's shade keeps its own size, so only the other models fill the original bounds.
    for (const key of light ? [] : ['localSize', 'localCenter']) {
      assert.ok(original.userData[key].distanceTo(fitted.userData[key]) < 1e-6, model);
    }
    if (light) {
      const shade = fitted.children.find(m => m.material === MAT[light]);
      assert.ok(shade, light);
      const centre = new THREE.Box3().setFromObject(shade).getCenter(new THREE.Vector3());
      assert.ok(centre.distanceTo(new THREE.Vector3(0, height, 0)) < 1e-6, model);
    }
  }
});

test('identical parts of different models share one geometry and one material, so they draw together', async () => {
  const { shareIdenticalParts } = await import('../../src/scene/organic.js');
  const part = (name, x) => ({ geometry: new THREE.BoxGeometry(1, 1, 1).translate(x, 0, 0), material: { name } });
  const models = { a: [part('leaf', 0), part('pot_grey', 0)], b: [part('leaf', 0), part('pot_white', 0)], c: [part('leaf', 1)] };
  shareIdenticalParts(models);
  assert.equal(models.b[0].geometry, models.a[0].geometry);
  assert.equal(models.b[0].material, models.a[0].material);
  assert.notEqual(models.b[1].material, models.a[1].material);
  assert.notEqual(models.c[0].geometry, models.a[0].geometry);
});

async function fittedFloorLamp(parts) {
  const bytes = readFileSync(new URL('../../public/models/organico/floor_lamp.glb', import.meta.url));
  const modelParts = partsOf((await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')).scene);
  setOrganicAssets({ parts: { floor_lamp: modelParts } });
  const entry = { kind: 'custom', id: 'lamp-1', model: 'floor-lamp', pos: [0, 0, 0], parts };
  const block = createBlockRegistry(new THREE.Group()).add(entry);
  const box = mesh => new THREE.Box3().setFromObject(mesh);
  const original = modelParts.find(p => p.material.name === 'lamp_warm').geometry;
  original.computeBoundingBox();
  return { block, originalSize: original.boundingBox.getSize(new THREE.Vector3()), box, entry };
}
const shadeOf = (block, mat) => block.children.find(m => m.material === MAT[mat]);
const post = (height, x = 0) => ({ mat: 'darkMetal', size: [0.035, height, 0.035], at: [x, height / 2, 0] });

test('indoor floor lamps keep their map entries without meshes or effects, and exterior lamps keep their fixture and amber', async t => {
  t.after(() => setOrganicAssets(null));
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
  t.after(() => { delete globalThis.matchMedia; });
  const bytes = readFileSync(new URL('../../public/models/organico/floor_lamp.glb', import.meta.url));
  const floorParts = partsOf((await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')).scene);
  const floor = (id, x) => ({ id, kind: 'custom', isFloor: true, pos: [x, 0, 0], rot: 90,
    parts: [{ mat: 'oakFloor', size: [2, 0.16, 4], at: [0, -0.08, 0] }] });
  const lamp = (id, x, mat) => ({ id, kind: 'custom', model: 'floor-lamp', pos: [x, 0, 0], parts: [post(1.42), litPart(mat, 1.55)] });
  const map = { ground: [], indoorLights: [[0, 2.8, 0]], zones: [
    { name: 'Floors', blocks: [floor('tile-hall', 0), floor('tile-kitchen', 5), floor('tile-exterior', 10)] },
    { name: 'Lamps', blocks: [lamp('lamp-1', 1.5, 'lampWarm'), lamp('lamp-2', 5, 'lampWarm'), lamp('lamp-outside', 10, 'lampAmber')] }
  ] };
  const saved = structuredClone(map);
  const scene = new THREE.Scene();
  setOrganicAssets({ parts: { floor_lamp: floorParts } });
  const { byId } = buildMap(scene, map);
  assert.equal(byId.get('lamp-1').children.length, 0);
  assert.equal(byId.get('lamp-2').children.length, 0);
  assert.equal(shadeOf(byId.get('lamp-outside'), 'lampAmber')?.geometry, floorParts.find(p => p.material.name === 'lamp_warm').geometry);
  assert.deepEqual(map, saved);

  const lights = lightPoints(map);
  assert.deepEqual(lights.map(p => p[3]), ['amber']);
  createLighting(scene, lights, { isFlat: true });
  assert.deepEqual(scene.children.filter(o => o.isPointLight).map(o => o.color.getHexString()), ['ffd68a']);
  assert.deepEqual(haloSources({ blocks: [], lampLights: lights, screensOn: false }).map(p => p.color.getHexString()), ['ffcf6b']);
});

test('a floor lamp is rebuilt when a floor edit moves it indoors or outdoors', async t => {
  t.after(() => setOrganicAssets(null));
  globalThis.matchMedia = () => ({ matches: true, addEventListener() {} });
  t.after(() => { delete globalThis.matchMedia; });
  const bytes = readFileSync(new URL('../../public/models/organico/floor_lamp.glb', import.meta.url));
  const floorParts = partsOf((await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '')).scene);
  setOrganicAssets({ parts: { floor_lamp: floorParts } });
  const floor = { id: 'pavimento-1', kind: 'custom', isFloor: true, pos: [0, 0, 0], rot: 90, parts: [{ mat: 'oakFloor', size: [2, 0.16, 4], at: [0, -0.08, 0] }] };
  const lamp = { id: 'lamp-1', kind: 'custom', model: 'floor-lamp', pos: [0, 0, 0], parts: [post(1.42), litPart('lampWarm', 1.55)] };
  const map = { ground: [], indoorLights: [[0, 2.8, 0]], zones: [{ name: 'Floors', blocks: [floor] }, { name: 'Lamps', blocks: [lamp] }] };
  let isInside = true;
  const registry = buildMap(new THREE.Scene(), map, { isIndoors: () => isInside });
  assert.equal(registry.byId.get('lamp-1').children.length, 0);
  isInside = false;
  registry.reclassifyLamps(map);
  assert.ok(registry.byId.get('lamp-1').children.length > 0, 'a lamp left outside shows its fixture');
  const outside = registry.byId.get('lamp-1');
  registry.reclassifyLamps(map);
  assert.equal(registry.byId.get('lamp-1'), outside, 'an unchanged lamp is kept');
  isInside = true;
  registry.reclassifyLamps(map);
  assert.equal(registry.byId.get('lamp-1').children.length, 0, 'a lamp moved inside hides its fixture');
});

test('a lamp without a lit part keeps its boxes, there is no light to place', () => {
  assert.equal(modelFor({ kind: 'custom', model: 'floor-lamp', parts: [post(1.4)] }), undefined);
});

test('a 2 m floor lamp with a light at 1.55 m puts its unscaled shade on the light', async t => {
  t.after(() => setOrganicAssets(null));
  const { block, originalSize, box } = await fittedFloorLamp([post(2), litPart('lampWarm', 1.55)]);
  const shade = shadeOf(block, 'lampWarm');
  const size = box(shade).getSize(new THREE.Vector3());
  assert.ok(Math.abs(box(shade).getCenter(new THREE.Vector3()).y - 1.55) < 0.01);
  assert.ok(size.distanceTo(originalSize) < 1e-6, 'the shade keeps the model size');
  const stemTop = Math.max(...block.children.filter(m => m !== shade).map(m => box(m).max.y));
  assert.ok(stemTop <= box(shade).max.y && stemTop < 1.7, 'the stem stops at the shade, not at the top of the block');
});

test('the bundled floor lamp has its shade at 1.55 m', async t => {
  t.after(() => setOrganicAssets(null));
  const { block, box } = await fittedFloorLamp([{ mat: 'darkMetal', size: [0.28, 0.03, 0.28], at: [0, 0.015, 0] }, post(1.42),
    { mat: 'lampWarm', size: [0.34, 0.26, 0.34], at: [0, 1.55, 0] }].map((p, i) => i === 1 ? { ...p, at: [0, 0.74, 0] } : p));
  assert.ok(Math.abs(box(shadeOf(block, 'lampWarm')).getCenter(new THREE.Vector3()).y - 1.55) < 0.01);
});

test('an off-centre lampCool part moves the shade there and gives it the cool tone', async t => {
  t.after(() => setOrganicAssets(null));
  const { block, box, originalSize } = await fittedFloorLamp([post(1.6), litPart('lampCool', 1.4, 0.3)]);
  assert.ok(!shadeOf(block, 'lampWarm'));
  const centre = box(shadeOf(block, 'lampCool')).getCenter(new THREE.Vector3());
  assert.ok(centre.distanceTo(new THREE.Vector3(0.3, 1.4, 0)) < 0.01);
  assert.ok(box(shadeOf(block, 'lampCool')).getSize(new THREE.Vector3()).distanceTo(originalSize) < 1e-6, 'the model shade, not a box');
});

test('the Christmas tree tiers fill the footprint of the box tree: 0.55 wide at the bottom tier and 0.5 at the middle, 0.4 at the top, at the same height', async () => {
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(new URL('../../public/models/organico/christmas_tree.glb', import.meta.url))).buffer, '');
  const size = new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.y - 1.16) < 1e-3, 'same height');
  const leaves = partsOf(scene).find(p => p.material.name === 'leaf_dark').geometry.attributes.position;
  // Widest vertex of the boughs just above each tier's start, against the old box width at that height.
  const reach = (from, to) => {
    let x = 0, z = 0;
    for (let i = 0; i < leaves.count; i++) {
      const y = leaves.getY(i);
      if (y >= from && y <= to) { x = Math.max(x, Math.abs(leaves.getX(i))); z = Math.max(z, Math.abs(leaves.getZ(i))); }
    }
    return Math.min(x, z) * 2;
  };
  assert.ok(reach(0.21, 0.30) >= 0.9 * 0.55, 'lowest tier');
  assert.ok(reach(0.40, 0.49) >= 0.9 * 0.55, 'middle tier');
  assert.ok(reach(0.59, 0.68) >= 0.9 * 0.4, 'top tier');
});

test('the Christmas tree has no gap between its tiers when seen from the side', async () => {
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(new URL('../../public/models/organico/christmas_tree.glb', import.meta.url))).buffer, '');
  scene.updateMatrixWorld(true);
  const BODY_START = 0.15, BODY_END = 0.95, STEP = 0.005;
  for (let y = BODY_START; y <= BODY_END; y += STEP) {
    const hits = new THREE.Raycaster(new THREE.Vector3(-1, y, 0), new THREE.Vector3(1, 0, 0)).intersectObject(scene, true);
    assert.ok(hits.length > 0, `nothing at height ${y.toFixed(3)}`);
  }
});

test('the decorated Christmas tree draws the fixed bulbs and the clock-lit spark without outlines', async t => {
  t.after(() => setOrganicAssets(null));
  const bytes = readFileSync(new URL('../../public/models/organico/christmas_tree.glb', import.meta.url));
  const { scene: model } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  setOrganicAssets({ parts: { christmas_tree: partsOf(model) } });
  const scene = new THREE.Scene(), world = new THREE.Group();
  scene.add(world);
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const registry = createBlockRegistry(world, toonMaterial, new THREE.Vector3(1, 1, 1));
  const block = registry.add({ kind: 'custom', id: 'tree', model: 'christmas-tree', pos: [2, 0, 3], rot: 90,
    parts: [{ mat: 'plantDark', size: [0.55, 1.16, 0.55], at: [0, 0.58, 0] }] });
  registry.batches.flush();
  const draws = [];
  scene.traverseVisible(mesh => { if (mesh.userData.noOutline && mesh.instanceColor) draws.push(mesh); });

  assert.equal(draws.length, 1, 'all bulbs are drawn together');
  const [bulbs] = draws;
  const source = block.children.find(mesh => mesh.instanceColor);
  assert.equal(bulbs.castShadow, false);
  assert.equal(bulbs.material.isMeshBasicMaterial, true);
  assert.ok(bulbs.count > 3);
  assert.deepEqual(bulbs.matrix, source.matrixWorld, 'the batch follows the tree position and rotation');
  const colours = new Set(), tiers = new Set();
  for (let i = 0; i < bulbs.count; i++) {
    const matrix = new THREE.Matrix4(), colour = new THREE.Color();
    bulbs.getMatrixAt(i, matrix);
    bulbs.getColorAt(i, colour);
    tiers.add(Math.floor(matrix.elements[13] / 0.2));
    colours.add(colour.getHexString());
  }
  assert.equal(tiers.size, 3);
  assert.equal(colours.size, 3);
  const sparkDraws = [];
  scene.traverseVisible(mesh => {
    if (mesh.material?.name === 'tree_star') sparkDraws.push(mesh);
  });
  assert.equal(sparkDraws.length, 1, 'the spark keeps its own draw');
  const [spark] = sparkDraws;
  assert.equal(spark.userData.noOutline, true);
  assert.equal(spark.castShadow, false);
  assert.equal(spark.material.isMeshBasicMaterial, true);
  const { VIEW_FROM } = await import('../../src/viewer/camera-rig.js');
  const positions = spark.geometry.attributes.position;
  const point = new THREE.Vector3();
  const depths = Array.from({ length: positions.count }, (_, i) => point.fromBufferAttribute(positions, i).dot(VIEW_FROM));
  assert.ok(Math.abs(Math.max(...depths) - Math.min(...depths) - 0.01) < 1e-5, 'the spark is 1 cm deep along the camera axis');
  const { setChristmasTreeDaylight } = await import('../../src/scene/organic-models/green.js');
  t.after(() => setChristmasTreeDaylight(1));
  setChristmasTreeDaylight(1);
  assert.equal(spark.material.color.getHexString(), 'f2c14e');
  const noon = spark.material.color.r;
  setChristmasTreeDaylight(0.5);
  const dusk = spark.material.color.r;
  setChristmasTreeDaylight(0);
  assert.ok(noon < dusk && dusk < spark.material.color.r);
});

test('a tree of the office named like the engine\'s furniture is lit like it, by its star', async t => {
  t.after(() => { setOrganicAssets(null); setOffice(EMPTY_OFFICE); });
  const bytes = readFileSync(new URL('../../public/models/organico/christmas_tree.glb', import.meta.url));
  const { scene: model } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  setOffice({ ...EMPTY_OFFICE, models: { 'christmas-tree': 'v' } });
  setOrganicAssets({ parts: { 'christmas-tree': partsOf(model) } });
  const world = new THREE.Group();
  new THREE.Scene().add(world);
  const block = createBlockRegistry(world, (await import('../../src/scene/toon.js')).toonMaterial, new THREE.Vector3(1, 1, 1))
    .add({ kind: 'custom', id: 'tree', model: 'christmas-tree', pos: [2, 0, 3], rot: 0, parts: [{ mat: 'plantDark', size: [0.55, 1.16, 0.55], at: [0, 0.58, 0] }] });
  assert.equal(block.userData.treeLights.length, 4, 'one light for each tier of bulbs and one for the star');
});

test('the clock increases bulb brightness towards evening without moving or recolouring the instances', async () => {
  const { christmasTreeLights, setChristmasTreeDaylight } = await import('../../src/scene/organic-models/green.js');
  const tree = christmasTreeLights();
  const placements = [...tree.instanceMatrix.array], colours = [...tree.instanceColor.array];
  setChristmasTreeDaylight(1);
  const noon = tree.material.color.r;
  setChristmasTreeDaylight(0.5);
  const dusk = tree.material.color.r;
  setChristmasTreeDaylight(0);
  assert.ok(noon > 0 && noon < dusk && dusk < tree.material.color.r);
  assert.deepEqual([...tree.instanceMatrix.array], placements);
  assert.deepEqual([...tree.instanceColor.array], colours);
  setChristmasTreeDaylight(1);
});
