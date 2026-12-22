// What a player wins and wears on the figure's head, round and toon-lit like the figures themselves. The hat sits
// on the same place (hatAt) for every family.
import { Box3, Matrix4, SphereGeometry, Vector3 } from 'three';
import { GLOW, HEAD_TOP, figureMaterial, joint, part } from './germoglio.js';
import { ball, cone, tube } from './figure-families.js';

const COLOURS = { red: '#d95f59', cream: '#f4ede0', sky: '#5fc4ff', gold: '#f2b544', deepGold: '#b9822c', horn: '#ffe9b8', ember: '#ff9258' };
const DOME = new SphereGeometry(1, 20, 8, 0, 2 * Math.PI, 0, Math.PI / 2);
const CROWN_POINTS = 5;
const CROWN_GAP = 0.34; // the tilted camera draws the rim lower: with less, the crown looks set down on a hat

/** @type {[number, number, number, number, string][]} */
const MOTES = [[-0.46, 0.42, 0.12, 0.045, 'ember'], [-0.56, 0.74, -0.1, 0.035, 'gold'], [-0.44, 1.05, 0.05, 0.028, 'ember'],
  [0.54, 0.55, -0.05, 0.035, 'gold'], [0.44, 0.86, 0.14, 0.045, 'ember'], [0.54, 1.14, 0, 0.028, 'gold']];
const toRoot = new Matrix4();
const materials = new Map(); // shared by every figure, for as long as the page lives
function material(name) {
  if (!materials.has(name)) materials.set(name, figureMaterial(GLOW.body, undefined, { color: COLOURS[name] }));
  return materials.get(name);
}

// Each draws on the head round the point (y, z) and returns the part that rests on the head, which carries the item's name.
const HEADWEAR = {
  stripedBeanie(head, top, behind) {
    const y = top - 0.02, z = behind - 0.04; // pushed back, clear of the eyes
    // The bands end where the dome is as wide as they are: a wider one would show a flat rim from above, like a cake's.
    part(head, material('red'), DOME, 0, y, z, { scale: [0.3, 0.255, 0.3] });
    tube(head, material('cream'), 0.241, 0.277, 0.05, 0, y + 0.13, z);
    ball(head, material('cream'), 0.095, 0, y + 0.29, z);
    return tube(head, material('cream'), 0.303, 0.303, 0.08, 0, y, z);
  },
  paperPartyHat(head, y, z) {
    tube(head, material('sky'), 0.125, 0.165, 0.07, 0.035, y + 0.09, z, { rotation: [0, 0, -0.18] });
    ball(head, material('red'), 0.06, 0.085, y + 0.35, z);
    return cone(head, material('cream'), 0.19, 0.34, 0.05, y + 0.17, z, { rotation: [0, 0, -0.18] });
  },
  unicornHorn(head, y, z) {
    const tilt = 0.35, at = /** @returns {[number, number, number]} */ along => [0, y + 0.2 + along * Math.cos(tilt), z + 0.14 + along * Math.sin(tilt)];
    for (const [along, radius] of [[-0.11, 0.077], [-0.01, 0.055], [0.08, 0.036]]) tube(head, material('gold'), radius * 0.9, radius, 0.03, ...at(along), { rotation: [tilt, 0, 0] });
    return cone(head, material('horn'), 0.095, 0.44, ...at(0), { rotation: [tilt, 0, 0] });
  }
};

/** Puts a won item on a figure's head, in place of what grows there (its hat, antenna or sprout). */
export function wearOnHead({ head, hatAt, underHat }, item) {
  if (!item) return;
  for (const part of underHat) part.removeFromParent();
  HEADWEAR[item](head, hatAt.y, hatAt.z).name = item;
}

/** The champion team's crown. It is a rank, not something worn, so it floats over whatever the figure has on its head. */
export function floatCrown(agent) {
  const { root, head, hatAt } = agent, centre = new Vector3(0, HEAD_TOP / 2, hatAt.z);
  const crown = joint(root, 'floatingCrown');
  tube(crown, material('gold'), 0.2, 0.18, 0.1, 0, 0.05, 0).name = 'crown';
  tube(crown, material('deepGold'), 0.15, 0.15, 0.02, 0, 0.1, 0); // the hollow inside
  for (let i = 0; i < CROWN_POINTS; i++) {
    const turn = i * 2 * Math.PI / CROWN_POINTS;
    cone(crown, material('gold'), 0.06, 0.12, Math.sin(turn) * 0.165, 0.15, Math.cos(turn) * 0.165);
  }
  const base = head.localToWorld(centre.clone()).y; // brings the parents' matrices up to date, which the box reads
  agent.crown = { joint: crown, centre, lift: new Box3().setFromObject(head, true).max.y - base + CROWN_GAP };
  placeCrown(agent);
}

/** Keeps the crown level and straight above the head, however the pose tilts the head. */
export function placeCrown({ root, head, crown }) {
  if (!crown) return;
  head.updateWorldMatrix(true, false);
  crown.joint.position.copy(crown.centre).applyMatrix4(head.matrixWorld).applyMatrix4(toRoot.copy(root.matrixWorld).invert());
  crown.joint.position.y += crown.lift;
}

/** Sparks in the air at both sides of a figure. */
export function addEmberMotes(root) {
  for (const [x, y, z, radius, colour] of MOTES) ball(root, material(colour), radius, x, y, z, { casts: false });
}
