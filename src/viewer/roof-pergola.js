// The timber frame is in tools/blender/roof_props.py. Everything tied to it uses the same placement.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { PERGOLA_FRAME } from '../scene/roof-props.js';
import { crownCardGeometry, crownCards, LEAF_COLORS } from '../scene/crown-cards.js';
import { createLeafCardMaterial, isOpaqueLeafUv, leafCardUvs } from '../scene/roof-leaf-cards.js';
import { addWorldPosition } from '../scene/toon.js';
import { VIEW_FROM } from './camera-rig.js';
import { createPergolaShade } from './roof-pergola-shade.js';

const POST_HALF = 0.2;
const BEAM_HALF_WIDTH = 0.21;
const BEAM_OVERHANG = 0.5;
const LEAF_OVERHANG = 0.35; // Across both axes this stays within half a metre at the corner.
const BEAM_TOP = PERGOLA_FRAME.beamY + 0.48;
const RAFTER_TOP = PERGOLA_FRAME.beamY + 0.8;
const RAFTER_COUNT = 6;
const RAFTER_INSET = 0.2;
const FIRST_RAFTER = -PERGOLA_FRAME.depth / 2 + RAFTER_INSET;
const BAY_WIDTH = -2 * FIRST_RAFTER / (RAFTER_COUNT - 1);
// A gap on the sunward side of the near sofa lets the midday dapple reach the lounge.
const CANOPY_GAPS = [
  { x: 1.63, z: 3.66, radiusX: 0.97, radiusZ: 1.22 },
  // Irregular breaks on the inside of the far beam show the oak and the garlands below.
  { x: 3.70, z: -3.1, radiusX: 1.14, radiusZ: 1.39 },
  { x: 3.59, z: 1.19, radiusX: 1.06, radiusZ: 1.57 }
];
// Openings between shoots also have to hold through the depth of a clump in the game view.
const GARLAND_GAPS = [
  { x: -1.6, z: -3.50, radiusX: 2.42, radiusZ: 0.49 },
  { x: 0.0, z: 0.76, radiusX: 2.75, radiusZ: 0.49 },
  { x: -2.05, z: 5.07, radiusX: 1.40, radiusZ: 0.46 }
];
const SWAG_BAY_OFFSET = 0.27; // keep the bulbs clear of the next rafter in the isometric view
const BULB_SPACING = 0.45;
export const PERGOLA_BULB_COLOUR = '#ffdb91';
const BULB_COLOR = new THREE.Color(PERGOLA_BULB_COLOUR);
const BULB_OFF_TINT = '#6e6760';
const CROWN_COLORS = { ...LEAF_COLORS, leaf_gap: '#2c4d42' };
const FLOWER_COLORS = ['#ffc3a5', '#ffd4da'];
const FLOWER_CARD_SIZE = 0.115;
const MIN_PETAL_LIGHT = 0.24; // Keep the small clusters readable under the night lighting.
const BLOSSOM_SIZE = 40;
const BLOSSOM_LOBES = [[15, 16, 9.5], [24, 16, 10], [18, 25, 10], [24, 24, 9.5]];
const BLOOM_DEPTH = 0.045;
const BLOOM_RAY_START = 20;
const BLOOM_SITES = [[-3.4, 4.1], [-3.35, 0.05], [-3.5, -4.25], [-0.75, -1.6],
  [0.35, 3.65], [3.1, 4.55], [3.5, 0.75], [2.4, -4.1]];
// Main shoots enter from the four post tops. Shorter branches fork into the next bays or
// turn back towards a beam, leaving open pockets between the stronger runs of growth.
/** @type {{ points: number[][], spread: number }[]} */
const CANOPY_SHOOTS = [
  { points: [[4.5, 5.2], [3.1, 4.3], [2.4, 2.5], [0.8, 1.6], [-0.5, -0.5], [-2.7, -1.6]], spread: 1.32 },
  { points: [[3.5, 4.6], [1.4, 4.8], [0.35, 3.66], [-0.65, 3.83]], spread: 1.14 },
  { points: [[3.2, 4.3], [4.1, 2.8], [3.8, 0.8], [2.25, -0.8], [2.0, -2.05]], spread: 1.44 },
  { points: [[4.45, -5.15], [2.9, -4.7], [1.75, -3.2], [0.75, -1.8], [-1.3, -1.55]], spread: 1.34 },
  { points: [[3.85, -4.9], [4.72, -2.9], [4.2, -1.65], [4.36, 0.38], [4.6, 1.24]], spread: 0.88 },
  { points: [[2.9, -4.7], [1.0, -4.8], [-0.9, -4.05], [-2.6, -4.6]], spread: 1.2 },
  { points: [[-4.45, -5.1], [-3.35, -4.35], [-3.75, -2.4], [-2.9, -0.15], [-1.0, 0.7], [0.4, 2.5]], spread: 1.14 },
  { points: [[-3.5, -3.45], [-1.9, -3.0], [-0.8, -2.25], [0.7, -2.65]], spread: 1.1 },
  { points: [[-4.35, 5.05], [-3.6, 4.88], [-2.85, 3.49], [-2.82, 2.85], [-3.16, 2.21]], spread: 0.91 },
  { points: [[-4.15, 4.75], [-3.5, 5.22], [-2.45, 5.26]], spread: 0.72 },
  { points: [[-3.68, 4.22], [-2.67, 4.19], [-1.63, 4.46]], spread: 1.01 },
  { points: [[-4.63, 5.18], [-4.63, 3.5], [-4.12, 2.45], [-4.49, 0.7]], spread: 0.72 },
  { points: [[-4.55, -4.92], [-4.72, -3.95], [-4.66, -2.72]], spread: 0.65 },
  { points: [[-3.85, 3.8], [-3.02, 2.13], [-2.05, 2.34], [-1.62, 1.80]], spread: 0.91 },
  { points: [[0.8, 1.6], [-0.15, 2.08], [-1.55, 1.55], [-2.8, 0.55]], spread: 0.90 },
  { points: [[0.8, 1.6], [1.35, 0.6], [2.8, 0.1], [3.7, -0.72]], spread: 1.28 },
  { points: [[1.75, -3.2], [2.25, -1.8], [1.1, 0.2], [2.2, 1.6]], spread: 1.04 },
  { points: [[-2.85, -0.15], [-1.7, -0.3], [-0.55, 1.05], [-0.75, 2.0]], spread: 1.18 },
];
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3().crossVectors(UP, VIEW_FROM).normalize();
const SCREEN_UP = new THREE.Vector3().crossVectors(VIEW_FROM, RIGHT).normalize();

/** @type {THREE.DataTexture | undefined} */
let blossomMask;

function blossomCutout() {
  if (!blossomMask) {
    const data = new Uint8Array(BLOSSOM_SIZE * BLOSSOM_SIZE);
    for (let y = 0; y < BLOSSOM_SIZE; y++) {
      for (let x = 0; x < BLOSSOM_SIZE; x++) {
        const opaque = BLOSSOM_LOBES.some(([cx, cy, radius]) => {
          const dx = x - cx, dy = y - cy;
          return Math.hypot(dx, dy) < radius * (0.78 + 0.22 * Math.cos(5 * Math.atan2(dy, dx)));
        });
        if (opaque) data[y * BLOSSOM_SIZE + x] = 255;
      }
    }
    blossomMask = new THREE.DataTexture(data, BLOSSOM_SIZE, BLOSSOM_SIZE, THREE.RedFormat);
    blossomMask.needsUpdate = true;
  }
  return blossomMask;
}

function noiseAt({ x, y, z }, channel) {
  const hash = Math.sin(x * 12.9898 + y * 43.653 + z * 78.233 + channel * 37.719) * 43758.5453;
  return hash - Math.floor(hash);
}

function pergolaCrown(worldAt, toLocal, turn, scale) {
  const halfWidth = PERGOLA_FRAME.width / 2, halfDepth = PERGOLA_FRAME.depth / 2;
  const maxX = (halfWidth + BEAM_HALF_WIDTH) * scale.x + LEAF_OVERHANG;
  const maxZ = (halfDepth + BEAM_OVERHANG) * scale.z + LEAF_OVERHANG;
  const cards = [];
  const tangentTurn = new THREE.Quaternion();
  const localView = VIEW_FROM.clone().applyQuaternion(turn.clone().invert()).divide(scale);
  const inside = (x, z, gap) => Math.hypot((x - gap.x) / gap.radiusX, (z - gap.z) / gap.radiusZ) < 1;
  const addClump = (x, y, z, angle, length, spread, rise) => {
    const centre = worldAt(x, y, z);
    const seed = centre.toArray().map(value => value.toFixed(2)).join();
    tangentTurn.setFromAxisAngle(UP, angle);
    for (const card of crownCards({ centre: centre.toArray(), radii: [spread, rise, length] }, seed,
      { clumps: [1, 1], hasTrunk: false, hasHoles: false })) {
      // Follow the shoot with the clump, while the individual leaf cards still face the game camera.
      const pivot = new THREE.Vector3().fromArray(card.pivot);
      const at = new THREE.Vector3().fromArray(card.at).sub(pivot).applyQuaternion(tangentTurn)
        .multiply(scale).applyQuaternion(turn).add(centre);
      const local = toLocal(at.clone());
      if (CANOPY_GAPS.some(gap => inside(local.x, local.z, gap))) continue;
      const toCanopy = (RAFTER_TOP + 0.14 - local.y) / localView.y;
      if (GARLAND_GAPS.some(gap => inside(local.x + localView.x * toCanopy, local.z + localView.z * toCanopy, gap))) continue;
      const reach = Math.hypot(card.width, card.height) / 2;
      if (Math.abs(local.x) * scale.x + reach > maxX || Math.abs(local.z) * scale.z + reach > maxZ) continue;
      at.toArray(card.at);
      centre.toArray(card.pivot);
      cards.push(card);
    }
  };

  for (const { points, spread } of CANOPY_SHOOTS) {
    const shoot = new THREE.CatmullRomCurve3(points.map(([x, z]) => new THREE.Vector3(x, RAFTER_TOP, z)));
    const length = shoot.getLength();
    const { x, z } = shoot.getPointAt(0);
    const root = worldAt(x, RAFTER_TOP, z);
    let distance = 0;
    for (let step = 0; distance < length; step++) {
      const progress = distance / length;
      const { x, z } = shoot.getPointAt(progress);
      const tangent = shoot.getTangentAt(progress);
      const seed = worldAt(x, RAFTER_TOP, z);
      const taper = 1 - 0.42 * progress ** 2;
      const offset = (noiseAt(seed, 1) - 0.5) * spread * taper;
      const angle = Math.atan2(tangent.x, tangent.z);
      const fullness = THREE.MathUtils.lerp(0.94, 1.10, x / PERGOLA_FRAME.width + 0.5);
      addClump(x - tangent.z * offset, RAFTER_TOP + 0.14 + 0.25 * noiseAt(seed, 3), z + tangent.x * offset,
        angle, 1.85 + 0.7 * noiseAt(seed, 4), (1.3 + 0.7 * noiseAt(seed, 5)) * spread * taper * fullness,
        0.39 + 0.32 * noiseAt(seed, 6));
      distance += 1.15 + 0.88 * noiseAt(root, 9 + step);
    }
  }
  return cards;
}

function coloredCards(cards, palette, isFlower = false) {
  const { geometry, runs } = crownCardGeometry(cards);
  const position = geometry.attributes.position;
  const count = position.count;
  const color = new THREE.Float32BufferAttribute(count * 3, 3);
  let first = 0;
  for (const run of runs) {
    const tint = new THREE.Color(palette[run.name]);
    for (let vertex = first; vertex < first + run.count; vertex++) color.setXYZ(vertex, tint.r, tint.g, tint.b);
    first += run.count;
  }
  if (!isFlower) geometry.setAttribute('uv', leafCardUvs(count, geometry.attributes.uv));
  geometry.setAttribute('color', color);
  geometry.setAttribute('flower', new THREE.Float32BufferAttribute(new Float32Array(count).fill(Number(isFlower)), 1));
  return geometry;
}

function flowerClusters(canopy, material, worldAt) {
  const ray = new THREE.Raycaster(), away = VIEW_FROM.clone().negate();
  const anchor = new THREE.Vector3(), candidate = new THREE.Vector3();
  return BLOOM_SITES.flatMap(([x, z]) => {
    const site = worldAt(x, RAFTER_TOP + 0.52, z);
    let nearest = Infinity;
    for (const card of canopy) {
      candidate.fromArray(card.at);
      const distance = candidate.distanceToSquared(site);
      if (distance < nearest) {
        nearest = distance;
        anchor.copy(candidate);
      }
    }
    const count = 5 + Math.floor(noiseAt(site, 5) * 3);
    const phase = noiseAt(site, 2) * Math.PI * 2;
    const petals = [anchor.clone()];
    for (let i = 1; i < count; i++) {
      const angle = phase + 2 * Math.PI * (i - 1) / (count - 1);
      const reach = 0.115 + 0.035 * noiseAt(site, 10 + i);
      petals.push(anchor.clone().addScaledVector(RIGHT, reach * Math.cos(angle))
        .addScaledVector(SCREEN_UP, reach * Math.sin(angle)));
    }
    // A small screen-space neighbourhood gives the petals the same cutout surface as the finished crown.
    const nearby = canopy.filter(card => {
      const delta = candidate.fromArray(card.at).sub(anchor);
      const reach = 0.26 + Math.hypot(card.width, card.height) / 2;
      return Math.hypot(delta.dot(RIGHT), delta.dot(SCREEN_UP)) <= reach;
    });
    const { geometry } = crownCardGeometry(nearby);
    geometry.setAttribute('uv', leafCardUvs(geometry.attributes.position.count, geometry.attributes.uv));
    const crown = new THREE.Mesh(geometry, material);
    const inset = FLOWER_CARD_SIZE * 0.38;
    const blossoms = petals.map((petal, i) => {
      let front = Infinity;
      for (const x of [-inset, 0, inset]) {
        for (const y of [-inset, 0, inset]) {
          const sample = petal.clone().addScaledVector(RIGHT, x).addScaledVector(SCREEN_UP, y);
          ray.set(sample.addScaledVector(VIEW_FROM, BLOOM_RAY_START), away);
          const hit = ray.intersectObject(crown).find(({ uv }) => isOpaqueLeafUv(material.map, uv.x, uv.y));
          if (hit) front = Math.min(front, hit.distance);
        }
      }
      const lift = Number.isFinite(front) ? Math.max(-0.15, BLOOM_RAY_START - front) : 0;
      const at = petal.addScaledVector(VIEW_FROM, lift + BLOOM_DEPTH);
      return { at: at.toArray(), pivot: at.clone().addScaledVector(VIEW_FROM, -FLOWER_CARD_SIZE).toArray(),
        width: FLOWER_CARD_SIZE, height: FLOWER_CARD_SIZE, roll: 0, band: (i + Math.floor(phase)) % FLOWER_COLORS.length,
        uvOffset: [0, 0] };
    });
    geometry.dispose();
    return blossoms;
  });
}

function plantCards(worldAt, toLocal, turn, scale, patchLocalLights) {
  const halfWidth = PERGOLA_FRAME.width / 2, halfDepth = PERGOLA_FRAME.depth / 2, top = PERGOLA_FRAME.beamY;
  const leaves = [];
  const localView = VIEW_FROM.clone().applyQuaternion(turn.clone().invert());
  const sideX = Math.sign(localView.x), sideZ = Math.sign(localView.z);
  const leaf = (at, width, height, roll) => ({
    at: at.toArray(), pivot: at.clone().addScaledVector(VIEW_FROM, -width).toArray(),
    width, height, roll, band: 1 + Math.floor(noiseAt(at, 4) * 3), uvOffset: [0, 0]
  });

  for (const x of [-halfWidth, halfWidth]) {
    for (const z of [-halfDepth, halfDepth]) {
      const nearCorner = worldAt(x, top, z);
      const length = 1.95 + 0.52 * noiseAt(nearCorner, 1);
      const postStrands = 8;
      for (let i = 0; i < postStrands; i++) {
        const y = top - 0.09 - i * length / (postStrands - 1);
        const at = worldAt(x, y, z);
        const weave = Math.sin(i * 1.2 + noiseAt(nearCorner, 5) * Math.PI) * 0.09;
        const face = worldAt(x + sideX * (POST_HALF + 0.065) + weave,
          y, z + sideZ * (POST_HALF + 0.065) + weave);
        leaves.push(leaf(face, 0.67 + 0.19 * noiseAt(at, 3), 0.71, (noiseAt(face, 2) - 0.5) * 0.32));
      }
    }
    const end = halfDepth + BEAM_OVERHANG - 0.18;
    const beamSeed = worldAt(x, top, -end);
    let z = -end + 0.7 + 0.92 * noiseAt(beamSeed, 6);
    for (let step = 0; z < end - 0.6; step++) {
      const at = worldAt(x, top, z);
      const length = 0.65 + 0.92 * noiseAt(at, 7);
      const face = worldAt(x - Math.sign(x) * 0.16, BEAM_TOP - length * 0.47, z);
      leaves.push(leaf(face, 0.38 + 0.16 * noiseAt(at, 4), length,
        (noiseAt(at, 5) - 0.5) * 0.83 + (noiseAt(face, 2) - 0.5) * 0.32));
      z += 0.95 + 2.0 * noiseAt(beamSeed, 40 + step);
    }
  }

  const material = createLeafCardMaterial();
  const canopy = pergolaCrown(worldAt, toLocal, turn, scale);
  const overhead = coloredCards(canopy, CROWN_COLORS);
  const shade = createPergolaShade(overhead, material.map, worldAt(0, RAFTER_TOP + 0.18, 0).y, worldAt(0, 0.12, 0).y);
  const flowers = flowerClusters(canopy, material, worldAt);
  const parts = [overhead, coloredCards(leaves, CROWN_COLORS),
    coloredCards(flowers, { leaf_gap: FLOWER_COLORS[0], leaf_dark: FLOWER_COLORS[1] }, true)];
  const geometry = mergeGeometries(parts);
  parts.forEach(part => part.dispose());
  if (patchLocalLights) material.customProgramCacheKey = () => 'pergola-climbers-local';
  material.onBeforeCompile = shader => {
    if (patchLocalLights) addWorldPosition(shader);
    shader.uniforms.pergolaBlossoms = { value: blossomCutout() };
    shader.vertexShader = 'attribute float flower; varying float vFlower;\n' + shader.vertexShader.replace('#include <uv_vertex>', `
#include <uv_vertex>
vFlower = flower;`);
    shader.fragmentShader = 'varying float vFlower; uniform sampler2D pergolaBlossoms;\n' + shader.fragmentShader
      .replace('#include <map_fragment>', `
if (vFlower > 0.5) {
  diffuseColor.a *= texture2D(pergolaBlossoms, vMapUv).r;
} else {
  #include <map_fragment>
}`)
      .replace('#include <opaque_fragment>', `
if (vFlower > 0.5) {
  float petalLight = max(luminance(outgoingLight) / luminance(diffuseColor.rgb), ${MIN_PETAL_LIGHT});
  outgoingLight = diffuseColor.rgb * petalLight;
}
#include <opaque_fragment>
// The art pass uses the colour target's alpha to skip edges behind solid foliage.
gl_FragColor.a = 0.0;`);
    patchLocalLights?.(shader);
  };
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'pergola-climbers';
  mesh.receiveShadow = true;
  mesh.userData.noOutline = true;
  return { mesh, shade };
}

class HangingCable extends THREE.Curve {
  constructor(z, worldAt) {
    super();
    this.z = z;
    this.worldAt = worldAt;
  }

  getPoint(t, target = new THREE.Vector3()) {
    const span = PERGOLA_FRAME.width;
    const x = (t - 0.5) * span;
    const tension = 1.55 * span;
    const sag = tension * (Math.cosh(x / tension) - Math.cosh(span / (2 * tension)));
    return target.copy(this.worldAt(x, PERGOLA_FRAME.beamY + 0.02 + sag, this.z));
  }
}

/**
 * Build the outline-free climbers and garlands in the pergola's placed frame.
 * @param {{ at: number[], scale?: number | number[], rotY?: number }} placement
 */
export function createPergola({ at, scale = 1, rotY = 0 }, patchLocalLights) {
  const position = new THREE.Vector3(...at);
  const scaling = Array.isArray(scale) ? new THREE.Vector3(...scale) : new THREE.Vector3().setScalar(scale);
  const turn = new THREE.Quaternion().setFromAxisAngle(UP, rotY);
  const worldAt = (x, y, z) => new THREE.Vector3(x, y, z).multiply(scaling).applyQuaternion(turn).add(position);
  const inverseTurn = turn.clone().invert();
  const toLocal = point => point.sub(position).applyQuaternion(inverseTurn).divide(scaling);
  const { mesh: climbers, shade } = plantCards(worldAt, toLocal, turn, scaling, patchLocalLights);
  const local = new THREE.Vector3();
  const isAbove = point => {
    toLocal(local.copy(point));
    return Math.abs(local.x) < PERGOLA_FRAME.width / 2 && Math.abs(local.z) < PERGOLA_FRAME.depth / 2 &&
      local.y >= -0.5 && local.y < PERGOLA_FRAME.beamY;
  };
  const isOpaque = ({ face, uv }) => isOpaqueLeafUv(
    climbers.geometry.attributes.flower.getX(face.a) ? blossomCutout() : climbers.material.map, uv.x, uv.y);
  const paths = Array.from({ length: RAFTER_COUNT - 1 }, (_, bay) =>
    new HangingCable(FIRST_RAFTER + (bay + SWAG_BAY_OFFSET) * BAY_WIDTH, worldAt));
  const bulbCounts = paths.map(path => Math.max(1, Math.round(path.getLength() / BULB_SPACING)));
  const tubes = paths.map(path => new THREE.TubeGeometry(path, 24, 0.019, 4, false));
  const cables = new THREE.Mesh(mergeGeometries(tubes), new THREE.MeshLambertMaterial({ color: '#81756a' }));
  tubes.forEach(tube => tube.dispose());
  if (patchLocalLights) {
    cables.material.onBeforeCompile = shader => {
      addWorldPosition(shader);
      patchLocalLights(shader);
    };
    cables.material.customProgramCacheKey = () => 'pergola-cables-local';
  }
  cables.name = 'pergola-cables';
  cables.userData.noOutline = true;

  const bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.068, 7, 5),
    new THREE.MeshBasicMaterial(), bulbCounts.reduce((sum, count) => sum + count, 0));
  const halos = [], segments = [];
  const matrix = new THREE.Matrix4(), color = new THREE.Color();
  paths.forEach((path, bay) => {
    const count = bulbCounts[bay];
    const first = halos.length;
    for (let i = 0; i < count; i++) {
      const centre = path.getPointAt((i + 0.5) / count).addScaledVector(UP, -0.076);
      const strength = 0.73 + 0.27 * noiseAt(centre, 8);
      bulbs.setMatrixAt(halos.length, matrix.makeScale(1, 1.25, 1).setPosition(centre));
      bulbs.setColorAt(halos.length, color.copy(BULB_COLOR).multiplyScalar(strength));
      halos.push({ at: centre.toArray(), strength });
    }
    // Let each cable cast a single strip through the centres of its end bulbs.
    const start = halos[first].at, end = halos[halos.length - 1].at;
    const at = start.map((coordinate, axis) => (coordinate + end[axis]) * 0.5);
    const halfSpan = start.map((coordinate, axis) => (end[axis] - coordinate) * 0.5);
    const strength = halos.slice(first).reduce((sum, bulb) => sum + bulb.strength, 0) / count;
    segments.push({ at, halfSpan, strength });
  });
  bulbs.name = 'pergola-bulbs';
  bulbs.userData.noOutline = true;
  bulbs.material.color.set(BULB_OFF_TINT);

  /** The bulbs are always there: by day they are dull glass, from sunset they light. Returns whether they are lit. */
  function setSunElevation(elevation) {
    shade.setSunElevation(elevation);
    const isLit = elevation <= 0;
    bulbs.material.color.set(isLit ? 0xffffff : BULB_OFF_TINT);
    return isLit;
  }

  function dispose() {
    for (const mesh of [climbers, cables, bulbs]) mesh.material.dispose();
    climbers.geometry.dispose();
    bulbs.dispose();
    shade.dispose();
  }

  return { climbers, shade, bulbs, cables, halos, segments, setSunElevation, isAbove, isOpaque, dispose };
}
