import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelFile, map as shipped } from '../support/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.location = { search: '?organico=1' };
const { RULES } = await import('../../src/scene/organic-models/storage.js');
const { MAT } = await import('../../src/scene/materials.js');
const { FURNITURE } = await import('../../src/shared/furniture.js');
const { litPartsOf } = await import('../../src/shared/light-points.js');
const { organicSurface, partsOf, setOrganicAssets, modelFor, modelParts, recolourOrganic, tintOrganic } = await import('../../src/scene/organic.js');
const { createBlockRegistry } = await import('../../src/scene/blocks.js');

const entries = [
  ...Object.entries(FURNITURE).filter(([, { kind, glb, starts }]) => kind === 'custom' && glb && !litPartsOf(starts).length).map(([model, { kind, glb }]) => ({ kind, model, glb })),
  ...RULES.map(({ model, ...rule }) => ({ kind: rule.kind, ...rule.fields, glb: model }))
];

async function loadModel(model) {
  const file = readFileSync(new URL(`../../public/models/organico/${model}.glb`, import.meta.url));
  const gltf = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '');
  return gltf.scene;
}

function sameBounds(actual, expected) {
  for (const end of ['min', 'max']) assert.ok(actual[end].distanceTo(expected[end]) < 1e-6, end);
}

test('each model a block can name, and each storage kind, loads its file and replaces the boxes at their original bounds', async () => {
  for (const { glb: model, ...fields } of entries) {
    const entry = { id: 'x', ...fields, pos: [1, 0.8, -2], rot: 90,
      parts: [{ mat: 'greyMetal', size: [1.73, 1.07, 0.49], at: [0.2, 0.6, -0.1] }] };
    assert.equal(modelFor(entry), model);
    const scene = await loadModel(model);
    const parts = partsOf(scene);
    setOrganicAssets({ parts: { [model]: parts } });
    assert.ok(parts.length > 0 && modelParts(model).length <= 3, model);
    assert.ok(parts.reduce((sum, p) => sum + p.geometry.index.count / 3, 0) < 1500, model);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(scene).min.y) < 1e-6, model);
    setOrganicAssets(null);
    const boxes = createBlockRegistry(new THREE.Group()).add(entry);
    setOrganicAssets({ parts: { [model]: parts } });
    const block = createBlockRegistry(new THREE.Group()).add(entry);
    sameBounds(new THREE.Box3().setFromObject(block), new THREE.Box3().setFromObject(boxes));
    const drawn = modelParts(model);
    assert.equal(block.children.filter(child => !child.instanceColor).length, drawn.length); // the tree's bulbs are its own
    if (model === 'laptop') {
      assert.ok(block.children.some(child => child.material === MAT.codeScreen), model);
    }
    block.children.filter(child => !child.instanceColor).forEach((child, i) => {
      assert.equal(child.geometry, drawn[i].geometry);
      assert.ok(child.userData.isInstanced);
    });
  }
});

async function checkScreen(model, parts) {
  const entry = { id: 'x', kind: 'custom', model, pos: [0, 0, 0], parts };
  const { glb } = FURNITURE[model];
  setOrganicAssets({ parts: { [glb]: partsOf(await loadModel(glb)) } });
  const tv = createBlockRegistry(new THREE.Group()).add(entry);
  const screen = tv.children.find(mesh => mesh.material === MAT.blueTv);
  assert.ok(screen, model);
  const part = parts.find(p => p.mat === 'blueTv');
  const expected = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...part.at), new THREE.Vector3(...part.size));
  sameBounds(new THREE.Box3().setFromObject(screen), expected);
}

test('the office TV retains the mapped screen under the live picture', async () => {
  await checkScreen('tv', [
    { mat: 'darkMetal', size: [1.3, 0.78, 0.07], at: [0, 0.39, 0] },
    { mat: 'blueTv', size: [1.2, 0.68, 0.02], at: [0, 0.39, 0.04] }
  ]);
});

test('the TV screen follows a moved or resized mapped screen part', async () => {
  await checkScreen('tv', [
    { mat: 'darkMetal', size: [1.3, 0.78, 0.07], at: [0, 0.39, 0] },
    { mat: 'blueTv', size: [1.1, 0.6, 0.03], at: [0.06, 0.45, 0.04] }
  ]);
});

test('the bundled meeting-room TV keeps its code screen, so it goes dark after hours', async () => {
  const map = structuredClone(shipped);
  const entry = { ...map.zones.flatMap(zone => zone.blocks).find(block => block.model === 'tv-cart'), pos: [0, 0, 0], rot: 0 };
  setOrganicAssets({ parts: { mobile_tv: partsOf(await loadModel('mobile_tv')) } });
  const tv = createBlockRegistry(new THREE.Group()).add(entry);
  const screen = tv.children.find(mesh => mesh.material === MAT.codeScreen);
  assert.ok(screen);
  assert.ok(!tv.children.some(mesh => mesh.material === MAT.blueTv));
  const part = entry.parts.find(p => p.mat === 'codeScreen');
  const expected = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...part.at), new THREE.Vector3(...part.size));
  sameBounds(new THREE.Box3().setFromObject(screen), expected);
});

test('signs and coat stands follow their saved fields', () => {
  assert.equal(modelFor({ kind: 'binSign', color: 'blue' }), 'sign_blue');
  assert.equal(modelFor({ kind: 'coatStand', hasCoats: false }), 'stand');
  assert.equal(modelFor({ kind: 'coatStand', hasCoats: true, white: true }), 'white_coats');
  assert.equal(modelFor({ kind: 'coatStand' }), 'coats');
});

test('a block without a model keeps its boxes whatever its id says', () => {
  for (const id of ['sofa', 'whiteboard-1', 'floor-lamp-2']) assert.equal(modelFor({ kind: 'custom', id, parts: [] }), undefined);
  assert.equal(modelFor({ kind: 'wall', id: 'cupboards' }), undefined);
  assert.equal(modelFor({ kind: 'custom', model: 'reception-desk', parts: [] }), undefined, 'the engine has no file for it');
});

test('all shelves and sideboards show red, yellow, blue, green and orange spines through the toon renderer', async () => {
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const { organicMaterial } = await import('../../src/scene/organic.js');
  for (const model of ['bookcase', 'wood_bookcase', 'wide_bookcase', 'sideboard', 'wide_sideboard']) {
    const books = partsOf(await loadModel(model)).find(p => p.material.name === 'spines');
    assert.ok(books, model);
    const { image } = toonMaterial(organicMaterial(books.material.name, books.material)).map;
    const { uv } = books.geometry.attributes;
    const colours = new Set();
    for (let i = 0; i < uv.count; i++) {
      const start = 4 * Math.floor(uv.getX(i) * image.width);
      colours.add(Buffer.from(image.data.slice(start, start + 3)).toString('hex'));
    }
    for (const hex of ['dc2626', 'eab308', '2563eb', '15803d', 'ea580c']) assert.ok(colours.has(hex), model);
  }
});

test('both pole finishes carry a black coat and a camel coat, and the kitchen keeps its warm finish', async () => {
  for (const model of ['coats', 'white_coats']) {
    const parts = partsOf(await loadModel(model));
    assert.equal(parts.find(p => p.material.name === 'camel')?.material.color.getHexString(), 'b45309');
    assert.ok(parts.some(p => p.material.name === 'chair_black'));
  }
  const kitchen = partsOf(await loadModel('kitchenette'));
  const upper = kitchen.find(p => p.material.name === 'beech');
  assert.ok(upper && new THREE.Box3().setFromBufferAttribute(upper.geometry.attributes.position).max.y > 1.95);
});

test('body sizes preserve full-size fittings in the fitted preview blocks', async () => {
  for (const [model, size] of Object.entries({
    printer: [0.6, 1.015, 0.5], copier: [0.76, 1.22, 0.66], fridge: [0.54, 0.84, 0.52],
    microwave: [0.58, 0.36, 0.415], server_rack: [0.6, 1.8, 0.83], kitchenette: [2.24, 1.98, 0.65],
    drawers: [0.42, 0.63, 0.5], wide_drawers: [0.5, 0.645, 0.5], bookcase: [0.9, 1.9, 0.35],
    wood_bookcase: [0.9, 1.9, 0.35], wide_bookcase: [1.95, 2.47, 0.38],
    sideboard: [1, 1.06, 0.36], wide_sideboard: [1.2, 1.08, 0.4]
  })) {
    const actual = new THREE.Box3().setFromObject(await loadModel(model)).getSize(new THREE.Vector3());
    assert.ok(actual.distanceTo(new THREE.Vector3(...size)) < 0.001, model + ' ' + actual.toArray());
  }
});

test('book spines follow the active palette when it changes', () => {
  const spine = () => Buffer.from(MAT.bookSpines.map.image.data.slice(0, 3)).toString('hex');
  const was = MAT.redSafety.color.clone();
  MAT.redSafety.color.set('#e8322a');
  recolourOrganic();
  assert.equal(spine(), 'e8322a');
  MAT.redSafety.color.copy(was);
});

test('both microwave dials stand proud of the control panel', async () => {
  const scene = await loadModel('microwave');
  scene.updateMatrixWorld(true);
  for (const y of [0.125, 0.235]) {
    const [hit] = new THREE.Raycaster(new THREE.Vector3(0.205, y, 1), new THREE.Vector3(0, 0, -1)).intersectObject(scene, true);
    assert.equal(hit.object.material.name, 'metal_dark', 'dial at ' + y);
  }
});

test('both paintings have a flat, coloured landscape within one opaque draw and 500 triangles', async () => {
  for (const model of ['picture', 'square_picture']) {
    const scene = await loadModel(model);
    scene.updateMatrixWorld(true);
    const parts = partsOf(scene);
    const triangles = parts.reduce((sum, { geometry }) => sum + geometry.index.count / 3, 0);
    assert.ok(triangles <= 500, model);
    setOrganicAssets({ parts: { [model]: parts } });
    const [surface, ...extra] = modelParts(model);
    assert.ok(surface.material.vertexColors, model);
    assert.equal(extra.length, 0, model);
    setOrganicAssets(null);

    const bounds = new THREE.Box3().setFromObject(scene);
    const height = bounds.max.y - bounds.min.y;
    const bands = [0.85, 0.47, 0.24].map(y => {
      const start = new THREE.Vector3(0, bounds.min.y + height * y, bounds.max.z + 1);
      return new THREE.Raycaster(start, new THREE.Vector3(0, 0, -1)).intersectObject(scene, true)[0];
    });
    assert.ok(bands.every(Boolean), model);
    assert.equal(new Set(bands.map(hit => hit.object.material.name)).size, 3, model + ' has sky and two hill bands');
    assert.ok(bands.every(hit => Math.abs(hit.point.z - bands[0].point.z) < 0.001), model + ' canvas is flat');
  }
});

test('models that arrive after the deadline are still installed, and the caller is told', async t => {
  const { loadOrganicAssets, organicAssets } = await import('../../src/scene/organic.js');
  setOrganicAssets(null);
  t.after(() => setOrganicAssets(null));
  let release;
  const held = new Promise(resolve => { release = resolve; });
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    await held;
    signal.throwIfAborted();
    return new Response(readFileSync(modelFile(/([^/]+)\.glb/.exec(url)[1])));
  });
  let told;
  const late = new Promise(resolve => { told = resolve; });
  await assert.rejects(loadOrganicAssets('/models/', { timeoutMs: 50, onLate: told }), /not loaded/);
  assert.equal(organicAssets(), null, 'the map draws its boxes meanwhile');
  release();
  await late;
  assert.ok(organicAssets().parts.desk);
});

test('blocks built as boxes become their models when the registry installs them', async t => {
  t.after(() => setOrganicAssets(null));
  setOrganicAssets(null);
  const entry = { id: 'sedia-prova', kind: 'chair', pos: [1, 0, 2], rot: 90 };
  const registry = createBlockRegistry(new THREE.Group());
  const boxes = registry.add(entry);
  setOrganicAssets({ parts: { chair: partsOf(await loadModel('chair')) } });
  registry.installModels({ zones: [{ name: 'prova', blocks: [entry] }] });
  const block = registry.byId.get(entry.id);
  assert.notEqual(block, boxes);
  assert.equal(registry.blocks.length, 1);
  assert.ok(block.children.some(mesh => mesh.material === organicSurface));
});

test('each spine colour takes the time-of-day tint of its own palette material, on a strip that is itself untinted', () => {
  const texel = i => [...MAT.bookSpines.map.image.data.slice(i * 4, i * 4 + 3)];
  const plain = texel(3);
  tintOrganic(material => (material === MAT.plantDark ? [0.5, 1, 1] : [1, 1, 1]));
  assert.ok(texel(3)[0] < plain[0]);
  assert.deepEqual(texel(0), [...Buffer.from(MAT.redSafety.color.getHexString(), 'hex')]);
  tintOrganic(null);
  assert.deepEqual(texel(3), plain);
  assert.equal(MAT.bookSpines.name, 'bookSpines');
});

test('a TV with a code screen and a blue part fits its display to the blue part, the one the live picture follows', async () => {
  const blue = { mat: 'blueTv', size: [1.1, 0.6, 0.03], at: [0.06, 0.45, 0.04] };
  await checkScreen('tv', [
    { mat: 'darkMetal', size: [1.3, 0.78, 0.07], at: [0, 0.39, 0] },
    { mat: 'codeScreen', size: [0.3, 0.2, 0.03], at: [0.3, 0.2, 0.04] },
    blue
  ]);
});

test('bins and the water dispenser keep their block parts even with the models loaded', async () => {
  const map = structuredClone(shipped);
  const dispenser = { id: 'water-dispenser', kind: 'custom', label: 'Water dispenser', pos: [0, 0, 0], rot: 0, parts: [{ mat: 'whiteFurn', size: [0.36, 1.12, 0.36], at: [0, 0.56, 0] }, { mat: 'bottleBlue', size: [0.2, 0.12, 0.02], at: [0, 0.66, 0.185] }] };
  const bins = map.zones.flatMap(zone => zone.blocks).filter(b => b.kind === 'bin'), entries = [...bins, dispenser];
  assert.ok(new Set(bins.map(b => b.color)).size >= 3, 'bins of every colour');
  // Stand-in models under the removed names: if a rule still matched, the block would draw them.
  const standIn = partsOf(await loadModel('coffee'));
  const names = ['water', 'bin_yellow', 'bin_blue', 'bin_grey', 'bin_brown'];
  for (const entry of entries) {
    assert.equal(modelFor(entry), undefined, entry.id);
    setOrganicAssets(null);
    const boxes = createBlockRegistry(new THREE.Group()).add(entry);
    setOrganicAssets({ parts: Object.fromEntries(names.map(name => [name, standIn])) });
    const block = createBlockRegistry(new THREE.Group()).add(entry);
    assert.ok(block.children.length > 0, entry.id);
    assert.equal(block.children.length, boxes.children.length, entry.id);
    block.children.forEach((child, i) => assert.equal(child.geometry.attributes.position.count, boxes.children[i].geometry.attributes.position.count, entry.id));
    sameBounds(new THREE.Box3().setFromObject(block), new THREE.Box3().setFromObject(boxes));
  }
  setOrganicAssets(null);
});

test('the block snack machine shows four rows of wrappers behind its glass and two diagonal reflections', async () => {
  const map = structuredClone(shipped);
  const entry = map.zones.flatMap(zone => zone.blocks).find(b => b.model === 'snack-machine');
  assert.ok(entry);
  setOrganicAssets({ parts: { snacks: partsOf(await loadModel('coffee')) } });
  try {
    const scene = new THREE.Scene();
    const world = new THREE.Group();
    scene.add(world);
    const registry = createBlockRegistry(world, material => material, new THREE.Vector3(-1, 1, 1));
    const block = registry.add({ ...entry, pos: [0, 0, 0], rot: 0 });
    const glass = block.children.find(mesh => mesh.material === MAT.glassExt);
    const packets = block.children.filter(mesh => mesh.name === 'snack packet');
    const streaks = block.children.filter(mesh => mesh.name === 'glass streak');
    const cabinet = block.children.find(mesh => mesh.material === MAT.chairBlack);
    assert.ok(cabinet);
    assert.ok(glass?.material.transparent);
    assert.equal(block.children.length, packets.length + streaks.length + 2);
    assert.equal(packets.length, 12);
    for (const y of new Set(packets.map(mesh => mesh.position.y))) {
      assert.equal(packets.filter(mesh => mesh.position.y === y).length, 3);
    }
    assert.equal(streaks.length, 2);

    const colour = mesh => {
      const { image } = mesh.material.map;
      const texel = Math.floor(mesh.geometry.attributes.uv.getX(0) * image.width);
      return Buffer.from(image.data.slice(texel * 4, texel * 4 + 3)).toString('hex');
    };
    const glassBounds = new THREE.Box3().setFromObject(glass);
    for (const packet of packets) {
      const { x, y } = packet.position;
      const ray = new THREE.Raycaster(new THREE.Vector3(x, y, 1), new THREE.Vector3(0, 0, -1));
      const firstSolid = ray.intersectObjects([packet, cabinet])[0];
      assert.equal(firstSolid?.object, packet);
      assert.ok(new THREE.Box3().setFromObject(packet).max.z < glassBounds.min.z);
    }
    assert.deepEqual(new Set(packets.map(colour)), new Set(['cf5a4e', 'd1ab55', '3f9e98', '4fb050', '5b86c8', 'd38e62']));
    for (const streak of streaks) {
      assert.ok(Math.abs(streak.rotation.z) > 0);
      assert.ok(streak.position.z > glassBounds.min.z);
      assert.equal(colour(streak), 'e6eef2');
      assert.equal(streak.material, packets[0].material);
    }
    const savedBounds = new THREE.Box3();
    for (const { at, size } of entry.parts) {
      savedBounds.union(new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...at), new THREE.Vector3(...size)));
    }
    sameBounds(new THREE.Box3().setFromObject(block), savedBounds);

    registry.batches.flush();
    const detailDraws = [];
    scene.traverseVisible(mesh => {
      if (mesh.material === packets[0].material) detailDraws.push(mesh);
    });
    assert.equal(detailDraws.length, 1);
    const detailVertices = [...packets, ...streaks].reduce((count, mesh) => count + mesh.geometry.attributes.position.count, 0);
    assert.equal(detailDraws[0].geometry.attributes.position.count, detailVertices);
  } finally {
    setOrganicAssets(null);
  }
});
