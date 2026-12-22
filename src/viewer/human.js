// A skinned Blender person of public/models/organico: the receptionist, the colleagues and the cleaner. One draw, on
// the placed figures' own vertex-coloured material, and its clips posed on held steps (twos.js).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { TWOS_HZ } from './twos.js';

// Which clip each activity of a day state (receptionist-day.js, characters.js) plays; 'sit' is played by `seated`.
const CLIPS = { rising: 'idle', riding: 'idle', away: 'idle', walking: 'walk', smoking: 'smoke', standing: 'idle', paused: 'idle' };
const FADE_PER_STEP = 0.25; // of a clip's weight: a change of pose takes four held steps

// The bones' matrices in the model's own space, kept per model, then per clip and held step (`clip@index`): the poses repeat.
const keptPoses = new WeakMap();

const towards = (value, target, step) => value + Math.max(-step, Math.min(step, target - value));

/** The model's materials become vertex colours on `material`; `recolour` maps the start of a material's name (top, bottom) to a colour. */
function mergeParts(scene, material, recolour, crowd) {
  const parts = [];
  scene.traverse(part => { if (part.isSkinnedMesh) parts.push(part); });
  const geometry = mergeGeometries(parts.map(part => {
    const count = part.geometry.attributes.position.count, colours = new THREE.Float32BufferAttribute(count * 3, 3);
    const own = recolour[part.material.name.split('_')[0]];
    const { r, g, b } = own ? new THREE.Color(own) : part.material.color;
    for (let i = 0; i < count; i++) colours.setXYZ(i, r, g, b);
    return part.geometry.clone().setAttribute('color', colours);
  }));
  const [{ parent, skeleton, bindMatrix }] = parts;
  if (crowd) {
    for (const part of parts) part.removeFromParent();
    crowd.add({ root: scene, geometry, skeleton, bindMatrix });
    return { skeleton };
  }
  const mesh = new THREE.SkinnedMesh(geometry, material);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.frustumCulled = false; // its bounds are those of the standing pose
  for (const part of parts) part.removeFromParent();
  parent.add(mesh);
  mesh.bind(skeleton, bindMatrix);
  return { skeleton, mesh };
}

/**
 * @param {{ gltf: { scene: THREE.Object3D, animations: THREE.AnimationClip[] }, material: THREE.Material, name: string,
 *   recolour?: Record<string, string>, crowd?: ReturnType<typeof import('./crowd.js').createCrowd> }} options
 *   `gltf` is left untouched: the person is a clone of it. A person of a `crowd` (crowd.js) is drawn by the crowd's one mesh.
 */
export function createHuman({ gltf, material, name, recolour = {}, crowd }) {
  const root = clone(gltf.scene);
  root.name = name;
  const { skeleton, mesh } = mergeParts(root, material, recolour, crowd);
  if (crowd) { // see `settle`: the scene's own pass over the matrices skips them
    root.traverse(part => { part.matrixAutoUpdate = false; });
    root.updateMatrixWorld = () => {};
  }
  const mixer = new THREE.AnimationMixer(root);
  const clips = ['sit', ...new Set(Object.values(CLIPS))].filter(clip => THREE.AnimationClip.findByName(gltf.animations, clip));
  const actions = Object.fromEntries(clips.map(clip =>
    [clip, mixer.clipAction(THREE.AnimationClip.findByName(gltf.animations, clip)).play().setEffectiveWeight(clip === 'sit' ? 1 : 0)]));
  // A whole number of held steps to a clip, so that its poses are few and the loop closes: it plays up to 3% off its own pace.
  const stepsOf = Object.fromEntries(clips.map(clip => [clip, Math.max(1, Math.round(actions[clip].getClip().duration * TWOS_HZ))]));
  // The scene need not know a crowd person's bones: every pass over it walked all of them, hundreds in a full office.
  const kept = keptPoses.get(gltf) ?? keptPoses.set(gltf, new Map()).get(gltf);
  const weights = Object.fromEntries(clips.map(clip => [clip, clip === 'sit' ? 1 : 0]));
  let hasPosed = false;
  let fromKept = null, toKeep = null;
  const hand = root.getObjectByName('hand_r'), parts = [], limbs = crowd ? [...root.children] : [];
  root.traverse(part => parts.push(part));
  if (crowd) root.children = [];
  return {
    root,
    /** The right hand's bone: its world matrix is current after `settle`. */
    hand,
    skeleton,
    mixer,
    actions,
    /** A person of a crowd moves only on held steps, so their matrices are made there and not on every frame: call after posing and placing. */
    settle() {
      if (fromKept) { // a crowd person on one clip: the bones are the root's matrix times the kept ones, no mixer and no limbs
        root.updateMatrix();
        THREE.Object3D.prototype.updateMatrixWorld.call(root, true);
        skeleton.bones.forEach((bone, i) => bone.matrixWorld.multiplyMatrices(root.matrixWorld, fromKept[i]));
        crowd.touch(skeleton);
        return;
      }
      for (const part of parts) part.updateMatrix();
      THREE.Object3D.prototype.updateMatrixWorld.call(root, true);
      for (const part of limbs) part.updateMatrixWorld(true);
      if (toKeep) {
        const inverse = root.matrixWorld.clone().invert();
        kept.set(toKeep, skeleton.bones.map(bone => new THREE.Matrix4().multiplyMatrices(inverse, bone.matrixWorld)));
        toKeep = null;
      }
      crowd?.touch(skeleton);
    },
    /** Out of view: neither drawn nor placed by the scene, until told otherwise. A person of a crowd is placed by `settle` alone. */
    setSeen(isSeen) {
      if (!mesh) return;
      mesh.visible = isSeen;
      if (isSeen) delete root.updateMatrixWorld;
      else root.updateMatrixWorld = () => {};
    },
    /**
     * Poses the clips at a held instant: the new one fades in over a few steps, except the first of all, which is simply there. A state without `seated` is on its feet;
     * no state is seated.
     */
    pose(state, held) {
      const seated = state ? state.seated ?? 0 : 1;
      for (const clip of clips) {
        const weight = clip === 'sit' ? seated : state && CLIPS[state.activity] === clip ? 1 - seated : 0;
        weights[clip] = state && hasPosed ? towards(weights[clip], weight, FADE_PER_STEP) : weight;
      }
      hasPosed = true;
      const stepOf = clip => Math.round(held * TWOS_HZ) % stepsOf[clip];
      const timeOf = clip => {
        const { duration } = actions[clip].getClip();
        return clip === 'smoke' ? (state?.seconds ?? 0) % duration : stepOf(clip) * duration / stepsOf[clip];
      };
      const alone = clips.find(clip => weights[clip] === 1);
      const key = crowd && alone && alone !== 'smoke' && clips.every(clip => clip === alone || weights[clip] === 0) ? `${alone}@${stepOf(alone)}` : null;
      fromKept = key && kept.get(key) || null;
      toKeep = fromKept ? null : key;
      if (fromKept) return;
      for (const clip of clips) {
        actions[clip].setEffectiveWeight(weights[clip]);
        actions[clip].time = timeOf(clip);
      }
      mixer.update(0);
    }
  };
}
