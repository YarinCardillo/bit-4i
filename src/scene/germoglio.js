// "Germogli": the agents as soft round creatures. Joints: torso, head, arms,
// legs, tail and the ears, so the poses, the batch and the crowd drive them alike. The face is not
// part of the body: germoglio-face.js draws it in art pixels.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { fractionOf } from '../shared/agent-gait.js';
import { lookOf } from '../shared/agent-look.js';
import { habitOf, temperOf } from '../shared/agent-temper.js';
import { CAPSULE_SHAPES } from './figure-eyes.js';

export const HIP_Y = 0.14, HAND_Y = -0.21;
// The chair's cushion is made for hips at 0.36, lifted by 0.19: shorter legs need the difference.
export const SEAT_LIFT = 0.19; // from standing height to the chair's cushion
export const SEAT_HIPS = 0.36; // where the chair's cushion takes the hips of any figure
export const SEAT_RISE = SEAT_HIPS - HIP_Y;
export const HEAD_TOP = 0.53; // from the head joint
export const FACE_AT = new THREE.Vector3(0, 0.2, 0.29); // the flat front face of the MCP card
// The head's rounded box in the head joint's space, which the face layer measures depth against.
export const HEAD = { centre: 0.25, width: 0.68, height: 0.56, depth: 0.56, radius: 0.25 };
// Where the Germoglio's eyes sit (figure-eyes.js): on the rounded box of its head, 0.122 m either side of where it looks.
const EYES = { surface: { type: 'rounded', centre: [0, HEAD.centre, 0], half: [HEAD.width / 2, HEAD.height / 2, HEAD.depth / 2], radius: HEAD.radius },
  row: 0.28, apart: 0.122, ink: '#33202e', units: [1, 2], shapes: CAPSULE_SHAPES, working: 'dot' };
export const NECK_Y = 0.56, SHOULDER_Y = 0.48, SHOULDER_X = 0.25, LEG_X = 0.12;

/** How much of the night figures are lit for, 0 by day to 1: the face layer keeps it up to date. */
export const figureNight = { value: 0 };
// The share of its own colour each lit kind glows with.
export const GLOW = { body: 0.3, belly: 0.3, dark: 0.3, gear: 0 };
export const figureRamp = new THREE.DataTexture(new Uint8Array([120, 190, 255]), 3, 1, THREE.RedFormat);
figureRamp.minFilter = figureRamp.magFilter = THREE.NearestFilter;
figureRamp.needsUpdate = true;

/** Toon material of a figure part; at night it glows a little more and gets a cool rim on its sides. */
export function figureMaterial(glow, patchLocalReceiver, parameters = {}) {
  const material = new THREE.MeshToonMaterial({ gradientMap: figureRamp, ...parameters });
  material.onBeforeCompile = shader => {
    shader.uniforms.figureNight = figureNight;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float figureNight;')
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
totalEmissiveRadiance = diffuseColor.rgb * (${glow.toFixed(3)} + 0.16 * figureNight)
  + vec3(0.09, 0.12, 0.24) * figureNight * step(normal.z, 0.38);`);
    patchLocalReceiver?.(shader);
  };
  material.userData.glow = glow;
  material.customProgramCacheKey = () => `germoglio-${glow}:${Boolean(patchLocalReceiver)}`;
  return material;
}

/** Draws a material on every other pixel: the ghost of a covered agent, so that both figures stay readable. */
export function screenDoor(material) {
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('void main() {',
      'void main() {\n  if (mod(floor(gl_FragCoord.x) + floor(gl_FragCoord.y), 2.0) < 1.0) discard;');
  };
  return material;
}

export const shade = (colour, share, towards) => new THREE.Color(colour).lerp(new THREE.Color(towards), share);

// Every figure shares these, so the game's crowd can draw each shape from one instanced mesh.
export const box = (width, height, depth, radius) => new RoundedBoxGeometry(width, height, depth, 2, Math.min(radius, width / 2.01, height / 2.01, depth / 2.01));
export const ball = radius => new THREE.SphereGeometry(radius, 16, 12);
export const capsule = (radius, length) => new THREE.CapsuleGeometry(radius, length, 4, 10);
const SHAPES = {
  body: ball(0.27), belly: ball(0.17), head: box(HEAD.width, HEAD.height, HEAD.depth, HEAD.radius),
  catEar: new THREE.ConeGeometry(0.13, 0.22, 4), bearEar: ball(0.12), bunnyEar: capsule(0.075, 0.24), frogEye: ball(0.14),
  tail: capsule(0.06, 0.22), tailTip: ball(0.072),
  arm: capsule(0.065, 0.13), paw: ball(0.07), leg: box(0.16, 0.2, 0.24, 0.07),
  capTop: box(0.56, 0.14, 0.5, 0.07), capBrim: box(0.4, 0.05, 0.24, 0.02),
  band: box(0.74, 0.06, 0.1, 0.02), cup: box(0.1, 0.24, 0.2, 0.05),
  scarf: box(0.52, 0.1, 0.46, 0.05), scarfEnd: box(0.12, 0.24, 0.07, 0.03)
};

/** @typedef {{ rotation?: [number, number, number], scale?: [number, number, number], casts?: boolean }} PartOptions */

/** A mesh on a joint: shape is the name of a shape every figure shares, or a geometry of the figure's own. */
export function part(joint, material, shape, x, y, z, /** @type {PartOptions} */ { rotation, scale, casts = true } = {}) {
  const mesh = new THREE.Mesh(typeof shape === 'string' ? SHAPES[shape] : shape, material);
  mesh.position.set(x, y, z);
  if (rotation) mesh.rotation.set(...rotation);
  if (scale) mesh.scale.set(...scale);
  mesh.castShadow = casts;
  mesh.receiveShadow = true;
  joint.add(mesh);
  return mesh;
}

export function joint(parent, name, x = 0, y = 0, z = 0) {
  const group = new THREE.Group();
  group.name = name;
  group.position.set(x, y, z);
  parent.add(group);
  return group;
}

const EARS = {
  cat(ear, { body, belly }, side) {
    part(ear, body, 'catEar', 0, 0.11, 0, { rotation: [0, Math.PI / 4, -side * 0.28], scale: [1.2, 1.3, 1.2] });
    part(ear, belly, 'catEar', 0, 0.12, 0.045, { rotation: [0, Math.PI / 4, -side * 0.28], scale: [0.7, 0.8, 0.7], casts: false });
  },
  bear(ear, { body, belly }) {
    part(ear, body, 'bearEar', 0, 0.04, 0, { scale: [1, 1, 0.7] });
    part(ear, belly, 'bearEar', 0, 0.05, 0.05, { scale: [0.6, 0.6, 0.4], casts: false });
  },
  bunny(ear, { body, belly }, side) {
    part(ear, body, 'bunnyEar', 0, 0.18, 0, { rotation: [0, 0, -side * 0.12] });
    part(ear, belly, 'bunnyEar', 0, 0.19, 0.035, { rotation: [0, 0, -side * 0.12], scale: [0.6, 0.75, 0.7], casts: false });
  },
  frog: (ear, { body }) => part(ear, body, 'frogEye', 0, 0.02, 0)
};
const EAR_AT = { cat: [0.22, 0.48, 0], bear: [0.25, 0.48, -0.02], bunny: [0.15, 0.48, -0.02], frog: [0.2, 0.48, 0.08] };

const GEAR = {
  none() {},
  cap(head, { dark }) { part(head, dark, 'capTop', 0, 0.53, 0); part(head, dark, 'capBrim', 0, 0.49, 0.3); },
  headphones(head, { gear }) {
    part(head, gear, 'band', 0, 0.54, 0);
    for (const side of [-1, 1]) part(head, gear, 'cup', side * 0.37, 0.25, 0);
  },
  glasses() {}, // frames round the eyes, which only the face layer can draw
  scarf(head, { dark }) { part(head, dark, 'scarf', 0, 0, 0); part(head, dark, 'scarfEnd', 0.14, -0.12, 0.24); }
};

/** Every figure that exists, so the face layer can find those of its scene. */
export const liveFigures = new Set();

/**
 * @param {Partial<import('../shared/agent-look.js').AgentLook>} look
 * @param {any} [patchLocalReceiver]
 * @param {{ seed?: string }} [options] seed tells two figures of the same look apart when they move
 * @returns facing +Z, feet at y 0, about 1.2 m tall; rotate arms and legs about x
 */
export function createGermoglio(look, patchLocalReceiver = undefined, { seed = '' } = {}) {
  const { species, colour, accessory } = lookOf(look);
  const tones = {
    body: new THREE.Color(colour), belly: shade(colour, 0.55, '#fff3df'), dark: shade(colour, 0.48, '#3a2440'),
    gear: new THREE.Color('#34384c')
  };
  const mats = Object.fromEntries(Object.entries(tones).map(([kind, color]) => [kind, figureMaterial(GLOW[kind], patchLocalReceiver, { color })]));

  const root = new THREE.Group();
  root.name = 'agent';
  root.userData.isCharacter = true;
  // Turns the body behind the heading, which the root takes at once.
  const spin = joint(root, 'spin');
  const torso = joint(spin, 'torso', 0, HIP_Y);
  const head = joint(torso, 'head', 0, NECK_Y - HIP_Y);
  part(torso, mats.body, 'body', 0, 0.2, 0, { scale: [1, 1.05, 0.9] });
  part(torso, mats.belly, 'belly', 0, 0.17, 0.12, { scale: [1, 1.1, 0.8], casts: false });
  const headPart = part(head, mats.body, 'head', 0, HEAD.centre, 0);
  const ears = [-1, 1].map((side, i) => {
    const [x, y, z] = EAR_AT[species];
    const ear = joint(head, `ear_${'lr'[i]}`, side * x, y, z);
    EARS[species](ear, mats, side);
    return ear;
  });
  let tail = null;
  if (species === 'cat') {
    tail = joint(torso, 'tail', 0, 0.14, -0.22);
    part(tail, mats.body, 'tail', 0, 0.1, -0.12, { rotation: [-0.8, 0, 0] });
    part(tail, mats.dark, 'tailTip', 0, 0.22, -0.23);
  }
  const arms = [-1, 1].map((side, i) => {
    const arm = joint(torso, `arm_${'lr'[i]}`, side * SHOULDER_X, SHOULDER_Y - HIP_Y);
    part(arm, mats.body, 'arm', side * 0.02, -0.1, 0, { rotation: [0, 0, side * 0.2], casts: false });
    part(arm, mats.belly, 'paw', side * 0.04, HAND_Y, 0, { casts: false });
    return arm;
  });
  const legs = [-1, 1].map((side, i) => {
    const leg = joint(spin, `leg_${'lr'[i]}`, side * LEG_X, HIP_Y);
    part(leg, mats.dark, 'leg', 0, -0.04, 0.03);
    return leg;
  });
  GEAR[accessory](head, mats);

  const figure = {
    root, spin, torso, head, arms, legs, tail, ears, mats, species, headPart, eyes: EYES,
    joints: [spin, torso, head, ...arms, ...legs, ...ears, ...(tail ? [tail] : [])],
    seed: fractionOf(`${species}:${colour}:${seed}`), temper: temperOf(seed), habit: habitOf(seed),
    face: { expr: 'open', hasGlasses: accessory === 'glasses' },
    dispose() {
      liveFigures.delete(figure);
      root.removeFromParent();
      for (const material of Object.values(mats)) material.dispose();
    }
  };
  liveFigures.add(figure);
  return figure;
}
