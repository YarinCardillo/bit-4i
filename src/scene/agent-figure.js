// Agent creatures share the same joints for walking, sitting, typing and talking.
import * as THREE from 'three';
import { addPart } from './parts.js';
import { lookOf, SPECIES } from '../shared/agent-look.js';

const EAR_HEIGHT = { cat: 0.16, bear: 0.12, bunny: 0.36, frog: 0.12 };
const HIP_Y = 0.36, SHOULDER_Y = 0.74;

function materials(colour, patchLocalReceiver) {
  const tone = (scale, emissive) => {
    const color = new THREE.Color(colour).multiplyScalar(scale);
    return new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: emissive });
  };
  const mats = {
    body: tone(1, 0.35), dark: tone(0.55, 0.3),
    eye: new THREE.MeshBasicMaterial({ color: '#1d1a26' }), light: new THREE.MeshBasicMaterial({ color: '#fff6e0' }),
    gear: new THREE.MeshLambertMaterial({ color: '#34384c' })
  };
  if (patchLocalReceiver) {
    for (const material of [mats.body, mats.dark, mats.gear]) material.onBeforeCompile = patchLocalReceiver;
  }
  return mats;
}

function addEars(head, species, mats) {
  const height = EAR_HEIGHT[species];
  for (const side of [-1, 1]) {
    // Sink the ear into the head so its base and the crown have no coplanar faces.
    addPart(head, mats.body, species === 'bunny' ? 0.1 : 0.14, height, 0.1, side * 0.16, 0.42 + height / 2, 0);
    if (species !== 'frog') addPart(head, mats.dark, 0.05, height * 0.55, 0.02, side * 0.16, 0.44 + height / 2, 0.055, false);
  }
}

const GEAR = {
  none() {},
  cap(head, { dark }) { addPart(head, dark, 0.54, 0.1, 0.5, 0, 0.45, 0); addPart(head, dark, 0.4, 0.04, 0.2, 0, 0.42, 0.33); },
  headphones(head, { gear }) {
    addPart(head, gear, 0.6, 0.05, 0.08, 0, 0.48, 0);
    for (const side of [-1, 1]) addPart(head, gear, 0.07, 0.2, 0.18, side * 0.29, 0.25, 0);
  },
  glasses(head, { gear }) {
    for (const side of [-1, 1]) addPart(head, gear, 0.17, 0.03, 0.03, side * 0.12, 0.33, 0.25, false);
    addPart(head, gear, 0.1, 0.03, 0.03, 0, 0.29, 0.25, false);
  },
  scarf(head, { dark }) { addPart(head, dark, 0.46, 0.1, 0.4, 0, -0.02, 0); addPart(head, dark, 0.1, 0.24, 0.05, 0.12, -0.14, 0.2); }
};

let creatures = null;
const LOAD_TIMEOUT_MS = 10000;

/** Prepare all four rounded models together, with block figures on request, on load failure or after the deadline. */
export async function loadCreatures(query = new URLSearchParams(), { timeoutMs = LOAD_TIMEOUT_MS } = {}) {
  if (query.get('creature') === 'blocchi') return;
  let timer;
  try {
    const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
    const loader = new GLTFLoader();
    const load = Promise.all(SPECIES.map(async species => {
      const { scene } = await loader.loadAsync(`models/creature/${species}.glb`);
      return [species, scene];
    }));
    load.catch(() => {}); // a failure after the deadline is not an unhandled rejection
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`models not loaded within ${timeoutMs} ms`)), timeoutMs);
    });
    creatures = Object.fromEntries(await Promise.race([load, deadline]));
  } catch (error) {
    creatures = null;
    console.warn('creature: models not loaded', error);
  } finally {
    clearTimeout(timer);
  }
}

function modelJoints(model, mats) {
  const root = model.clone();
  const joint = name => root.getObjectByName(name);
  const arms = [joint('arm_l'), joint('arm_r')];
  const legs = [joint('leg_l'), joint('leg_r')];
  root.traverse(part => {
    if (!part.isMesh) return;
    const name = part.material.name;
    part.material = name === 'body' && legs.includes(part.parent) ? mats.dark : mats[name];
    part.castShadow = name === 'body' && !arms.includes(part.parent);
    part.receiveShadow = true;
  });
  return { root, torso: joint('torso'), head: joint('head'), arms, legs, tail: joint('tail') ?? null };
}

// Match the Blender eye dimensions. Each catchlight fills a hole in the pupil,
// so the two colours meet at the edge without overlapping on the face.
function blockEyes(spacing) {
  const radius = 0.032, shoulder = 0.016, height = radius + shoulder;
  const outlines = [], catchlights = [];
  for (const x of [-spacing, spacing]) {
    const capsule = new THREE.Shape([
      [-radius, -shoulder], [-shoulder, -height], [shoulder, -height], [radius, -shoulder],
      [radius, shoulder], [shoulder, height], [-shoulder, height], [-radius, shoulder]
    ].map(([dx, y]) => new THREE.Vector2(x + dx, y)));
    outlines.push(capsule);
    const dot = new THREE.Shape();
    dot.absarc(x - 0.004, 0.022, 0.012, 0, 2 * Math.PI);
    capsule.holes.push(dot);
    catchlights.push(dot);
  }
  return [new THREE.ShapeGeometry(outlines, 2), new THREE.ShapeGeometry(catchlights, 2)];
}

const BLOCK_EYES = blockEyes(0.088), BLOCK_FROG_EYES = blockEyes(0.146);

function boxJoints(species, mats) {
  const root = new THREE.Group(), torso = new THREE.Group(), head = new THREE.Group();
  root.add(torso);
  torso.add(head);
  head.position.y = 0.82;
  addPart(torso, mats.body, 0.38, 0.46, 0.3, 0, 0.58, 0);
  addPart(torso, mats.light, 0.22, 0.26, 0.02, 0, 0.56, 0.155, false);
  addPart(head, mats.body, 0.52, 0.44, 0.46, 0, 0.22, 0);
  const isFrog = species === 'frog';
  const [outlines, catchlights] = isFrog ? BLOCK_FROG_EYES : BLOCK_EYES;
  const eyes = new THREE.Mesh(outlines, mats.eye);
  eyes.position.set(0, isFrog ? 0.495 : 0.25, isFrog ? 0.06 : 0.235);
  const highlights = new THREE.Mesh(catchlights, mats.light);
  highlights.position.copy(eyes.position);
  eyes.receiveShadow = highlights.receiveShadow = true;
  head.add(eyes, highlights);
  addPart(head, mats.light, 0.18, 0.1, 0.03, 0, 0.12, 0.235, false);
  addEars(head, species, mats);
  const limb = (parent, mat, x, y, width, length) => {
    const joint = new THREE.Group();
    joint.position.set(x, y, 0);
    addPart(joint, mat, width, length, width, 0, -length / 2, 0);
    parent.add(joint);
    return joint;
  };
  const arms = [-0.24, 0.24].map(x => limb(torso, mats.body, x, SHOULDER_Y, 0.11, 0.34));
  const legs = [-0.1, 0.1].map(x => limb(root, mats.dark, x, HIP_Y, 0.14, HIP_Y));
  let tail = null;
  if (species === 'cat') {
    tail = new THREE.Group();
    tail.position.set(0, 0.42, -0.14);
    addPart(tail, mats.body, 0.09, 0.09, 0.26, 0, 0.02, -0.12);
    addPart(tail, mats.dark, 0.07, 0.3, 0.09, 0, 0.16, -0.25);
    torso.add(tail);
  }
  return { root, torso, head, arms, legs, tail };
}

/**
 * @param {Partial<import('../shared/agent-look.js').AgentLook>} look
 * @returns {{ root: THREE.Group, torso: THREE.Group, head: THREE.Group, arms: THREE.Group[], legs: THREE.Group[], tail: THREE.Group | null, mats: Record<string, THREE.Material>, dispose: () => void }}
 *   facing +Z, feet at y 0, about 1.4 m tall; rotate arms and legs about x
 */
export function createAgentFigure(look, patchLocalReceiver = undefined) {
  const { species, colour, accessory } = lookOf(look);
  const mats = materials(colour, patchLocalReceiver);
  const model = creatures?.[species];
  const joints = model ? modelJoints(model, mats) : boxJoints(species, mats);
  const { root, head } = joints;
  root.name = 'agent';
  root.userData.isCharacter = true;
  GEAR[accessory](head, mats);
  return { ...joints, mats, dispose() { root.removeFromParent(); for (const mat of Object.values(mats)) mat.dispose(); } };
}
