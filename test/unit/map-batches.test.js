import { map as bundledMap, office } from '../support/office.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { toonMaterial } from '../../src/scene/toon.js';

// The map draws its textures on import. Geometry and draw counts only need canvas dimensions.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { applyVividPalette, vividGroundColor } = await import('../../src/scene/vivid-palette.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');
const { createFootprints } = await import('../../src/viewer/trail.js');
const { VIEW_FROM } = await import('../../src/viewer/camera-rig.js');
const look = { mapMaterial: toonMaterial, groundColor: vividGroundColor };
applyVividPalette();
useMetricTiling();

function visibleMeshes(scene) {
  const meshes = [];
  scene.traverseVisible(o => { if (o.isMesh) meshes.push(o); });
  return meshes;
}

test('repeated chairs share instance draws, retain their pick id and follow a drag or deletion', () => {
  const scene = new THREE.Scene();
  const entry = { id: 'a', kind: 'chair', pos: [0, 0, 0] };
  const registry = buildMap(scene, { ground: [], zones: [{ name: 'chairs', blocks: [
    entry, { ...entry, id: 'b', pos: [2, 0, 0] }
  ] }] }, look);
  const a = registry.byId.get('a');
  const meshes = visibleMeshes(scene);
  assert.ok(meshes.every(m => m.isInstancedMesh));
  assert.equal(meshes.reduce((n, m) => n + m.count, 0), 2 * a.children.length);
  const ray = new THREE.Raycaster(new THREE.Vector3(2, 2, 0), new THREE.Vector3(0, -1, 0));
  const hit = ray.intersectObjects(registry.worldGroup.children, true)[0];
  assert.equal(registry.findOwningBlock(hit.object).userData.id, 'b');
  registry.batches.setMoving([a]);
  a.position.x = 4;
  scene.updateMatrixWorld();
  assert.ok(visibleMeshes(scene).includes(a.children[0]));
  registry.batches.setMoving([]);
  registry.remove('b');
  registry.batches.flush();
  const updated = visibleMeshes(scene);
  assert.ok(updated.every(m => m.isInstancedMesh));
  const bounds = new THREE.Box3();
  for (const mesh of updated) bounds.expandByObject(mesh);
  assert.ok(bounds.min.x > 3 && bounds.max.x < 5);
});

test('repeated models cost draws by model, not by zone, and a drag in one zone keeps the others drawn', () => {
  const chairs = zones => {
    const scene = new THREE.Scene();
    const registry = buildMap(scene, { ground: [], zones: Array.from({ length: zones }, (_, z) => ({
      name: 'z' + z, blocks: [0, 1].map(i => ({ id: z + '-' + i, kind: 'chair', pos: [z * 5 + i * 2, 0, 0] }))
    })) }, look);
    return { scene, registry };
  };
  const one = visibleMeshes(chairs(1).scene).length;
  const { scene, registry } = chairs(7);
  assert.equal(visibleMeshes(scene).length, one);
  const moved = registry.byId.get('0-0');
  registry.batches.setMoving([moved]);
  registry.batches.flush();
  const drawn = visibleMeshes(scene);
  const instances = drawn.filter(m => m.isInstancedMesh).reduce((n, m) => n + m.count, 0);
  assert.equal(instances, 12 * moved.children.length, 'the other six zones stay batched');
  assert.ok(drawn.includes(moved.children[0]));
  registry.batches.setMoving([]);
  registry.batches.flush();
  assert.equal(visibleMeshes(scene).length, one);
});

test('static surfaces merge within a zone and retain their metric UVs after a wall edit', () => {
  const scene = new THREE.Scene();
  const wall = { id: 'a', kind: 'wall', mat: 'navyWall', pos: [0, 0, 0], len: 3 };
  const registry = buildMap(scene, { ground: [], zones: ['a', 'b'].map((id, i) => ({
    name: id, blocks: [{ ...wall, id, pos: [i * 5, 0, 0] }, { ...wall, id: id + '2', pos: [i * 5, 0, 1] }]
  })) }, look);
  const original = visibleMeshes(scene);
  assert.equal(original.length, 2);
  assert.equal(original[0].geometry.attributes.uv.count, 48);
  const part = registry.byId.get('a').children[0];
  assert.equal(original[0].geometry.attributes.uv.getX(9), part.geometry.attributes.uv.getX(9));
  part.scale.y = 4;
  registry.batches.invalidate(registry.byId.get('a'));
  registry.batches.flush();
  const current = visibleMeshes(scene);
  assert.ok(current.includes(original[1]));
  assert.ok(current.some(m => new THREE.Box3().setFromObject(m).max.y > 3));
});

test('glass panels of a zone share one draw per material, ordered far to near along the fixed view', () => {
  const scene = new THREE.Scene();
  const glass = { kind: 'wall', mat: 'glassExt', len: 3, thick: 0.12, isExteriorGlass: true };
  const viewFrom = new THREE.Vector3(0, 1, 1).normalize();
  // Listed near to far: the merged mesh must still hold them far to near.
  const blocks = [4, 0, -4].map((z, i) => ({ ...glass, id: 'g' + i, pos: [0, 0, z] }));
  buildMap(scene, { ground: [], zones: [{ name: 'a', blocks }] }, { ...look, viewFrom });
  const panes = visibleMeshes(scene).filter(m => m.material.transparent);
  assert.equal(panes.length, 1);
  const z = panes[0].geometry.attributes.position;
  const firstZ = z.getZ(0), lastZ = z.getZ(z.count - 1);
  assert.ok(firstZ < -3 && lastZ > 3, firstZ + ' ' + lastZ);
});

test('static wall panes share a sorted draw across zones and leave it when their zone is dragged', () => {
  const scene = new THREE.Scene();
  const glass = { kind: 'wall', mat: 'frosted', frostedBand: true, len: 3, thick: 0.1 };
  const near = { ...glass, id: 'near', pos: [0, 0, 4] };
  const far = { ...glass, id: 'far', pos: [0, 0, -4] };
  const registry = buildMap(scene, { ground: [], zones: [
    { name: 'near', blocks: [near] }, { name: 'far', blocks: [far] }
  ] }, { ...look, viewFrom: new THREE.Vector3(0, 1, 1).normalize() });
  const panes = () => visibleMeshes(scene).filter(mesh => mesh.material.transparent);
  assert.equal(panes().length, 1);
  assert.ok(panes()[0].geometry.attributes.position.getZ(0) < -3);

  const block = registry.byId.get(near.id);
  registry.batches.setMoving([block]);
  registry.batches.flush();
  assert.equal(panes().length, 2);
  assert.ok(panes().includes(block.children[0]));
  const stationary = panes().find(mesh => !block.children.includes(mesh));
  assert.ok(new THREE.Box3().setFromObject(stationary).max.z < -3);

  registry.batches.setMoving([]);
  registry.batches.flush();
  assert.equal(panes().length, 1);
});

test('the bundled floor and trail stay under the draw budget even before frustum culling', t => {
  const scene = new THREE.Scene();
  // Built as the viewer builds the default look: the fixed view lets each zone merge its glass.
  buildMap(scene, structuredClone(bundledMap), { ...look, viewFrom: VIEW_FROM });
  createFootprints(scene, office.tour.trail, office.tour.stops, new THREE.EventDispatcher());
  let calls = 1; // The final quad.
  for (const mesh of visibleMeshes(scene)) {
    const groups = Array.isArray(mesh.material) ? mesh.geometry.groups.length : 1;
    calls += groups * (1 + Number(mesh.castShadow) + Number(![].concat(mesh.material).some(m => m.transparent)));
  }
  t.diagnostic('Whole-scene submission upper bound: ' + calls);
  assert.ok(calls < 300, String(calls));
});

test('the tour splits instanced footprints at the stop and restores the whole walk on overview', () => {
  const scene = new THREE.Scene(), events = new THREE.EventDispatcher();
  const stops = office.tour.stops;
  const trail = createFootprints(scene, office.tour.trail, stops, events);
  const counts = () => visibleMeshes(scene).filter(m => m.isInstancedMesh).map(m => m.count);
  const total = counts().reduce((a, b) => a + b, 0);
  assert.ok(total > 2);
  events.dispatchEvent({ type: 'tourchange', index: 3 });
  assert.equal(counts().length, 2);
  assert.equal(counts().reduce((a, b) => a + b), total);
  assert.ok(counts().every(n => n > 0));
  events.dispatchEvent({ type: 'tourchange', index: -1 });
  assert.deepEqual(counts(), [total]);
  trail.visible = false;
  assert.equal(counts().length, 0);
});

test('opaque textured surfaces share a draw across zones and follow cutaways and dragging', () => {
  const scene = new THREE.Scene();
  const wall = { kind: 'wall', mat: 'navyWall', pos: [0, 0, 0], len: 3 };
  const registry = buildMap(scene, { ground: [], zones: [
    { name: 'a', blocks: [{ ...wall, id: 'a' }, { ...wall, id: 'c', pos: [2, 0, 0], len: 2 }] },
    { name: 'b', blocks: [{ ...wall, id: 'b', pos: [5, 0, 0] }] },
    { name: 'empty', blocks: [{ kind: 'custom', id: 'empty', pos: [0, 0, 0], parts: [] }] }
  ] }, { ...look, viewFrom: VIEW_FROM });
  const a = registry.byId.get('a');
  const b = registry.byId.get('b');
  const [surface] = visibleMeshes(scene);
  assert.equal(visibleMeshes(scene).length, 1);
  assert.equal(surface.geometry.attributes.uv.count, 72);
  assert.ok(surface.castShadow && surface.receiveShadow);
  registry.batches.invalidate(registry.byId.get('empty'));
  registry.batches.flush();
  assert.equal(visibleMeshes(scene)[0], surface);
  const ray = new THREE.Raycaster(new THREE.Vector3(5, 10, 0), new THREE.Vector3(0, -1, 0));
  const [hit] = ray.intersectObjects(registry.worldGroup.children, true);
  assert.equal(registry.findOwningBlock(hit.object), b);

  for (const { block, mesh } of registry.cutawayWalls) {
    mesh.scale.y /= 2;
    registry.batches.invalidate(block);
  }
  registry.batches.flush();
  assert.equal(visibleMeshes(scene).length, 1);
  const bounds = mesh => new THREE.Box3().setFromObject(mesh);
  const cut = visibleMeshes(scene)[0];
  assert.ok(bounds(cut).getSize(new THREE.Vector3()).y < bounds(surface).getSize(new THREE.Vector3()).y);

  registry.batches.setMoving([a]);
  registry.batches.flush();
  assert.ok(visibleMeshes(scene).includes(a.children[0]));
  assert.equal(visibleMeshes(scene).length, 3);
  assert.ok(visibleMeshes(scene).some(mesh => mesh !== b.children[0] && bounds(mesh).min.x > 3));
  registry.batches.setMoving([]);
  registry.batches.flush();
  assert.equal(visibleMeshes(scene).length, 1);
});

test('repeated textured boxes of the same dimensions share one instanced draw', () => {
  const scene = new THREE.Scene();
  const wall = { kind: 'wall', mat: 'navyWall', pos: [0, 0, 0], len: 3 };
  const registry = buildMap(scene, { ground: [], zones: ['a', 'b'].map((id, i) => ({
    name: id, blocks: [{ ...wall, id, pos: [i * 5, 0, 0] }]
  })) }, { ...look, viewFrom: VIEW_FROM });
  const meshes = visibleMeshes(scene);
  assert.equal(meshes.length, 1);
  const [mesh] = meshes;
  assert.ok(mesh.isInstancedMesh);
  assert.equal(mesh.count, 2);
  assert.equal(mesh.geometry.attributes.uv.count, 24);
  const instance = new THREE.Matrix4();
  mesh.getMatrixAt(1, instance);
  assert.deepEqual(instance.elements, registry.byId.get('b').children[0].matrixWorld.elements.map(Math.fround));
});
