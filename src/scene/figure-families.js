// The four kinds of figure a player can pick, built to the contract of createGermoglio (spin, torso, head, arms, legs,
// ears, tail, face) so the poses, the face layer, the hats and the crowd treat them alike. The shapes, offsets,
// rotations and colours are in metres; where a figure has a height of its own (hip, neck, shoulder) it carries it
// (`hip`).
//   Macchinetta  a round shell with a light screen for a face, side knobs, an off-centre antenna; on legs, or on a gliding base
//   Lumi         a round white helmet with two side pods and an antenna (bead, leaf, twin or loop), on a small body
//   Cappelli     a spirit with a face, a hood and a cape, and a hat of its own (felt, beret, bobble or sprout)
// Germoglio keeps its species, each in its own colour and with its own sprout on its head. What hangs (the antenna, the hat's tip, the cape) is a joint the poses swing: the ears and the tail.
import * as THREE from 'three';
import { fractionOf } from '../shared/agent-gait.js';
import { COLOURS, VARIANTS } from '../shared/agent-look.js';
import { habitOf, temperOf } from '../shared/agent-temper.js';
import { CAPSULE_SHAPES, SCREEN_SHAPES } from './figure-eyes.js';
import { GLOW, HEAD_TOP, box, capsule, createGermoglio, figureMaterial, joint, liveFigures, part, shade } from './germoglio.js';

// Shapes shared by every figure of every family, so a crowd draws each from one instanced mesh whatever the figure.
const UNIT_CONE = new THREE.ConeGeometry(1, 1, 16);
const SIMPLE = { cylinders: new Map(), boxes: new Map(), toruses: new Map(), capsules: new Map() };
const memo = (cache, key, make) => { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); };
const SCREEN = box(0.6, 0.46, 0.07, 0.17); // as thick as it is wide in its corners: a slab with soft edges
const CAPE = new THREE.CylinderGeometry(0.14, 0.34, 0.4, 16, 1, true, Math.PI * 0.3, Math.PI * 1.4);
const TAPER_STEPS = 10; // a cylinder's taper is kept to a tenth, so that near ones share a shape

/** @typedef {[number, number, number]} Triple @typedef {{ rotation?: Triple, scale?: Triple, casts?: boolean }} Options */
// The Germoglio's body is a ball of 0.27: every ball of every family is that, scaled.
const BALL_RADIUS = 0.27;
export const ball = (on, material, radius, x, y, z, /** @type {Options} */ { scale = [1, 1, 1], ...options } = {}) =>
  part(on, material, 'body', x, y, z, { ...options, scale: /** @type {Triple} */ (scale.map(k => k * radius / BALL_RADIUS)) });
// So is every rounded box of the Macchinette: the Germoglio's head, scaled (its corners come out within a centimetre).
const HEAD_SIZE = [0.68, 0.56, 0.56];
const shell = (on, material, width, height, depth, x, y, z) => part(on, material, 'head', x, y, z, { scale: [width / HEAD_SIZE[0], height / HEAD_SIZE[1], depth / HEAD_SIZE[2]] });
export const cone = (on, material, radius, height, x, y, z, /** @type {Options} */ options = {}) => part(on, material, UNIT_CONE, x, y, z, { ...options, scale: [radius, height, radius] });
const slab = (on, material, width, height, depth, radius, x, y, z, /** @type {Options} */ options = {}) =>
  part(on, material, memo(SIMPLE.boxes, [width, height, depth, radius].join(), () => box(width, height, depth, radius)), x, y, z, options);
export function tube(on, material, top, bottom, height, x, y, z, /** @type {Options} */ options = {}) {
  const taper = Math.round(top / bottom * TAPER_STEPS) / TAPER_STEPS;
  return part(on, material, memo(SIMPLE.cylinders, taper, () => new THREE.CylinderGeometry(taper, 1, 1, 18)), x, y, z, { ...options, scale: [bottom, height, bottom] });
}
const ring = (on, material, radius, x, y, z) => part(on, material, memo(SIMPLE.toruses, 'ring', () => new THREE.TorusGeometry(1, 1 / 3, 8, 16)), x, y, z, { scale: [radius, radius, radius] }); // a tube a third of its radius
const [CORAL, SKY, HONEY, MINT, LILAC, ROSE] = COLOURS;
const WHITE = '#ffffff', CREAM = '#f4ede0', STEM = '#6f9c58', LEAF = '#8fd17f', STEEL = '#8a8fa8';

// The base colour of each variant, and what sets it apart.
const LOOKS = {
  germoglio: { cat: { colour: CORAL }, bear: { colour: HONEY }, bunny: { colour: LILAC }, frog: { colour: MINT } },
  macchinette: { sky: { colour: SKY }, mint: { colour: MINT }, coral: { colour: CORAL }, lilac: { colour: LILAC }, honey: { colour: HONEY, glide: true }, rose: { colour: ROSE, glide: true } },
  lumi: { pearl: { colour: SKY, antenna: 'bead' }, leaf: { colour: MINT, antenna: 'leaf' }, double: { colour: ROSE, antenna: 'twin' }, ring: { colour: HONEY, antenna: 'loop' } },
  cappelli: { moss: { colour: MINT, hat: 'felt' }, ember: { colour: CORAL, hat: 'beret' }, tide: { colour: SKY, hat: 'bobble' }, plum: { colour: LILAC, hat: 'sprout' } }
};
/** The colour of a variant, for the picker's name tags and anything that tints by it. */
export const variantColour = (family, variant) => LOOKS[family]?.[variant]?.colour;

// How each family's eyes sit on its head, in the head's space (see figure-eyes.js).
const GERMOGLIO_INK = '#33202e';
const EYES = {
  macchinette: { surface: { type: 'rounded', centre: [0, 0.27, 0.255], half: [0.3, 0.23, 0.035], radius: 0.0348 }, row: 0.27, apart: 0.13, ink: '#3a3550', units: [2, 2], shapes: SCREEN_SHAPES, working: 'glyph' },
  lumi: { surface: { type: 'ellipsoid', centre: [0, 0.26, 0], radii: [0.378, 0.3168, 0.3384] }, row: 0.29, apart: 0.136, ink: GERMOGLIO_INK, units: [1, 2], shapes: CAPSULE_SHAPES, working: 'dot' },
  // The face: brown eyes with two catchlights, a small mouth and two cheeks, which lie on the face, not past its edge.
  cappelli: {
    surface: { type: 'ellipsoid', centre: [0, 0.22, 0], radii: [0.2916, 0.2592, 0.27] }, row: 0.31, apart: 0.167, ink: '#4a2c2a', units: [1, 2], shapes: CAPSULE_SHAPES, working: 'dot', hasTwinShine: true,
    decals: [{ name: 'cheek', x: -0.2, y: 0.215, units: [1.5, 0.5], colour: '#f2798a' }, { name: 'cheek', x: 0.2, y: 0.215, units: [1.5, 0.5], colour: '#f2798a' },
      { name: 'mouth', x: 0, y: 0.165, units: [2, 1], colour: '#4a2c2a' }]
  }
};

/** The skeleton all three share: hips carry the torso, the head and the arms; legs hang from the spin joint. */
function skeleton({ hip, head, shoulder, shoulderX, legX }) {
  const root = new THREE.Group();
  root.name = 'agent';
  root.userData.isCharacter = true;
  const spin = joint(root, 'spin');
  const torso = joint(spin, 'torso', 0, hip);
  return {
    root, spin, torso, hip, head: joint(torso, 'head', 0, head - hip),
    arms: [-1, 1].map((side, i) => joint(torso, `arm_${'lr'[i]}`, side * shoulderX, shoulder - hip)),
    legs: [-1, 1].map((side, i) => joint(spin, `leg_${'lr'[i]}`, side * legX, hip))
  };
}

const limb = (arm, material, side, scale, rotation) => part(arm, material, 'arm', side * 0.02, -0.1, 0, { scale, rotation: [0, 0, side * rotation], casts: false });
const legBox = (leg, material, width, height, depth, y) => part(leg, material, 'leg', 0, y, 0.03, { scale: [width / 0.16, height / 0.2, depth / 0.24] });

function macchinette(skel, mats, { glide }) {
  const { torso, head, arms, legs, spin } = skel;
  shell(torso, mats.body, 0.46, 0.42, 0.36, 0, 0.2, 0);
  part(torso, mats.panel, SCREEN, 0, 0.2, 0.18, { scale: [0.4, 0.326, 0.714], casts: false }); // the screen's shape, smaller
  shell(head, mats.body, 0.68, 0.54, 0.54, 0, 0.27, 0);
  const screen = part(head, mats.screen, SCREEN, 0, 0.27, 0.255, { casts: false });
  for (const side of [-1, 1]) tube(head, mats.dark, 0.09, 0.09, 0.06, side * 0.35, 0.27, 0, { rotation: [0, 0, Math.PI / 2] });
  const stem = joint(head, 'ear_l', 0.14, 0.52, 0);
  tube(stem, mats.dark, 0.02, 0.02, 0.15, 0, 0.07, 0);
  ball(stem, mats.panel, 0.07, 0, 0.17, 0);
  arms.forEach((arm, i) => limb(arm, mats.dark, i ? 1 : -1, [0.846, 0.923, 0.846], 0.3));
  if (glide) tube(spin, mats.dark, 0.27, 0.32, 0.12, 0, 0.06, 0);
  else for (const leg of legs) legBox(leg, mats.dark, 0.15, 0.17, 0.22, -0.06);
  return { ears: [stem], underHat: [stem], tail: null, headPart: screen, hatAt: new THREE.Vector3(0, 0.54, 0) };
}

function lumi(skel, mats, { antenna }) {
  const { torso, head, arms, legs } = skel;
  ball(torso, mats.body, 0.26, 0, 0.22, 0, { scale: [1, 1.2, 0.92] });
  tube(torso, mats.accent, 0.205, 0.235, 0.09, 0, 0.4, 0);
  const helmet = ball(head, mats.body, 0.36, 0, 0.26, 0, { scale: [1.05, 0.88, 0.94] });
  for (const side of [-1, 1]) tube(head, mats.accent, 0.1, 0.1, 0.07, side * 0.37, 0.24, 0, { rotation: [0, 0, Math.PI / 2] });
  const stem = joint(head, 'ear_l', 0, 0.56, 0);
  if (antenna === 'leaf') {
    tube(stem, mats.stem, 0.022, 0.022, 0.14, 0, 0.06, 0);
    ball(stem, mats.leaf, 0.1, 0.07, 0.15, 0, { scale: [1.2, 0.35, 0.8], rotation: [0, 0, 0.5] });
  } else if (antenna === 'twin') {
    for (const side of [-1, 1]) {
      tube(stem, mats.accent, 0.02, 0.02, 0.16, side * 0.07, 0.06, 0, { rotation: [0, 0, -side * 0.5] });
      ball(stem, mats.accent, 0.055, side * 0.12, 0.15, 0);
    }
  } else if (antenna === 'loop') ring(stem, mats.accent, 0.09, 0, 0.12, 0);
  else {
    tube(stem, mats.steel, 0.022, 0.022, 0.16, 0, 0.07, 0);
    ball(stem, mats.accent, 0.08, 0, 0.18, 0);
  }
  arms.forEach((arm, i) => limb(arm, mats.accent, i ? 1 : -1, [0.846, 0.96, 0.846], 0.3));
  for (const leg of legs) legBox(leg, mats.legs, 0.14, 0.14, 0.22, -0.06);
  return { ears: [stem], underHat: [stem], tail: null, headPart: helmet, hatAt: new THREE.Vector3(0, 0.54, 0) };
}

// The hats of the Cappelli, on the head joint. A hat's hanging tip is a joint of its own, which the poses swing like an ear.
const HATS = {
  felt(head, mats, put) {
    put(tube(head, mats.accent, 0.35, 0.37, 0.05, 0, 0.5, -0.07, { rotation: [-0.24, 0, 0] }));
    put(tube(head, mats.accent, 0.15, 0.24, 0.2, 0, 0.6, -0.09, { rotation: [-0.24, 0, 0] }));
    const tip = joint(head, 'ear_l', 0, 0.69, -0.11);
    cone(tip, mats.accent, 0.17, 0.2, 0, 0.08, -0.03, { rotation: [-0.5, 0, 0] });
    put(tube(head, mats.dark, 0.242, 0.248, 0.06, 0, 0.53, -0.08, { rotation: [-0.24, 0, 0] }));
    return [tip];
  },
  beret(head, mats, put) {
    put(ball(head, mats.accent, 0.33, 0.05, 0.52, -0.09, { scale: [1.08, 0.36, 1.05], rotation: [0, 0, -0.22] }));
    put(ball(head, mats.dark, 0.045, 0.08, 0.65, -0.04));
    return [];
  },
  bobble(head, mats, put) {
    put(ball(head, mats.accent, 0.29, 0, 0.45, -0.08, { scale: [1.04, 0.78, 1.02] }));
    put(tube(head, mats.cream, 0.29, 0.29, 0.08, 0, 0.46, -0.06, { rotation: [-0.2, 0, 0] }));
    const pom = joint(head, 'ear_l', 0, 0.62, -0.05);
    ball(pom, mats.cream, 0.11, 0, 0.06, 0);
    return [pom];
  },
  sprout(head, mats, put) {
    put(slab(head, mats.accent, 0.48, 0.24, 0.44, 0.12, 0, 0.52, -0.09));
    const leaf = joint(head, 'ear_l', 0, 0.62, 0);
    tube(leaf, mats.stem, 0.022, 0.022, 0.12, 0, 0.05, 0);
    ball(leaf, mats.leaf, 0.11, 0.08, 0.12, 0, { scale: [1.2, 0.35, 0.8], rotation: [0, 0, 0.45] });
    return [leaf];
  }
};

function cappelli(skel, mats, { hat }) {
  const { torso, head, arms, legs } = skel;
  part(torso, mats.shirt, memo(SIMPLE.capsules, 'shirt', () => capsule(0.16, 0.14)), 0, 0.2, 0);
  const face = ball(head, mats.skin, 0.27, 0, 0.22, 0, { scale: [1.08, 0.96, 1] });
  ball(head, mats.dark, 0.285, 0, 0.25, -0.05, { scale: [1.1, 0.98, 1] });
  const tail = joint(torso, 'tail', 0, 0.42, 0); // the cape: it lags the body and trails as it walks
  part(tail, mats.cape, CAPE, 0, -0.18, -0.02);
  tube(tail, mats.accent, 0.16, 0.19, 0.09, 0, 0.01, 0);
  const underHat = [];
  const ears = HATS[hat](head, mats, mesh => underHat.push(mesh));
  underHat.push(...ears);
  arms.forEach((arm, i) => {
    const side = i ? 1 : -1;
    part(arm, mats.sleeve, 'arm', side * 0.03, -0.1, 0, { scale: [0.846, 0.96, 0.846], rotation: [0, 0, side * 0.35], casts: false });
    ball(arm, mats.skin, 0.055, side * 0.07, -0.21, 0, { casts: false });
  });
  for (const leg of legs) legBox(leg, mats.legs, 0.13, 0.22, 0.2, -0.1);
  return { ears, underHat, tail, headPart: face, hatAt: new THREE.Vector3(0, 0.47, -0.02) };
}

// What grows on the head of each Germoglio, from the top of its head: a tulip, a daisy, a clover and a water lily.
const SPROUTS = {
  cat(on, { stem, petal }) {
    tube(on, stem, 0.022, 0.022, 0.18, 0, 0.08, 0);
    ball(on, stem, 0.06, 0.06, 0.06, 0, { scale: [1.2, 0.4, 0.7], rotation: [0, 0, 0.6] });
    ball(on, petal, 0.08, 0, 0.2, 0);
    for (const turn of [0, 1, 2]) cone(on, petal, 0.05, 0.1, Math.sin(turn * 2.1) * 0.045, 0.27, Math.cos(turn * 2.1) * 0.045);
  },
  bear(on, { stem, petal, core }) {
    tube(on, stem, 0.022, 0.022, 0.1, 0, 0.04, 0);
    const flower = joint(on, 'flower', 0, 0.13, 0);
    flower.rotation.x = 0.75; // it faces whoever looks from above
    petals(flower, petal, 5, 0.062, 0.09);
    ball(flower, core, 0.06, 0, 0.02, 0, { scale: [1, 0.7, 1] });
  },
  bunny(on, { stem, leaf }) {
    tube(on, stem, 0.022, 0.022, 0.1, 0, 0.03, 0.12);
    const clover = joint(on, 'clover', 0, 0.1, 0.13); // before the ears, which would hide it
    clover.rotation.x = 0.85;
    petals(clover, leaf, 4, 0.06, 0.08);
    ball(clover, stem, 0.028, 0, 0.02, 0);
  },
  frog(on, { stem, petal, core }) {
    tube(on, stem, 0.2, 0.2, 0.03, 0, 0.04, 0);
    const lily = joint(on, 'lily', 0, 0.08, 0);
    petals(lily, petal, 6, 0.055, 0.075, 0.6);
    ball(lily, core, 0.05, 0, 0.03, 0);
  }
};
const SPROUT_COLOURS = { cat: { stem: STEM, petal: HONEY }, bear: { stem: STEM, petal: CREAM, core: CORAL }, bunny: { stem: STEM, leaf: LEAF }, frog: { stem: STEM, petal: ROSE, core: CREAM } };

/** Flat petals in a ring, raised at the tips by `cup` radians. */
function petals(on, material, count, radius, reach, cup = 0) {
  for (let i = 0; i < count; i++) {
    const petal = joint(on, 'petal');
    petal.rotation.y = Math.PI / 2 + i * 2 * Math.PI / count;
    ball(petal, material, radius, reach, 0, 0, { scale: [1.2, 0.45, 0.95], rotation: [0, 0, cup] });
  }
}

function germoglio(species, form, patchLocalReceiver, seed) {
  const colour = form ?? LOOKS.germoglio[species].colour;
  const figure = createGermoglio({ species, colour }, patchLocalReceiver, { seed });
  const mats = Object.fromEntries(Object.entries(SPROUT_COLOURS[species]).map(([kind, color]) => [kind, figureMaterial(GLOW.body, patchLocalReceiver, { color })]));
  const sprout = joint(figure.head, 'sprout', 0, HEAD_TOP, 0);
  SPROUTS[species](sprout, mats);
  Object.assign(figure.mats, mats);
  figure.ears.push(sprout); // it swings with them
  figure.joints.push(sprout);
  return Object.assign(figure, { family: 'germoglio', underHat: [sprout], nameColour: colour, hatAt: new THREE.Vector3(0, HEAD_TOP, 0) });
}

const BUILDERS = { macchinette, lumi, cappelli };
const SKELETONS = { macchinette: { hip: 0.14, head: 0.6, shoulder: 0.44, shoulderX: 0.27, legX: 0.1 }, lumi: { hip: 0.12, head: 0.6, shoulder: 0.46, shoulderX: 0.27, legX: 0.1 },
  cappelli: { hip: 0.2, head: 0.64, shoulder: 0.56, shoulderX: 0.2, legX: 0.1 } };
// How hard what hangs swings, and the gait of its walk: a species'.
const MOVES = { macchinette: { species: 'bear', earGain: 1.2 }, lumi: { species: 'cat', earGain: 1.2 }, cappelli: { species: 'cat', earGain: 1 } };
const GLIDE = { species: 'glide', earGain: 1.2 };

/** Colours of a family's parts, from the variant's colour or the form the agent wears (which tints the whole figure). */
function paletteOf(family, colour, form) {
  const c = form ?? colour;
  if (family === 'macchinette') return { body: c, dark: shade(c, 0.4, '#2c2a3e'), panel: shade(c, 0.5, WHITE), screen: '#f3ebdc' };
  if (family === 'lumi') {
    const accent = form ? shade(form, 0.45, WHITE) : colour;
    return { body: form ?? shade(colour, 0.62, CREAM), accent, legs: '#59607f', stem: STEM, leaf: LEAF, steel: STEEL };
  }
  const dark = shade(c, 0.45, '#2a2440');
  return { skin: '#f6dcc0', shirt: '#e9e2d0', dark, sleeve: dark, accent: c, cape: c, legs: '#4a4560', cream: CREAM, stem: STEM, leaf: LEAF };
}

/**
 * A figure of one family, as the game draws it.
 * @param {{ family: string, species: string }} model species is the Germoglio's species, or the variant of the other families
 * @param {{ colour?: string, seed?: string }} options colour replaces the variant's own (a form worn from the drops)
 * @param {any} [patchLocalReceiver]
 * @returns the rig of createGermoglio, plus family, nameColour, hip (the height of its hips), hatAt (where a worn hat sits on the head)
 *   and underHat: what a worn hat would be pushed through, which the game takes off
 */
export function createFamilyFigure({ family, species }, { colour = undefined, seed = '' }, patchLocalReceiver = undefined) {
  if (family === 'germoglio') return germoglio(species, colour, patchLocalReceiver, seed);
  const variant = species, look = LOOKS[family]?.[variant];
  if (!VARIANTS[family]?.includes(variant) || !look) throw new RangeError(`no ${family} variant ${variant}`);
  const palette = paletteOf(family, look.colour, colour);
  const mats = Object.fromEntries(Object.entries(palette).map(([kind, color]) => [kind, figureMaterial(GLOW.body, patchLocalReceiver, { color, side: kind === 'cape' ? THREE.DoubleSide : THREE.FrontSide })]));
  const skel = skeleton(SKELETONS[family]);
  const built = BUILDERS[family](skel, mats, look);
  const { species: gait, earGain } = look.glide ? GLIDE : MOVES[family];
  const { root, spin, torso, head, arms, legs, hip } = skel;
  const { ears, tail, headPart, hatAt, underHat } = built;
  const nameColour = colour ?? look.colour;

  const figure = {
    family, root, spin, torso, head, arms, legs, tail, ears, mats, species: gait, earGain, underHat, nameColour, hip, hatAt, headPart,
    eyes: EYES[family],
    joints: [spin, torso, head, ...arms, ...legs, ...ears, ...(tail ? [tail] : [])],
    seed: fractionOf(`${family}:${variant}:${seed}`), temper: temperOf(seed), habit: habitOf(seed),
    face: { expr: 'open', hasGlasses: false },
    dispose() {
      liveFigures.delete(figure);
      root.removeFromParent();
      for (const material of Object.values(mats)) material.dispose();
    }
  };
  liveFigures.add(figure);
  return figure;
}
