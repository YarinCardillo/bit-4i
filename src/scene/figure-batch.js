// Draws every agent figure with a few skinned meshes instead of one mesh per part. The parts of all
// figures are merged by material kind, each vertex follows the joint it was built on, and the
// joints (the figure's own groups, posed as before) are the bones of one shared skeleton.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { figureMaterial, GLOW } from './germoglio.js';

const UNLIT = 'unlit';

function materialOf(kind, patchLocalReceiver) {
  return kind === UNLIT ? new THREE.MeshBasicMaterial({ vertexColors: true }) : figureMaterial(GLOW[kind], patchLocalReceiver, { vertexColors: true });
}

/** One whole figure turned into bone-bound pieces, taken at its rest pose. */
function bake(figure) {
  const { root, joints, mats } = figure;
  const bones = [root, ...joints];
  root.updateWorldMatrix(true, true);
  const toRoot = root.matrixWorld.clone().invert();
  const kinds = new Map(Object.entries(mats).map(([kind, material]) => [material, kind]));
  const pieces = [], meshes = [];
  root.traverse(part => {
    if (!part.isMesh || !kinds.has(part.material)) return;
    let joint = part.parent;
    while (!bones.includes(joint)) joint = joint.parent;
    const geometry = part.geometry.clone();
    for (const name of Object.keys(geometry.attributes)) if (!['position', 'normal'].includes(name)) geometry.deleteAttribute(name);
    if (!geometry.index) geometry.setIndex([...Array(geometry.attributes.position.count).keys()]);
    geometry.applyMatrix4(part.matrixWorld.clone().premultiply(toRoot));
    const count = geometry.attributes.position.count;
    const { r, g, b } = part.material.color;
    const kind = kinds.get(part.material);
    const colour = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) colour.set([r, g, b], i * 3);
    geometry.setAttribute('color', new THREE.BufferAttribute(colour, 3));
    geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(new Uint16Array(count * 4).map((_, i) => i % 4 ? 0 : bones.indexOf(joint)), 4));
    geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(new Float32Array(count * 4).map((_, i) => i % 4 ? 0 : 1), 4));
    const lit = kind in GLOW;
    pieces.push({ geometry, key: [lit ? kind : UNLIT, part.castShadow, part.receiveShadow].join('|') });
    meshes.push(part);
  });
  for (const part of meshes) part.removeFromParent();
  return { figure, bones, inverses: bones.map(bone => toRoot.clone().multiply(bone.matrixWorld).invert()), pieces };
}

/**
 * The skinned meshes of all figures added to it. Call flush before drawing: it rebuilds them when a
 * figure came or went since the last time.
 * @param {THREE.Object3D} scene
 */
export function createFigureBatch(scene, patchLocalReceiver = undefined) {
  const baked = new Map();
  const materials = new Map();
  let group = null, skeleton = null, isDirty = false;

  function clear() {
    group?.traverse(mesh => mesh.geometry?.dispose());
    group?.removeFromParent();
    skeleton?.dispose();
  }

  function rebuild() {
    clear();
    const all = [...baked.values()];
    const bones = all.flatMap(item => item.bones);
    skeleton = new THREE.Skeleton(bones, all.flatMap(item => item.inverses));
    group = new THREE.Group();
    group.name = 'figure-batch';
    const byKey = new Map();
    let offset = 0;
    for (const item of all) {
      for (const { geometry, key } of item.pieces) {
        const piece = geometry.clone();
        const indices = piece.attributes.skinIndex;
        for (let i = 0; i < indices.count; i++) indices.setX(i, indices.getX(i) + offset);
        if (!byKey.has(key)) byKey.set(key, []);
        byKey.get(key).push(piece);
      }
      offset += item.bones.length;
    }
    for (const [key, geometries] of byKey) {
      const [kind, cast, receive] = key.split('|');
      if (!materials.has(kind)) materials.set(kind, materialOf(kind, patchLocalReceiver));
      const mesh = new THREE.SkinnedMesh(mergeGeometries(geometries), materials.get(kind));
      for (const geometry of geometries) geometry.dispose();
      mesh.bindMode = THREE.DetachedBindMode;
      mesh.bind(skeleton, new THREE.Matrix4());
      mesh.frustumCulled = false;
      mesh.castShadow = cast === 'true';
      mesh.receiveShadow = receive === 'true';
      group.add(mesh);
    }
    scene.add(group);
  }

  return {
    /** Takes the meshes off the figure; call it before props are added to it. */
    add(figure) {
      baked.set(figure, bake(figure));
      isDirty = true;
    },
    remove(figure) {
      isDirty = baked.delete(figure) || isDirty;
    },
    flush() {
      if (!isDirty) return;
      isDirty = false;
      rebuild();
    }
  };
}
