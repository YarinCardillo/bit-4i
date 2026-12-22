import * as THREE from 'three';
import { figureMaterial, screenDoor } from '../scene/germoglio.js';

// Every game figure is built as ordinary meshes (a mesh per part, one material per colour). The crowd
// hides those meshes and draws all their parts from a few shared InstancedMeshes instead, so the draw
// count stays the same whatever the number of agents. The figure's own group stays the animation rig:
// each frame its parts' world matrices and colours are copied into the instances.

// The kind of material a part is drawn with. Emissive Lambert parts glow in their own colour.
function surfaceOf(material) {
  if (material.isMeshBasicMaterial) return { kind: 'basic' };
  // A toon part is a figure's own, whose kind says how much it glows.
  if (material.isMeshToonMaterial) return { kind: 'figure', glow: material.userData.glow, side: material.side };
  return { kind: 'plain' };
}

// Plain white surfaces that take their colour from the instance.
function surfaceMaterial({ kind, glow, side }, patchLocalReceiver) {
  if (kind === 'basic') return new THREE.MeshBasicMaterial();
  if (kind === 'figure') return figureMaterial(glow, patchLocalReceiver, { side });
  const material = new THREE.MeshLambertMaterial();
  if (patchLocalReceiver) material.onBeforeCompile = patchLocalReceiver;
  return material;
}

// A figure marked isCovered is drawn once more, first and only where something is nearer the camera, in its own
// colours on every other pixel: a ghost of the agent over whoever hides it, both still readable.
const SILHOUETTE = { order: 1, agents: 2 };

/** Draw the parts of the added figures from shared instanced meshes. Returns add, remove and sync. */
export function createCrowd(scene, patchLocalReceiver = undefined) {
  const group = new THREE.Group();
  group.name = 'creature-crowd';
  scene.add(group);
  const figures = new Map(); // figure -> its parts: { mesh, key, surface }
  const pools = new Map(); // key -> { mesh, material }
  const materials = new Map();
  const silhouettes = new Map(); // key -> mesh
  const dirty = new Set(), placed = new WeakMap(), filled = new Map(); // figures to be copied again; where each was; key -> what its instances hold
  // Screen-door, not opacity: a figure's parts overlap, and blended ones would stack into patches.
  const silhouette = screenDoor(new THREE.MeshBasicMaterial({ depthFunc: THREE.GreaterDepth, depthWrite: false }));

  function partsOf(figure) {
    const parts = [];
    figure.traverse(mesh => {
      if (!mesh.isMesh) return;
      const surface = surfaceOf(mesh.material);
      const key = [mesh.geometry.uuid, surface.kind, surface.glow, surface.side, mesh.castShadow, mesh.receiveShadow].join('|');
      parts.push({ mesh, key, surface });
    });
    return parts;
  }

  function poolFor(key, part, count) {
    let pool = pools.get(key);
    if (pool && pool.mesh.instanceMatrix.count >= count) return pool;
    const { mesh: source, surface } = part;
    const surfaceKey = surface.kind + surface.glow + surface.side;
    if (!materials.has(surfaceKey)) materials.set(surfaceKey, surfaceMaterial(surface, patchLocalReceiver));
    if (pool) { pool.mesh.removeFromParent(); pool.mesh.dispose(); }
    const mesh = new THREE.InstancedMesh(source.geometry, materials.get(surfaceKey), Math.max(count, 2 * (pool?.mesh.instanceMatrix.count ?? 4)));
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(mesh.instanceMatrix.count * 3), 3);
    mesh.castShadow = source.castShadow;
    mesh.receiveShadow = source.receiveShadow;
    mesh.frustumCulled = false; // the instances move every frame, so the stored bounds would go stale
    mesh.renderOrder = SILHOUETTE.agents;
    group.add(mesh);
    pool = { mesh };
    pools.set(key, pool);
    return pool;
  }

  function syncSilhouettes(byKey) {
    for (const [key, list] of byKey) {
      const covered = list.filter(part => part.figure.userData.isCovered);
      let mesh = silhouettes.get(key);
      if (covered.length && !(mesh?.instanceMatrix.count >= covered.length)) {
        mesh?.removeFromParent();
        mesh?.dispose();
        mesh = new THREE.InstancedMesh(covered[0].mesh.geometry, silhouette, pools.get(key).mesh.instanceMatrix.count);
        mesh.frustumCulled = false;
        mesh.renderOrder = SILHOUETTE.order;
        silhouettes.set(key, mesh);
        group.add(mesh);
      }
      if (!mesh) continue;
      covered.forEach(({ mesh: part }, i) => {
        mesh.setMatrixAt(i, part.matrixWorld);
        mesh.setColorAt(i, part.material.color);
      });
      mesh.count = covered.length;
      mesh.visible = covered.length > 0;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    }
    for (const [key, mesh] of silhouettes) if (!byKey.has(key)) mesh.visible = false;
  }

  return {
    /** Hide the figure's meshes and draw their parts from the crowd. The figure is not added to the scene. */
    add(figure) {
      const parts = partsOf(figure);
      for (const { mesh } of parts) mesh.visible = false;
      figures.set(figure, parts.map(part => ({ ...part, figure })));
      dirty.add(figure);
    },
    /** The figure's parts moved by themselves (a pose): copy it again at the next `sync`. Moving the figure itself needs no word. */
    touch(figure) { dirty.add(figure); },
    remove(figure) { figures.delete(figure); },
    /** Copy every part's current world matrix and colour into the instances. Call once per frame. */
    sync() {
      const byKey = new Map(), changed = new Set();
      for (const [figure, parts] of figures) {
        if (!figure.visible) continue;
        const { position: at, rotation: turn, scale } = figure, where = `${at.x},${at.y},${at.z},${turn.x},${turn.y},${turn.z},${scale.x},${scale.y},${scale.z}`;
        if (dirty.has(figure) || placed.get(figure) !== where) {
          placed.set(figure, where);
          figure.updateMatrixWorld(true);
          changed.add(figure);
        }
        for (const part of parts) {
          if (!byKey.has(part.key)) byKey.set(part.key, []);
          byKey.get(part.key).push(part);
        }
      }
      dirty.clear();
      for (const [key, list] of byKey) {
        const { mesh } = poolFor(key, list[0], list.length);
        mesh.count = list.length;
        mesh.visible = true;
        const holds = list.map(({ figure }) => figure.id).join();
        const last = filled.get(key);
        if (last?.mesh === mesh && last.holds === holds && !list.some(({ figure }) => changed.has(figure))) continue;
        filled.set(key, { mesh, holds });
        list.forEach(({ mesh: part }, i) => {
          mesh.setMatrixAt(i, part.matrixWorld);
          mesh.setColorAt(i, part.material.color);
        });
        mesh.instanceMatrix.needsUpdate = mesh.instanceColor.needsUpdate = true;
      }
      for (const [key, { mesh }] of pools) if (!byKey.has(key)) mesh.visible = false;
      syncSilhouettes(byKey);
    }
  };
}
