import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../support/lawn-props.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildVerde } = await import('../../src/scene/verde.js');
const { buildMap } = await import('../../src/scene/map.js');
const { recolourOrganic } = await import('../../src/scene/organic.js');
const { setSaturation } = await import('../../src/scene/saturation.js');

const same = (hex) => hex;
const bigLawn = { color: '#243b2f', at: [0, 0, 0], size: [40, 1, 40] };
const crate = (x, z, size = 4) => {
  const block = new THREE.Group();
  block.add(new THREE.Mesh(new THREE.BoxGeometry(size, 1, size)));
  block.position.set(x, 0.5, z);
  block.updateMatrixWorld(true);
  return block;
};
const tuftsIn = (group, x, z, half) => {
  const mesh = group.getObjectByName('verde-tufts'), m = new THREE.Matrix4(), p = new THREE.Vector3();
  let n = 0;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, m);
    p.setFromMatrixPosition(m);
    if (Math.abs(p.x - x) < half && Math.abs(p.z - z) < half) n++;
  }
  return n;
};

test('buildVerde on a lawn too small for a dense tuft still builds', () => {
  const tiny = { color: '#243b2f', at: [0, 0, 0], size: [0.28, 1, 0.28] };
  const group = buildVerde([tiny], [], same, same);
  assert.equal(group.getObjectByName('verde-tufts').count, 0);
});

test('a tree prop of the test zone thickens the lawn round it like a tree block', () => {
  const tree = crate(0, 0, 0.5);
  const plain = buildVerde([bigLawn], [tree], same, same);
  tree.userData.isTree = true;
  const marked = buildVerde([bigLawn], [tree], same, same);
  assert.ok(tuftsIn(marked, 0, 0, 3) > tuftsIn(plain, 0, 0, 3));
});

test('the bushes draw in one pass, with their two greens as vertex colours', () => {
  const bush = buildVerde([bigLawn], [], same, same).getObjectByName('verde-bushes');
  assert.ok(!Array.isArray(bush.material) && bush.material.vertexColors);
  assert.equal(bush.geometry.groups.length, 0);
  assert.ok(bush.geometry.attributes.color);
});

test('the saturation slider recolours the bushes', () => {
  const bush = buildVerde([bigLawn], [], same, same).getObjectByName('verde-bushes');
  const before = Array.from(bush.geometry.attributes.color.array);
  setSaturation(60);
  recolourOrganic();
  const after = Array.from(bush.geometry.attributes.color.array);
  setSaturation(0);
  recolourOrganic();
  assert.notDeepEqual(after, before);
});

test('grass includes dense vegetation, and a block added later clears it beneath the block', async () => {
  const scene = new THREE.Scene();
  const registry = buildMap(scene, { ground: [bigLawn], zones: [{ name: 'z', blocks: [] }] },
    { mapMaterial: same, viewFrom: new THREE.Vector3(1, 1, 1), hasGrass: true });
  const planting = scene.getObjectByName('verde');
  assert.ok(planting, 'the grass-enabled map includes dense vegetation');
  const before = tuftsIn(planting, 8, 8, 1.3);
  assert.ok(before > 0);
  registry.add({ id: 'crate', kind: 'custom', label: 'Crate', pos: [8, 0, 8], rot: 0, parts: [{ mat: 'greyMetal', size: [3, 1, 3], at: [0, 0.5, 0] }] }, 'z');
  await Promise.resolve();
  assert.equal(tuftsIn(scene.getObjectByName('verde'), 8, 8, 1.3), 0);
  assert.equal(scene.getObjectByName('verde').parent.children.filter((c) => c.name === 'verde').length, 1);
});

test('hiding the park ground hides its dense vegetation through an editor replant', async () => {
  const scene = new THREE.Scene();
  const registry = buildMap(scene, { ground: [bigLawn], zones: [{ name: 'z', blocks: [] }] },
    { mapMaterial: same, viewFrom: new THREE.Vector3(1, 1, 1), hasGrass: true });
  const ground = scene.getObjectByName('ground');
  const visiblePlanting = () => {
    let planting;
    scene.traverseVisible(object => { if (object.name === 'verde') planting = object; });
    return planting;
  };
  const planting = visiblePlanting();
  assert.ok(planting);
  ground.visible = false;
  assert.equal(visiblePlanting(), undefined);
  registry.add(crateEntry('crate', 8, 8), 'z');
  await Promise.resolve();
  assert.notEqual(scene.getObjectByName('verde'), planting);
  assert.equal(visiblePlanting(), undefined);
  ground.visible = true;
  assert.equal(visiblePlanting(), scene.getObjectByName('verde'));
});

test('the built test zone thickens the lawn round its tree', async () => {
  const { readFileSync } = await import('node:fs');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const { setOrganicAssets, partsOf, buildTestZone, TEST_ZONE } = await import('../../src/scene/organic.js');
  const parts = {};
  for (const { model } of TEST_ZONE) {
    const file = readFileSync(new URL(`../../public/models/organico/${model}.glb`, import.meta.url));
    parts[model] = partsOf((await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '')).scene);
  }
  setOrganicAssets({ parts });
  const zone = buildTestZone(same);
  setOrganicAssets(null);
  const [x, , z] = TEST_ZONE.find((p) => p.model === 'tree_1').at;
  const withTree = tuftsIn(buildVerde([bigLawn], zone.children, same, same), x, z, 3);
  zone.children.forEach((piece) => { piece.userData.isTree = false; });
  assert.ok(withTree > tuftsIn(buildVerde([bigLawn], zone.children, same, same), x, z, 3));
});

const crateEntry = (id, x, z) => ({ id, kind: 'custom', label: id, pos: [x, 0, z], rot: 0, parts: [{ mat: 'greyMetal', size: [1, 1, 1], at: [0, 0.5, 0] }] });
const mapOn = (lawn, blocks) => {
  const scene = new THREE.Scene();
  const registry = buildMap(scene, { ground: [lawn], zones: [{ name: 'z', blocks }] },
    { mapMaterial: same, viewFrom: new THREE.Vector3(1, 1, 1), hasGrass: true });
  const planting = scene.getObjectByName('verde');
  const planted = [planting];
  const add = planting.parent.add.bind(planting.parent);
  planting.parent.add = (...objects) => { planted.push(...objects.filter((o) => o.name === 'verde')); return add(...objects); };
  return { scene, registry, planted };
};

test('an editor move (a remove and an add per block) replants the dense vegetation once', async () => {
  const { registry, planted } = mapOn(bigLawn, [crateEntry('a', 5, 5), crateEntry('b', -5, 5)]);
  assert.equal(planted.length, 1);
  for (const [id, x] of [['a', 6], ['b', -6]]) {
    registry.remove(id);
    registry.add(crateEntry(id, x, 5), 'z');
  }
  assert.equal(planted.length, 1);
  await Promise.resolve();
  assert.equal(planted.length, 2);
});

test('replanting reuses the tuft material, so the palettes keep one entry and its night tint', async () => {
  const { toonMaterial, toonEntries } = await import('../../src/scene/toon.js');
  const first = buildVerde([bigLawn], [], same, toonMaterial);
  const entries = toonEntries().length;
  const second = buildVerde([bigLawn], [], same, toonMaterial);
  assert.equal(toonEntries().length, entries);
  assert.equal(second.getObjectByName('verde-tufts').material, first.getObjectByName('verde-tufts').material);
});

const solid = (size, y) => {
  const block = crate(8, 8, size);
  block.children[0].geometry = new THREE.BoxGeometry(size, y, size);
  block.position.y = y / 2;
  block.updateMatrixWorld(true);
  return block;
};

test('a wide solid block clears the vegetation under it, a courtyard of walls stays plantable inside', () => {
  const platform = buildVerde([bigLawn], [solid(4, 0.6)], same, same);
  assert.equal(tuftsIn(platform, 8, 8, 1.9), 0);
  const ring = new THREE.Group();
  for (const [x, z, w, d] of [[0, 6, 12, 0.3], [0, -6, 12, 0.3], [6, 0, 0.3, 12], [-6, 0, 0.3, 12]]) {
    const wall = new THREE.Mesh(new THREE.BoxGeometry(w, 2, d));
    wall.position.set(x, 1, z);
    ring.add(wall);
  }
  ring.position.set(8, 0, 8);
  ring.updateMatrixWorld(true);
  assert.ok(tuftsIn(buildVerde([bigLawn], [ring], same, same), 8, 8, 4) > 0);
});

test('a bush stays under the 500 triangles of the plant budget', () => {
  const geometry = buildVerde([bigLawn], [], same, same).getObjectByName('verde-bushes').geometry;
  assert.ok(geometry.index.count / 3 < 500, `${geometry.index.count / 3} triangles`);
});

const hugeLawn = { color: '#243b2f', at: [0, 0, 0], size: [140, 1, 140] };
const tuftPoints = (scene) => {
  const mesh = scene.getObjectByName('verde').getObjectByName('verde-tufts'), m = new THREE.Matrix4();
  return Array.from({ length: mesh.count }, (_, i) => { mesh.getMatrixAt(i, m); return new THREE.Vector3().setFromMatrixPosition(m); });
};

test('an edit that leaves every footprint and tree where it was does not replant', async () => {
  const { registry, planted } = mapOn(bigLawn, [crateEntry('a', 5, 5)]);
  registry.remove('a');
  registry.add({ ...crateEntry('a', 5, 5), label: 'Renamed' }, 'z');
  await Promise.resolve();
  assert.equal(planted.length, 1);
});

test('a small block far out does not move the planting window: the tufts elsewhere stay', async () => {
  const { scene, registry } = mapOn(hugeLawn, [crateEntry('a', 5, 5)]);
  const key = (p) => `${p.x.toFixed(3)},${p.z.toFixed(3)}`;
  const before = new Set(tuftPoints(scene).map(key));
  registry.add(crateEntry('far', 40, 5), 'z');
  await Promise.resolve();
  const after = tuftPoints(scene).filter((p) => Math.hypot(p.x - 40, p.z - 5) > 2);
  assert.ok(after.length > 0 && after.every((p) => before.has(key(p))));
});

test('a long wall at 45 degrees clears only the lawn along it', () => {
  const wall = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(20, 2, 0.25));
  mesh.position.y = 1;
  mesh.rotation.y = Math.PI / 4;
  wall.add(mesh);
  wall.position.set(8, 0, 8);
  wall.updateMatrixWorld(true);
  const group = buildVerde([bigLawn], [wall], same, same);
  assert.ok(tuftsIn(group, 8 + 2.12, 8 + 2.12, 1.5) > 0);
  assert.equal(tuftsIn(group, 8, 8, 0.2), 0);
});

test('renaming the first of two blocks with different footprints does not replant, whatever order the registry keeps them in', async () => {
  const wide = { ...crateEntry('b', 15, 5), parts: [{ mat: 'greyMetal', size: [2, 1, 1], at: [0, 0.5, 0] }] };
  const { registry, planted } = mapOn(bigLawn, [crateEntry('a', 5, 5), wide]);
  registry.remove('a');
  registry.add({ ...crateEntry('a', 5, 5), label: 'Renamed' }, 'z');
  await Promise.resolve();
  assert.equal(planted.length, 1);
});

test('a short wall at 45 degrees clears only the lawn along it, not its whole bounding box', () => {
  const wall = new THREE.Group();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 2, 0.25));
  mesh.position.y = 1;
  mesh.rotation.y = Math.PI / 4;
  wall.add(mesh);
  wall.position.set(8, 0, 8);
  wall.updateMatrixWorld(true);
  const group = buildVerde([bigLawn], [wall], same, same);
  const mesh2 = group.getObjectByName('verde-tufts'), m = new THREE.Matrix4(), p = new THREE.Vector3();
  let beside = 0;
  for (let i = 0; i < mesh2.count; i++) {
    mesh2.getMatrixAt(i, m);
    p.setFromMatrixPosition(m).sub(wall.position);
    if (Math.abs(p.x) < 1.5 && Math.abs(p.z) < 1.5 && Math.abs(p.x + p.z) / Math.SQRT2 > 0.6) beside++;
  }
  assert.ok(beside > 0, 'lawn beside the wall, inside its bounding box');
  assert.equal(tuftsIn(group, 8, 8, 0.2), 0);
});
