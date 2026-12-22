import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { buildWallGrid, crossesWall } from '../../src/shared/walk-grid.js';
import { map } from '../support/office.js';

// Model space (+Z is forward): the centre of one material's meshes, relative to the whole model.
async function side(model, material) {
  const file = readFileSync(new URL(`../../public/models/organico/${model}.glb`, import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '');
  scene.updateMatrixWorld(true);
  const part = new THREE.Box3();
  scene.traverse(o => { if (o.isMesh && o.material.name === material) part.expandByObject(o); });
  return part.getCenter(new THREE.Vector3()).z - new THREE.Box3().setFromObject(scene).getCenter(new THREE.Vector3()).z;
}

test('the kitchen counter and a microwave on it face away from the wall behind them', async () => {
  // The upper cabinet and the taps stand at the back, against the wall.
  assert.ok(await side('kitchenette', 'beech') < 0);
  const blocks = map.zones.flatMap(zone => zone.blocks), counters = blocks.filter(({ model }) => model === 'kitchenette');
  assert.ok(counters.length > 0);
  const wallGrid = buildWallGrid(map);
  for (const { id, pos: [x, , z], rot } of counters) {
    for (const [model, material] of [['kitchenette', 'metal_grey'], ['microwave', 'metal_dark']]) { // door pulls; window and dials
      const forward = new THREE.Vector3(0, 0, Math.sign(await side(model, material))).applyAxisAngle(new THREE.Vector3(0, 1, 0), rot * Math.PI / 180);
      const isWallAt = metres => crossesWall(wallGrid, { x, z }, { x: x + forward.x * metres, z: z + forward.z * metres });
      assert.deepEqual([isWallAt(1), isWallAt(-1)], [false, true], `${model} at ${id}`);
    }
  }
});
