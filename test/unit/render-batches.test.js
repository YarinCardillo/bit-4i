import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
// materials.js draws its textures on import; draw counts need no pixels.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { createRenderBatches } = await import('../../src/scene/render-batches.js');

function setup(blocks) {
  const root = new THREE.Group(), world = new THREE.Group();
  root.add(world);
  const batches = createRenderBatches(world, new THREE.Vector3(1, 1, 1));
  for (const [zone, parts] of blocks) {
    const block = new THREE.Group();
    block.userData.kind = 'custom';
    for (const geometry of parts) {
      const mesh = new THREE.Mesh(geometry, new THREE.MeshLambertMaterial({ color: 0x336699 }));
      mesh.userData.isInstanced = true;
      block.add(mesh);
    }
    batches.add(block, zone);
  }
  batches.flush();
  const draws = [];
  root.traverseVisible(o => { if (o.isMesh) draws.push(o); });
  return draws;
}

test('Batches_FewCopiesOfManyModels_DrawOncePerZone', () => {
  const geometries = Array.from({ length: 6 }, () => new THREE.BoxGeometry());
  const draws = setup([['a', geometries.slice(0, 3)], ['b', geometries.slice(3)]]);
  assert.equal(draws.length, 2);
  assert.ok(draws.every(d => !d.isInstancedMesh));
});

test('Batches_ManyCopiesOfOneModel_StayInstancedAcrossZones', () => {
  const geometry = new THREE.BoxGeometry();
  const draws = setup(Array.from({ length: 70 }, (_, i) => ['z' + (i % 3), [geometry]]));
  assert.equal(draws.length, 1);
  assert.equal(draws[0].isInstancedMesh && draws[0].count, 70);
});

test('Batches_PartsWithAndWithoutUvsOrIndex_MergeIntoOneDraw', () => {
  const plain = new THREE.BoxGeometry().deleteAttribute('uv');
  const loose = new THREE.BoxGeometry().toNonIndexed();
  const draws = setup([['a', [plain, loose, new THREE.BoxGeometry()]]]);
  assert.equal(draws.length, 1);
  assert.ok(draws[0].geometry.attributes.color);
});

test('Batches_EditInOneZone_KeepsMergedMeshesOfOtherZones', () => {
  const root = new THREE.Group(), world = new THREE.Group();
  root.add(world);
  const batches = createRenderBatches(world, new THREE.Vector3(1, 1, 1));
  const blocks = ['a', 'b'].map(zone => {
    const block = new THREE.Group();
    block.userData.kind = 'custom';
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshLambertMaterial({ color: 0x336699 }));
    mesh.userData.isInstanced = true;
    block.add(mesh);
    batches.add(block, zone);
    return block;
  });
  const drawn = () => { const out = []; root.traverseVisible(o => { if (o.isMesh) out.push(o); }); return out; };
  batches.flush();
  const before = drawn();
  batches.invalidate(blocks[0]);
  batches.flush();
  const after = drawn();
  assert.equal(after.length, before.length);
  assert.equal(after.filter(mesh => before.includes(mesh)).length, 1);
});

test('Batches_GlassPartsAtOneOrigin_SortByTheirGeometryCentres', () => {
  const root = new THREE.Group(), world = new THREE.Group();
  root.add(world);
  const batches = createRenderBatches(world, new THREE.Vector3(1, 1, 1));
  const block = new THREE.Group();
  block.userData.kind = 'custom';
  const glass = new THREE.MeshLambertMaterial({ transparent: true });
  // Both panes sit at the block origin; only their geometry tells which is nearer the camera.
  for (const offset of [2, -2]) block.add(new THREE.Mesh(new THREE.BoxGeometry().translate(offset, offset, offset), glass));
  batches.add(block, 'a');
  batches.flush();
  const merged = [];
  root.traverseVisible(o => { if (o.isMesh) merged.push(o); });
  assert.equal(merged.length, 1);
  assert.ok(merged[0].geometry.attributes.position.getX(0) < 0, 'the farther pane is drawn first');
});
