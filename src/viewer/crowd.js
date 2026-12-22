// Many skinned people in one draw: their geometries are merged into one mesh over one skeleton made of all their bones,
// so a crowd costs the same few draws (one per pass) however many people it holds. Each person keeps their own bones,
// posed and placed as ever; a person who is not visible, or out of view, is left out of the mesh's index.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/**
 * @param {{ scene: THREE.Object3D, material: THREE.Material, name: string }} options
 */
export function createCrowd({ scene, material, name }) {
  const parts = [];
  const moved = new Set(), matrix = new THREE.Matrix4();
  let mesh = null, isDirty = false, isStale = true, firstBones = new Map(), indices = [], drawn = '';

  return {
    /** Takes a person (the root of createHuman's result), with their merged geometry and skeleton (human.js); the mesh is made at the next `update`. */
    add(part) {
      parts.push(part);
      isDirty = true;
    },
    /** The person of this skeleton moved: their bone matrices are made again at the next draw, once however many passes draw them. */
    touch(skeleton) { moved.add(skeleton); },
    /**
     * Builds the mesh when people were added, and draws those who show. Call once per frame, before the render.
     * @param {(position: THREE.Vector3) => boolean} [isInView]
     */
    update(isInView = () => true) {
      if (isDirty) {
        isDirty = false;
        build();
      }
      const shown = parts.map(({ root }) => root.visible && isInView(root.position)), key = shown.join();
      if (key === drawn) return;
      drawn = key;
      const index = mesh.geometry.index;
      let count = 0;
      indices.forEach((own, i) => {
        if (!shown[i]) return;
        index.array.set(own, count);
        count += own.length;
      });
      index.needsUpdate = true;
      mesh.geometry.setDrawRange(0, count);
      mesh.visible = count > 0;
    }
  };

  function build() {
    mesh?.removeFromParent();
    mesh?.geometry.dispose();
    mesh?.skeleton.dispose();
    const bones = [], boneInverses = [];
    firstBones = new Map();
    const geometries = parts.map(({ geometry, skeleton, bindMatrix }) => {
      const offset = bones.length;
      firstBones.set(skeleton, offset);
      bones.push(...skeleton.bones);
      boneInverses.push(...skeleton.boneInverses.map(inverse => inverse.clone().multiply(bindMatrix))); // the bind matrix folded in: the mesh stays at the origin
      const indices = Array.from(geometry.attributes.skinIndex.array, index => index + offset);
      return geometry.clone().setAttribute('skinIndex', new THREE.Uint16BufferAttribute(indices, 4));
    });
    mesh = new THREE.SkinnedMesh(mergeGeometries(geometries), material);
    let start = 0;
    indices = geometries.map(({ index }) => mesh.geometry.index.array.slice(start, start += index.count));
    drawn = '';
    mesh.name = name;
    mesh.castShadow = mesh.receiveShadow = true;
    mesh.frustumCulled = false; // its bounds are those of the standing poses
    scene.add(mesh);
    mesh.bind(new THREE.Skeleton(bones, boneInverses), new THREE.Matrix4());
    const update = mesh.skeleton.update.bind(mesh.skeleton);
    mesh.skeleton.update = () => {
      if (isStale) update();
      else for (const skeleton of moved) place(skeleton);
      isStale = false;
      moved.clear();
    };
    isStale = true;
  }

  /** What Skeleton.update does, for the bones of one person. */
  function place(skeleton) {
    const { bones, boneInverses, boneMatrices, boneTexture } = mesh.skeleton, first = firstBones.get(skeleton);
    for (let i = first; i < first + skeleton.bones.length; i++) {
      matrix.multiplyMatrices(bones[i].matrixWorld, boneInverses[i]).toArray(boneMatrices, i * 16);
    }
    if (boneTexture) boneTexture.needsUpdate = true;
  }
}
