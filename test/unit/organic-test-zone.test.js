import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import '../support/lawn-props.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap, hasRoomForTestZone } = await import('../../src/scene/map.js');
const { TEST_ZONE } = await import('../../src/scene/organic.js');

const [x, , z] = TEST_ZONE[0].at;
const lawn = { color: '#243b2f', size: [96, 0.2, 96], at: [-2, -0.22, -4] };
const pavers = { color: '#334155', size: [96, 0.2, 96], at: [-2, -0.22, -4] };
const blockAt = (px, pz) => {
  const block = new THREE.Group();
  block.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
  block.position.set(px, 0.5, pz);
  block.updateMatrixWorld(true);
  return block;
};

test('a path that crosses only part of the test zone, above the lawn, keeps the props off', () => {
  const crossing = { color: '#334155', size: [2, 0.2, 96], at: [x, -0.2, -4] };
  const below = { color: '#334155', size: [2, 0.1, 96], at: [x, -0.4, -4] };
  assert.ok(!hasRoomForTestZone([lawn, crossing], []));
  assert.ok(hasRoomForTestZone([lawn, below], []));
});

test('the test zone follows the room an edit leaves: a block added into it hides the props, removing the block brings them back', async () => {
  const { setOrganicAssets, partsOf } = await import('../../src/scene/organic.js');
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const parts = {};
  for (const { model } of TEST_ZONE) {
    const file = readFileSync(new URL(`../../public/models/organico/${model}.glb`, import.meta.url));
    parts[model] = partsOf((await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '')).scene);
  }
  setOrganicAssets({ parts });
  const scene = new THREE.Scene();
  const registry = buildMap(scene, { ground: [lawn], zones: [{ name: 'z', blocks: [] }] }, { mapMaterial: m => m });
  setOrganicAssets(null);
  const zone = scene.getObjectByName('organic-test-zone');
  assert.ok(zone.visible);
  registry.add({ id: 'crate', kind: 'custom', label: 'Crate', pos: [x, 0, z], rot: 0, parts: [{ mat: 'greyMetal', size: [1, 1, 1], at: [0, 0.5, 0] }] }, 'z');
  assert.ok(!zone.visible);
  registry.remove('crate');
  assert.ok(zone.visible);
});

test('a map without a lawn under the test zone, or with a block in it, does not get the props', () => {
  assert.ok(hasRoomForTestZone([lawn], []));
  assert.ok(!hasRoomForTestZone([], []));
  assert.ok(!hasRoomForTestZone([pavers], []));
  assert.ok(!hasRoomForTestZone([lawn], [blockAt(x, z)]));
  assert.ok(hasRoomForTestZone([lawn], [blockAt(x + 40, z)]));
});
