import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxGeo } from './materials.js';

// A shared white toon surface carries the original linear colour per vertex or per instance.
function tintSurface(source, vertexColors) {
  const mat = source.clone();
  mat.color.set(0xffffff);
  mat.vertexColors = vertexColors;
  mat.onBeforeCompile = source.onBeforeCompile;
  mat.customProgramCacheKey = source.customProgramCacheKey;
  return mat;
}

function instanceParts(parts, material, tinted) {
  const mesh = new THREE.InstancedMesh(parts[0].geometry, material, parts.length);
  parts.forEach((part, i) => {
    mesh.setMatrixAt(i, part.matrixWorld);
    if (tinted) mesh.setColorAt(i, part.material.color);
  });
  return mesh;
}

function mergeParts(parts, material, tinted) {
  const geometries = parts.map(part => {
    const geometry = part.geometry.clone().applyMatrix4(part.matrixWorld);
    // Merging needs one attribute set: models may or may not carry uvs (only the screens use them).
    if (!part.material.map) geometry.deleteAttribute('uv');
    else if (!geometry.attributes.uv) geometry.setAttribute('uv', new THREE.Float32BufferAttribute(geometry.attributes.position.count * 2, 2));
    if (!geometry.index) geometry.setIndex([...Array(geometry.attributes.position.count).keys()]);
    if (tinted) {
      const colors = new THREE.Float32BufferAttribute(geometry.attributes.position.count * 3, 3);
      const { r, g, b } = part.material.color;
      for (let i = 0; i < colors.count; i++) colors.setXYZ(i, r, g, b);
      geometry.setAttribute('color', colors);
    }
    return geometry;
  });
  return new THREE.Mesh(mergeGeometries(geometries), material);
}

// A model with fewer copies than this on the whole floor is merged with the others of its zone, one draw
// for all of them, instead of costing a draw of its own.
const MIN_INSTANCES = 64;

// A merged mesh of vertex-coloured parts copied their colours: remember the sources, to copy again when they are repainted.
function trackColors(parts) {
  const sources = parts.map(part => part.geometry.attributes.color);
  return { sources, version: sources.reduce((sum, c) => sum + c.version, 0) };
}

function repaintMerged(draws) {
  for (const mesh of draws.children) {
    const tracked = mesh.userData.sourceColors;
    if (!tracked) continue;
    const version = tracked.sources.reduce((sum, c) => sum + c.version, 0);
    if (version === tracked.version) continue;
    tracked.version = version;
    const target = mesh.geometry.attributes.color;
    let at = 0;
    for (const { array } of tracked.sources) { target.array.set(array, at); at += array.length; }
    target.needsUpdate = true;
  }
}

function clearDraws(draws, keep) {
  for (const mesh of draws.children) {
    if (keep?.has(mesh)) continue;
    if (mesh.isInstancedMesh) mesh.dispose();
    else if (!mesh.userData.sharedGeometry) mesh.geometry.dispose();
  }
  draws.clear();
}

function addBuckets(buckets, draws, viewFrom) {
  const made = new Map();
  const centre = new THREE.Vector3();
  // The centre of the part's geometry, not its origin: model parts share the block's origin.
  const depth = part => {
    part.geometry.boundingBox ?? part.geometry.computeBoundingBox();
    return part.geometry.boundingBox.getCenter(centre).applyMatrix4(part.matrixWorld).dot(viewFrom);
  };
  for (const [key, { parts, material, tinted, instance, glass, sharedOpaque }] of buckets) {
    if (glass) parts.sort((a, b) => depth(a) - depth(b));
    const usesInstances = instance || (sharedOpaque && parts.length > 1
      && parts.every(part => part.geometry === parts[0].geometry));
    const mesh = (usesInstances ? instanceParts : mergeParts)(parts, material, tinted);
    if (!usesInstances && !tinted && material.vertexColors) mesh.userData.sourceColors = trackColors(parts);
    mesh.castShadow = parts[0].castShadow;
    mesh.receiveShadow = parts[0].receiveShadow;
    if (sharedOpaque) mesh.renderOrder = parts[0].renderOrder;
    draws.add(mesh);
    made.set(key, mesh);
  }
  return made;
}

// Collect the zone's shared batches separately from the meshes it draws on its own.
function rebuild({ source, draws, instances, sharedSurfaces }, surfaces, viewFrom) {
  clearDraws(draws);
  source.updateWorldMatrix(true, true);
  const buckets = new Map();
  for (const block of source.children) {
    for (const part of block.children) {
      if (part.userData.isDrawnApart) continue; // drawn by src/viewer/doors.js and receptionist.js
      const mat = part.material;
      // A model's own instance colours and matrices are already batched.
      if (part.isInstancedMesh) {
        const mesh = part.clone(false);
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(part.matrixWorld);
        draws.add(mesh);
        continue;
      }
      // Static wall panes share a floor-wide draw per material. The fixed camera can sort
      // them far to near across zones, while moving zones draw their source parts.
      if (mat.transparent && viewFrom) {
        const key = `glass/${mat.id}/${part.castShadow}/${part.receiveShadow}`;
        const target = block.userData.kind === 'wall' ? sharedSurfaces : buckets;
        if (!target.has(key)) target.set(key, { parts: [], material: mat, tinted: false, instance: false, glass: true });
        target.get(key).parts.push(part);
        continue;
      }
      // Preserve per-panel transparency sorting and per-face signs.
      if (Array.isArray(mat) || mat.transparent) {
        const mesh = part.clone(false);
        mesh.userData.sharedGeometry = true;
        mesh.matrixAutoUpdate = false;
        mesh.matrix.copy(part.matrixWorld);
        draws.add(mesh);
        continue;
      }
      const instance = part.userData.isInstanced || (part.geometry === boxGeo && !['custom', 'wall'].includes(block.userData.kind));
      // Textured surfaces and the vertex-coloured figures share floor-wide draws by material.
      if (!instance && (block.userData.figureLook || (viewFrom && mat.map))) {
        const key = `surface/${mat.id}/${part.castShadow}/${part.receiveShadow}/${part.renderOrder}`;
        if (!sharedSurfaces.has(key)) sharedSurfaces.set(key, { parts: [], material: mat, sharedOpaque: true });
        sharedSurfaces.get(key).parts.push(part);
        continue;
      }
      const tinted = !mat.map && !mat.vertexColors && mat.emissive?.getHex() === 0;
      const method = instance ? 'instance' : 'merge';
      if (tinted && !surfaces[method]) surfaces[method] = tintSurface(mat, !instance);
      const material = tinted ? surfaces[method] : mat;
      // One instanced mesh draws one geometry: the boxes all share theirs, the models do not.
      const key = method + material.id + (instance ? '/' + part.geometry.id : '');
      const target = instance ? instances : buckets;
      if (!target.has(key)) target.set(key, { parts: [], material, tinted, instance });
      target.get(key).parts.push(part);
    }
  }
  addBuckets(buckets, draws, viewFrom);
}

/** Keep pickable blocks in their own coordinate systems and render changed zones once per frame. */
export function createRenderBatches(worldGroup, viewFrom) {
  const zones = new Map(), bySource = new Map(), dirty = new Set();
  const surfaces = {}, shared = new THREE.Group(), kept = new Map();
  worldGroup.parent.add(shared);
  let moving = new Set(), reshare = false;
  function add(block, name) {
    if (!zones.has(name)) {
      const source = new THREE.Group(), draws = new THREE.Group();
      source.visible = false;
      worldGroup.add(source);
      worldGroup.parent.add(draws);
      const zone = { source, draws, instances: new Map(), sharedSurfaces: new Map(), generation: 0 };
      zones.set(name, zone);
      bySource.set(source, zone);
    }
    const zone = zones.get(name);
    zone.source.add(block);
    dirty.add(zone);
  }
  function invalidate(block) {
    dirty.add(bySource.get(block.parent));
  }
  function flush() {
    repaintMerged(shared);
    if (!dirty.size && !reshare) return;
    reshare = false;
    for (const zone of dirty) {
      zone.instances = new Map();
      zone.sharedSurfaces = new Map();
      zone.generation++;
      rebuild(zone, surfaces, viewFrom);
    }
    dirty.clear();
    // A zone being dragged draws its original groups and leaves the shared draws.
    const all = new Map(), total = new Map();
    for (const zone of zones.values()) {
      if (moving.has(zone)) continue;
      for (const [key, bucket] of zone.instances) total.set(key, (total.get(key) ?? 0) + bucket.parts.length);
    }
    for (const zone of zones.values()) {
      if (moving.has(zone)) continue;
      for (const [key, bucket] of zone.sharedSurfaces) {
        if (!all.has(key)) all.set(key, { ...bucket, parts: [], surfaceZones: [] });
        const combined = all.get(key);
        combined.parts.push(...bucket.parts);
        combined.surfaceZones.push(`${zone.source.id}:${zone.generation}`);
      }
      for (const [key, bucket] of zone.instances) {
        let target = key;
        const { geometry } = bucket.parts[0];
        if (geometry !== boxGeo && !geometry.hasAttribute('skipInk') && total.get(key) < MIN_INSTANCES) {
          target = `merge/${zone.source.id}/${bucket.tinted ? '' : bucket.material.id}`;
          if (bucket.tinted) surfaces.merge ??= tintSurface(bucket.material, true);
          if (!all.has(target)) all.set(target, { parts: [], material: bucket.tinted ? surfaces.merge : bucket.material, tinted: bucket.tinted, instance: false, zone });
        } else if (!all.has(key)) all.set(key, { ...bucket, parts: [] });
        all.get(target).parts.push(...bucket.parts);
      }
    }
    // Reuse cached batches while the same zones contribute the same parts.
    const signature = bucket => bucket.surfaceZones?.join('/') ??
      (bucket.zone && bucket.zone.generation + ':' + bucket.parts.map(part => part.id));
    const fresh = new Map(), reused = new Map();
    for (const [key, bucket] of all) {
      const hit = kept.get(key);
      if (hit && hit.signature === signature(bucket)) reused.set(key, hit);
      else fresh.set(key, bucket);
    }
    clearDraws(shared, new Set([...reused.values()].map(hit => hit.mesh)));
    kept.clear();
    for (const [key, hit] of reused) { shared.add(hit.mesh); kept.set(key, hit); }
    for (const [key, mesh] of addBuckets(fresh, shared, viewFrom)) {
      const version = signature(all.get(key));
      if (version) kept.set(key, { mesh, signature: version });
    }
  }
  // Drag the original groups directly. The rest of the floor keeps its batches.
  function setMoving(blocks) {
    const next = new Set(blocks.map(block => bySource.get(block.parent)));
    for (const zone of moving) {
      zone.source.visible = false;
      zone.draws.visible = true;
      dirty.add(zone);
    }
    for (const zone of next) {
      zone.source.visible = true;
      zone.draws.visible = false;
    }
    moving = next;
    reshare = true;
  }
  return { add, invalidate, flush, setMoving };
}
