// Block registry: every selectable object of the map is a "block", a THREE.Group built from
// one map entry and known by the entry's id.
import * as THREE from 'three';
import { createRenderBatches } from './render-batches.js';
import { MAT } from './materials.js';
import { BUILDERS, paramsOf } from './kind-builders.js';
import { KINDS } from '../shared/kinds-schema.js';
import { fitModel, modelFor, organicAssets, organicSurface } from './organic.js';

const toRad = (deg) => (deg * Math.PI) / 180;

/** Fills a group with a map entry as the map draws it: the boxes of its kind, or its Blender model at their size. */
export function buildEntry(group, entry) {
  BUILDERS[entry.kind](group, paramsOf(entry));
  const model = organicAssets() && modelFor(entry);
  if (model && organicAssets().parts[model]) fitModel(group, model, entry);
}

/**
 * Creates the registry that owns all blocks placed in worldGroup.
 * @param {THREE.Group} worldGroup parent of every block
 * @param {() => void} [onChange] called after a block is added or removed
 * @param {((pos: number[]) => boolean) | null} [isIndoors] locates fixtures below the office ceiling
 */
export function createBlockRegistry(worldGroup, mapMaterial, viewFrom, onChange = () => {}, isIndoors) {
  const batches = mapMaterial && createRenderBatches(worldGroup, viewFrom);
  const shared = new Set([...Object.values(MAT), organicSurface].map(m => mapMaterial ? mapMaterial(m) : m));
  const onScreen = mapMaterial ? mapMaterial(MAT.codeScreen) : MAT.codeScreen;
  const offScreen = mapMaterial ? mapMaterial(MAT.screenOff) : MAT.screenOff;
  const blocks = [];
  const byId = new Map();
  const cutawayWalls = [];
  let screensOn = true;
  let occupied = new Set();

  function updateScreen(mesh, on) {
    if (mesh.material === onScreen || mesh.material === offScreen) {
      mesh.material = on ? onScreen : offScreen;
    }
  }

  function setScreensOn(on, monitors = occupied) {
    if (on === screensOn && monitors === occupied) return;
    screensOn = on;
    occupied = monitors;
    for (const block of blocks) {
      let changed = false;
      const lit = screensOn || occupied.has(block.userData.id);
      block.traverse(part => {
        const old = part.material;
        updateScreen(part, lit);
        if (part.material !== old) changed = true;
      });
      if (changed) batches?.invalidate(block);
    }
  }

  const isHiddenFloorLamp = entry => entry.model === 'floor-lamp' && Boolean(isIndoors?.(entry.pos));

  /** Builds the block of a map entry and adds it to the world. Returns the group. */
  function add(entry, zone = '') {
    if (byId.has(entry.id)) throw new Error(`Block "${entry.id}" already exists`);
    if (!BUILDERS[entry.kind]) throw new Error(`Unknown block kind "${entry.kind}"`);
    const group = new THREE.Group();
    const isHiddenLamp = isHiddenFloorLamp(entry);
    if (!isHiddenLamp) buildEntry(group, entry);

    // Local bounding box, before world placement
    group.updateMatrixWorld(true);
    const bbox = new THREE.Box3().setFromObject(group);
    const localSize = new THREE.Vector3();
    const localCenter = new THREE.Vector3();
    if (bbox.isEmpty()) {
      localSize.set(0.4, 0.4, 0.4);
      localCenter.set(0, 0.2, 0);
    } else {
      bbox.getSize(localSize);
      bbox.getCenter(localCenter);
    }

    // A TV's lit screen face (a bound check of its own mesh, before the block is placed): the halo and the local light read it.
    const screenFaces = [];
    group.traverse((/** @type {any} */ child) => {
      if (child.isMesh && (child.material === MAT.blueTv || (child.material === MAT.codeScreen && entry.kind === 'custom'))) {
        screenFaces.push(new THREE.Box3().setFromObject(child).getCenter(new THREE.Vector3()));
      }
    });

    group.position.fromArray(entry.pos);
    group.rotation.y = toRad(entry.rot ?? 0);
    group.updateMatrixWorld(true);
    Object.assign(group.userData, {
      isSemanticBlock: true,
      id: entry.id,
      kind: entry.kind,
      label: entry.label,
      category: entry.kind === 'custom' ? entry.category ?? 'Arredo' : KINDS[entry.kind].category,
      isFloor: entry.isFloor ?? false,
      isTree: entry.isTree ?? false,
      isHiddenLamp,
      screenFaces,
      isExteriorGlass: entry.isExteriorGlass ?? false,
      localSize,
      localCenter,
      localMinY: bbox.isEmpty() ? 0 : bbox.min.y
    });

    group.traverse((/** @type {any} */ child) => {
      if (mapMaterial && child.isMesh && !child.isInstancedMesh) {
        child.material = Array.isArray(child.material) ? child.material.map(mapMaterial) : mapMaterial(child.material);
        child.castShadow = true;
      }
      if (!screensOn) updateScreen(child, occupied.has(entry.id));
      if (child.isMesh && child.userData.cutawayScale) {
        cutawayWalls.push({
          mesh: child,
          heightScale: child.userData.cutawayScale,
          isGlass: child.material.transparent,
          block: group
        });
      }
    });

    if (batches) batches.add(group, zone);
    else worldGroup.add(group);
    blocks.push(group);
    byId.set(entry.id, group);
    onChange();
    return group;
  }

  /** Removes a block and frees the materials only it used. */
  function remove(id) {
    const group = byId.get(id);
    if (!group) return;
    batches?.invalidate(group);
    group.removeFromParent();
    byId.delete(id);
    blocks.splice(blocks.indexOf(group), 1);
    for (let i = cutawayWalls.length - 1; i >= 0; i--) {
      if (cutawayWalls[i].block === group) cutawayWalls.splice(i, 1);
    }
    group.traverse((/** @type {any} */ child) => {
      if (child.isInstancedMesh) child.dispose();
      if (child.isMesh) for (const mat of [].concat(child.material)) {
        if (!shared.has(mat)) mat.dispose();
      }
    });
    onChange();
  }

  /** Rebuilds the floor lamps whose indoor or outdoor state changed with the floor plan, after isIndoors was updated. */
  function reclassifyLamps(mapData) {
    for (const zone of mapData.zones) {
      for (const entry of zone.blocks) {
        const block = byId.get(entry.id);
        if (!block || entry.model !== 'floor-lamp' || block.userData.isHiddenLamp === isHiddenFloorLamp(entry)) continue;
        remove(entry.id);
        add(entry, zone.name);
      }
    }
    batches?.flush();
  }

  /** Builds every block again, for models that arrived after the map was drawn with boxes. */
  function installModels(mapData) {
    for (const zone of mapData.zones) {
      for (const entry of zone.blocks) {
        remove(entry.id);
        add(entry, zone.name);
      }
    }
    batches?.flush();
  }

  /** Ascends from a hit mesh to the block that owns it, or null. */
  function findOwningBlock(obj) {
    let cur = obj;
    while (cur && cur !== worldGroup && cur !== worldGroup.parent) {
      if (cur.userData && cur.userData.isSemanticBlock) return cur;
      cur = cur.parent;
    }
    return null;
  }

  return { worldGroup, batches, blocks, byId, cutawayWalls, add, remove, installModels, reclassifyLamps, findOwningBlock, setScreensOn };
}
