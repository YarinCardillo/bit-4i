// Builds the office map from data (map.json): the non-selectable ground and one
// block per entry, zone by zone.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { tiledBoxGeo } from './parts.js';
import { boxFaceGeometry } from './box-faces.js';
import { patternTexture } from './patterns.js';
import { boxGeo } from './materials.js';
import { createBlockRegistry } from './blocks.js';
import { buildGrass } from './grass.js';
import { buildVerde, plantingCentre, plantingInputs, plantingKey } from './verde.js';
import { TEST_ZONE, buildTestZone, organicAssets } from './organic.js';
import { createIndoorCheck } from '../shared/light-points.js';
import { indoorFloorRects } from '../shared/floor-footprints.js';

/**
 * The ground boxes of the map, one mesh per entry. A roof supplies the exposed faces of its
 * assembled slabs so ground can bake them into one mesh per material.
 */
export function buildGround(ground, groundColor, mapMaterial, exposedFaces = null) {
  const group = new THREE.Group();
  group.name = 'ground';
  const materials = new Map();
  for (const [index, g] of ground.entries()) {
    const color = groundColor(g.color);
    if (!materials.has(color)) {
      const mat = new THREE.MeshLambertMaterial({ color });
      mat.name = g.color === '#334155' || g.color === '#475569' ? 'pavers' : 'lawn';
      mat.userData.groundHex = g.color; // lets the saturation slider recolour it
      if (mapMaterial) mat.map = patternTexture(mat.name);
      materials.set(color, mapMaterial ? mapMaterial(mat) : mat);
    }
    const mat = materials.get(color);
    const geometry = mapMaterial ? tiledBoxGeo(...g.size, mat.map.userData.tileMetres) : boxGeo;
    const mesh = new THREE.Mesh(geometry, mat);
    if (exposedFaces) mesh.geometry = boxFaceGeometry(exposedFaces[index], mat.map?.userData.tileMetres);
    else {
      mesh.scale.set(.../** @type {[number, number, number]} */ (g.size));
      mesh.position.set(.../** @type {[number, number, number]} */ (g.at));
    }
    if (mapMaterial || g.receiveShadow) mesh.receiveShadow = true;
    group.add(mesh);
  }
  if (!exposedFaces) return group;
  const byMaterial = new Map();
  for (const mesh of /** @type {THREE.Mesh[]} */ (group.children)) byMaterial.set(mesh.material, [...(byMaterial.get(mesh.material) ?? []), mesh]);
  const merged = new THREE.Group();
  merged.name = 'ground';
  for (const [material, meshes] of byMaterial) {
    const mesh = new THREE.Mesh(mergeGeometries(meshes.map(mesh => mesh.geometry)), material);
    mesh.receiveShadow = true;
    merged.add(mesh);
  }
  return merged;
}

const PAVERS_COLOR = '#334155';
const TEST_ZONE_MARGIN = 1.5; // metres around the props that must hold no block

/**
 * Whether the lawn test zone fits this map: its area is lawn (not pavers) and holds no block, so a custom floor plan
 * never gains props the editor cannot select.
 * @param {{ color: string, size: number[], at: number[] }[]} ground
 * @param {THREE.Object3D[]} blocks
 */
export function hasRoomForTestZone(ground, blocks) {
  if (!TEST_ZONE.length) return false;
  const area = new THREE.Box2();
  for (const { at } of TEST_ZONE) area.expandByPoint(new THREE.Vector2(at[0], at[2]));
  area.expandByScalar(TEST_ZONE_MARGIN);
  const overlaps = g => area.max.x >= g.at[0] - g.size[0] / 2 && area.min.x <= g.at[0] + g.size[0] / 2
    && area.max.y >= g.at[2] - g.size[2] / 2 && area.min.y <= g.at[2] + g.size[2] / 2;
  const covers = g => area.min.x >= g.at[0] - g.size[0] / 2 && area.max.x <= g.at[0] + g.size[0] / 2
    && area.min.y >= g.at[2] - g.size[2] / 2 && area.max.y <= g.at[2] + g.size[2] / 2;
  const top = g => g.at[1] + g.size[1] / 2;
  const lawns = ground.filter(g => g.color !== PAVERS_COLOR && covers(g));
  if (!lawns.length) return false;
  // A path over any part of the area, at or above the lawn's surface, is walked on: no props there.
  const lawnTop = Math.max(...lawns.map(top));
  if (ground.some(g => g.color === PAVERS_COLOR && overlaps(g) && top(g) >= lawnTop)) return false;
  return !blocks.some(block => {
    const box = new THREE.Box3().setFromObject(block);
    return !box.isEmpty() && box.max.x >= area.min.x && box.min.x <= area.max.x && box.max.z >= area.min.y && box.min.z <= area.max.y;
  });
}

/**
 * Adds the map to the scene and returns its block registry.
 * @param {THREE.Scene} scene
 * @param {{ ground: any[], zones: { name: string, blocks: any[] }[] }} mapData
 * @param {{ groundColor?: (hex: string) => string, mapMaterial?: (m: THREE.Material) => THREE.Material, viewFrom?: THREE.Vector3, hasGrass?: boolean, extraBlocks?: THREE.Object3D[], isIndoors?: ReturnType<typeof createIndoorCheck> | null }} [look] the colour each ground
 *   entry is drawn in; viewFrom (toward a camera that never rotates) lets glass panels merge per zone;
 *   extraBlocks: objects outside the map data (the spawn pavilion) that keep tufts off like a block
 */
export function buildMap(scene, mapData, { groundColor = (hex) => hex, mapMaterial, viewFrom, hasGrass = false, extraBlocks = [], isIndoors = createIndoorCheck(indoorFloorRects(mapData)) } = {}) {
  const worldGroup = new THREE.Group();
  scene.add(worldGroup);
  const ground = buildGround(mapData.ground, groundColor, mapMaterial);
  scene.add(ground);
  // An edit may move a block into the test zone or out of it: the props follow the room that is left.
  let testZone = null, verde = null, isReplantQueued = false, plantedKey = '', middle = null;
  const plantingMemo = {};
  // The dense vegetation is planted from the footprints, so an edit plants it again (the lawn's own tufts stay as built).
  const footprintBlocks = () => [...registry.blocks, ...extraBlocks, ...(testZone?.visible ? testZone.children : [])];
  const replant = () => {
    const blocks = footprintBlocks();
    // An edit that leaves the footprints and trees as they were (a rename) plants the same vegetation.
    const inputs = plantingInputs(blocks);
    const key = plantingKey(inputs);
    if (verde && key === plantedKey) return;
    plantedKey = key;
    middle ??= plantingCentre(blocks); // the window stays where the building was first built
    if (verde) ground.remove(verde);
    // The bushes' geometry is shared by every planting (and tracked by the palettes); the tufts' is this planting's own.
    verde?.traverse((o) => { if (o.isInstancedMesh) { o.dispose(); if (o.name === 'verde-tufts') o.geometry.dispose(); } });
    verde = buildVerde(mapData.ground, blocks, groundColor, mapMaterial, middle, plantingMemo, inputs);
    ground.add(verde);
  };
  const registry = createBlockRegistry(worldGroup, mapMaterial, viewFrom, () => {
    if (testZone) testZone.visible = hasRoomForTestZone(mapData.ground, registry.blocks);
    // One editor operation removes and adds several blocks: plant once, from the footprints it leaves.
    if (verde && !isReplantQueued) {
      isReplantQueued = true;
      queueMicrotask(() => { isReplantQueued = false; replant(); });
    }
  }, isIndoors);
  for (const zone of mapData.zones) {
    for (const entry of zone.blocks) registry.add(entry, zone.name);
  }
  registry.batches?.flush();
  // Organic look: the models' test zone on the lawn when the map leaves room for it, kept clear of tufts like a block.
  const addTestZone = () => {
    if (testZone || !organicAssets() || !mapMaterial) return;
    testZone = buildTestZone(mapMaterial);
    testZone.visible = hasRoomForTestZone(mapData.ground, registry.blocks);
    scene.add(testZone);
  };
  addTestZone();
  // The default look fills its lawns with grass, dense tufts and bushes.
  if (mapMaterial && viewFrom && hasGrass) {
    scene.add(buildGrass(mapData.ground, footprintBlocks(), groundColor, mapMaterial));
    replant();
  }
  const { installModels } = registry;
  registry.installModels = next => {
    installModels(next);
    addTestZone();
  };
  return registry;
}
