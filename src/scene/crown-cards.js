import * as THREE from 'three';
import { VIEW_FROM } from '../viewer/camera-rig.js';

const TREE_CLUMPS = [5, 8];
const CLUMP_ATTEMPTS = 140;
const HOLE_COUNT = [3, 4];
const TRUNK_CLEARANCE = -1.75; // crown-local height below which cards leave the trunk bare
const SKIRT_CLUMPS = 2; // low clumps that come down over the top of the trunk
const NO_CLEARANCE = -9;
const BACK_FACING = -0.15; // clump normals this turned from the camera are hidden by the core
const RIM_FACING = 0.45;
const NESTED = 0.85; // a point deeper than this inside another clump is a gap between clumps
const UVS = [[0, 0], [1, 0], [1, 1], [0, 1]];
// Near black-blue in the gaps, cool dark, mid, light and the warm sunlit top.
export const LEAF_COLORS = {
  leaf_gap: '#17283a', leaf_dark: '#35594a', leaf: '#4d7d55', leaf_light: '#86b05e', leaf_sun: '#c4d75a'
};
const BAND_NAMES = Object.keys(LEAF_COLORS);
const BAND_STEPS = [-0.6, 0.1, 0.45, 0.78]; // clump-local light score where each next band starts

const RIGHT = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), VIEW_FROM).normalize();
const UP = new THREE.Vector3().crossVectors(VIEW_FROM, RIGHT).normalize();
// The key light as the reference lights its crowns: from the upper left of the screen.
const KEY = RIGHT.clone().multiplyScalar(-0.6).addScaledVector(UP, 0.8).addScaledVector(VIEW_FROM, 0.3).normalize();

function seeded(text) {
  let seed = 2166136261;
  for (const ch of String(text)) seed = Math.imul(seed ^ ch.charCodeAt(0), 16777619);
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomDirection(random) {
  const y = 2 * random() - 1, angle = 2 * Math.PI * random(), ring = Math.sqrt(1 - y * y);
  return new THREE.Vector3(ring * Math.cos(angle), y, ring * Math.sin(angle));
}

const between = (random, range) => range[0] + Math.floor(random() * (range[1] - range[0] + 1));

/**
 * Holes through the whole crown, as discs in the screen plane around the crown centre (world metres).
 * Cards inside them are left out and the core is cut there, so the ground shows through.
 * @param {{ centre: number[], radii: number[] }} crown
 * @param {string | number} seed
 * @returns {{ x: number, y: number, radius: number }[]}
 */
export function crownHoles({ radii }, seed) {
  const random = seeded(`${seed}:holes`);
  const mean = (radii[0] + radii[1] + radii[2]) / 3;
  return Array.from({ length: between(random, HOLE_COUNT) }, () => {
    const angle = 2 * Math.PI * random(), reach = (0.15 + 0.4 * random()) * mean;
    return { x: Math.cos(angle) * reach, y: Math.sin(angle) * reach, radius: (0.14 + 0.1 * random()) * mean };
  });
}

/** Whether a world point falls inside one of the holes of a crown, the holes grown by a factor. */
export function inCrownHole(holes, centre, [x, y, z], grow = 1) {
  const d = new THREE.Vector3(x - centre[0], y - centre[1], z - centre[2]);
  const sx = d.dot(RIGHT), sy = d.dot(UP);
  return holes.some(hole => Math.hypot(sx - hole.x, sy - hole.y) < hole.radius * grow);
}

/**
 * Leaf cards for one crown: distinct round clumps, each lit on its sun side and dark between clumps, uneven
 * density, holes through the crown and a rim of small leaflets. Everything comes from the seed, so every tree
 * differs and every load matches.
 * @param {{ centre: number[], radii: number[] }} crown world centre and radii of the crown's ellipsoid
 * @param {string | number} seed
 * @param {{ clumps?: number[], hasTrunk?: boolean, hasHoles?: boolean }} [options] clump count range
 * @returns {{ at: number[], pivot: number[], width: number, height: number, roll: number, band: number, uvOffset: number[] }[]}
 */
export function crownCards(crown, seed, { clumps = TREE_CLUMPS, hasTrunk = true, hasHoles = true } = {}) {
  const { centre, radii } = crown;
  const random = seeded(seed);
  const meanRadius = (radii[0] + radii[1] + radii[2]) / 3;
  const holes = hasHoles ? crownHoles(crown, seed) : [];
  const blobs = Array.from({ length: between(random, clumps) }, () => {
    const direction = randomDirection(random);
    const at = direction.multiplyScalar(0.25 + 0.4 * random());
    at.y = at.y * 0.8 + 0.12;
    return { at, radius: 0.4 + 0.15 * random() };
  });
  if (hasTrunk) {
    // Two low clumps on uneven sides reach down over the trunk's top, so the crown does not float on a stick.
    const start = 2 * Math.PI * random();
    for (let i = 0; i < SKIRT_CLUMPS; i++) {
      const angle = start + i * (1.6 + 1.6 * random()), reach = 0.3 + 0.35 * random();
      blobs[i].at.set(Math.cos(angle) * reach, -0.7 - 0.15 * random(), Math.sin(angle) * reach);
      blobs[i].radius = 0.45 + 0.1 * random();
    }
  }
  const phase = [random() * 6.28, random() * 6.28];
  const cards = [], local = new THREE.Vector3(), world = new THREE.Vector3(), normal = new THREE.Vector3(), pivot = new THREE.Vector3();
  const clearance = hasTrunk ? TRUNK_CLEARANCE : NO_CLEARANCE;
  for (const blob of blobs) {
    pivot.set(centre[0] + blob.at.x * radii[0], centre[1] + blob.at.y * radii[1], centre[2] + blob.at.z * radii[2]);
    for (let attempt = 0; attempt < CLUMP_ATTEMPTS * blob.radius * blob.radius * 7; attempt++) {
      normal.copy(randomDirection(random));
      const facing = normal.dot(VIEW_FROM);
      if (facing < BACK_FACING) continue;
      local.copy(blob.at).addScaledVector(normal, blob.radius * (0.96 + 0.1 * random()));
      if (local.y < clearance) continue;
      if (blobs.some(other => other !== blob && local.distanceTo(other.at) < other.radius * NESTED)) continue;
      world.set(centre[0] + local.x * radii[0], centre[1] + local.y * radii[1], centre[2] + local.z * radii[2]);
      if (inCrownHole(holes, centre, world.toArray())) continue;
      const isRim = facing < RIM_FACING;
      // Smooth low-frequency noise thins the middle of the crown; the rim always frays.
      const density = 0.7 + 0.25 * Math.sin(local.x * 4.1 + phase[0]) + 0.2 * Math.sin(local.y * 3.3 + local.z * 2.7 + phase[1]);
      if (!isRim && random() > density + 0.15) continue;
      const isLeaflet = isRim && random() < 0.8;
      const size = meanRadius * (isLeaflet ? 0.09 + 0.07 * random() : 0.26 + 0.22 * random());
      // Light score on the clump's own sphere: warm tops on the sun side, dark underneath and between clumps.
      const score = normal.dot(KEY) + (random() - 0.5) * 0.22 + 0.15 * blob.at.y;
      const band = BAND_STEPS.filter(step => score > step).length;
      cards.push({
        at: world.toArray(), pivot: pivot.toArray(), width: size, height: size * (0.75 + 0.4 * random()), roll: 2 * Math.PI * random(), band,
        uvOffset: [(random() - 0.5) * 0.2, (random() - 0.5) * 0.2]
      });
    }
  }
  return cards;
}

/**
 * The cards as one indexed geometry of camera-facing quads, sorted by band so each band is one colour run.
 * Normals point away from the card's clump centre (the smooth sphere the cards are lit with); uv holds the
 * card's own corner in 0..1, to be fitted into the atlas by leafCardUvs.
 * @param {ReturnType<typeof crownCards>} cards
 * @returns {{ geometry: THREE.BufferGeometry, runs: { count: number, name: string }[] }}
 */
export function crownCardGeometry(cards) {
  const sorted = [...cards].sort((a, b) => a.band - b.band);
  const positions = [], normals = [], uvs = [], index = [];
  const corner = new THREE.Vector3(), pivot = new THREE.Vector3();
  for (const { at, pivot: pivotAt, width, height, roll, uvOffset } of sorted) {
    const cos = Math.cos(roll), sin = Math.sin(roll), base = positions.length / 3;
    pivot.fromArray(pivotAt);
    for (const [u, v] of UVS) {
      const x = (u - 0.5) * width, y = (v - 0.5) * height;
      corner.fromArray(at).addScaledVector(RIGHT, cos * x - sin * y).addScaledVector(UP, sin * x + cos * y);
      positions.push(corner.x, corner.y, corner.z);
      normals.push(...corner.clone().sub(pivot).normalize().toArray());
      uvs.push(u + uvOffset[0], v + uvOffset[1]);
    }
    index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(index);
  const runs = BAND_NAMES.map((name, band) => ({ name, count: 4 * sorted.filter(card => card.band === band).length }));
  return { geometry, runs };
}
