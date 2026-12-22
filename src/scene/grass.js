// Grass on the lawns of the default look, as in t3ssel8r's scenes: instanced camera-facing quads with a
// small pixel-art sprite of blades, shaded with the position and normal of the ground under them, so
// each blade takes the lawn's light and shadow and its colour, and blends into it. One draw call.
import * as THREE from 'three';
import { groundFootprint, placedFootprints, plantingCentre, surfaceBounds, vegetationMask } from './vegetation-footprints.js';
import { patternTone, TILE_METRES, TILE_SIZE, tileSizeOf } from './patterns.js';

const PAVERS = '#334155';
const TUFTS_PER_SQUARE_METRE = 30; // in the densest patches; sparser patches keep fewer
const MAX_TUFTS = 25000;
const BEND_METRES = 0.12; // maximum displacement away from one passing figure
const REACH = 26; // metres round the building that get tufts; beyond, the lawn texture is enough
const LAWN_TEXELS_PER_METRE = TILE_SIZE / TILE_METRES;

// The sprite: one texel is one art pixel at the default framing (12 px/m on a 2x screen, 3 device px per art pixel).
const TEXEL_METRES = 1 / 32;
export const SPRITE_WIDTH = 10, SPRITE_HEIGHT = 10; // texels
export const GRASS_SPRITES = 3;
export const FLOWER_SPRITE = GRASS_SPRITES; // the last sprite of the atlas
const SPRITES = GRASS_SPRITES + 1;
// Texel values: the blade body is the lawn's own colour (the instance colour is divided by BODY), and
// its top is lighter, so a tuft reads on flat turf while its root melts into the lawn. One blade in
// three is a darker one behind the others, as in t3ssel8r's tufts.
const DARK = 150, BODY = 175, TIP = 255;
const TIP_TEXELS = 3;
export const FLOWER_COLOURS = ['#f4e48c', '#c9a8ea']; // pale yellow and lilac, one per patch
const FLOWER_CHANCE = 0.3; // of the tufts inside a flower patch
const HUE_JITTER = 0.06;

function seeded(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The blade atlas: GRASS_SPRITES tufts and one flower sprite side by side, RGBA, row 0 at the root. */
export function bladeAtlas() {
  const width = SPRITE_WIDTH * SPRITES;
  const data = new Uint8Array(width * SPRITE_HEIGHT * 4);
  const put = (sprite, x, y, value) => {
    if (x < 0 || x >= SPRITE_WIDTH || y < 0 || y >= SPRITE_HEIGHT) return;
    const i = (y * width + sprite * SPRITE_WIDTH + x) * 4;
    data.set([value, value, value, 255], i);
  };
  const random = seeded(11);
  for (let s = 0; s < GRASS_SPRITES; s++) {
    for (let b = 0; b < 5 + s; b++) {
      const root = 1 + Math.floor(random() * (SPRITE_WIDTH - 2));
      const height = 4 + Math.floor(random() * (SPRITE_HEIGHT - 3));
      const lean = Math.round((random() - 0.5) * 3);
      const isDark = b % 3 === 0; // drawn first, so the lighter blades cross in front of it
      for (let y = 0; y < height; y++) put(s, root + Math.round((lean * y) / height), y, isDark ? DARK : y >= height - TIP_TEXELS ? TIP : BODY);
    }
  }
  // Florets: a plus of petals round a lighter centre, held above the blades.
  for (const [x, y] of [[2, 5], [6, 6], [5, 3]]) {
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) put(FLOWER_SPRITE, x + dx, y + dy, BODY);
    put(FLOWER_SPRITE, x, y, TIP);
  }
  const texture = new THREE.DataTexture(data, width, SPRITE_HEIGHT);
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.needsUpdate = true;
  return texture;
}

export function quadGeometry() {
  const w = (SPRITE_WIDTH * TEXEL_METRES) / 2, h = SPRITE_HEIGHT * TEXEL_METRES;
  const geometry = new THREE.BufferGeometry();
  // x along the camera's right, y up; the vertex shader turns it and stretches y for the camera's tilt.
  geometry.setAttribute('position', new THREE.Float32BufferAttribute([-w, 0, 0, w, 0, 0, -w, h, 0, w, h, 0], 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 1, 1], 2));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  return geometry;
}

export function clump(x, z) {
  let n = 0;
  for (const [a, f, phase] of [[0.3, 0.55, 1.3], [1.5, 0.6, 0.4], [2.6, 0.5, 2.2], [3.9, 0.7, 4.1], [5.1, 0.45, 5.3]]) {
    n += Math.sin((x * Math.cos(a) + z * Math.sin(a)) * f + phase);
  }
  return n / 2.2;
}

/** The lawn texture's tone at a point of a lawn entry, as the ground box maps it (u along x, v against z). */
export function lawnToneAt(lawn, x, z) {
  const tx = Math.floor((x - (lawn.at[0] - lawn.size[0] / 2)) * LAWN_TEXELS_PER_METRE);
  const ty = Math.floor((lawn.at[2] + lawn.size[2] / 2 - z) * LAWN_TEXELS_PER_METRE);
  return patternTone('lawn', tx % tileSizeOf('lawn'), ty % tileSizeOf('lawn'));
}

/**
 * Tufts and a few flowers on the lawn ground entries, kept off paths and from under the blocks.
 * Grass instances come first, flowers after them.
 * @param {any[]} ground the map's ground entries
 * @param {THREE.Object3D[]} blocks the built blocks, whose footprints stay clear
 * @param {(hex: string) => string} groundColor the default look's ground colour
 * @param {(m: THREE.Material) => THREE.Material} mapMaterial the look's material mapping
 * @param {number} [reach] metres round the blocks that get tufts
 * @param {THREE.Box3[]} [footprints] additional placed scenery and water
 */
export function buildGrass(ground, blocks, groundColor, mapMaterial, reach = REACH, footprints = []) {
  const lawns = ground.filter((g) => g.color !== PAVERS);
  const paths = ground.filter((g) => g.color === PAVERS);
  const middle = plantingCentre(blocks, footprints);
  const inside = (g, x, z) => Math.abs(x - g.at[0]) < g.size[0] / 2 && Math.abs(z - g.at[2]) < g.size[2] / 2;
  const random = seeded(5);

  const grass = [], flowers = [];
  for (const lawn of lawns) {
    const top = lawn.at[1] + lawn.size[1] / 2;
    const x0 = Math.max(lawn.at[0] - lawn.size[0] / 2, middle.x - reach), x1 = Math.min(lawn.at[0] + lawn.size[0] / 2, middle.x + reach);
    const z0 = Math.max(lawn.at[2] - lawn.size[2] / 2, middle.z - reach), z1 = Math.min(lawn.at[2] + lawn.size[2] / 2, middle.z + reach);
    if (x1 <= x0 || z1 <= z0) continue;
    const count = Math.round((x1 - x0) * (z1 - z0) * TUFTS_PER_SQUARE_METRE);
    for (let i = 0; i < count; i++) {
      const x = x0 + random() * (x1 - x0), z = z0 + random() * (z1 - z0);
      // Patches: dense where the noise is high, thinning out to bare turf where it is low.
      const density = THREE.MathUtils.smoothstep(clump(x * 2.2, z * 2.2), -0.8, 0.6);
      if (random() > density) continue;
      // A path covers the lawn only where it lies on top (the courtyard garden sits above its border).
      if (paths.some((p) => p.at[1] + p.size[1] / 2 >= top - 0.001 && inside(p, x, z))) continue;
      // A higher lawn entry (a courtyard on the park) owns its own tufts.
      if (lawns.some((g) => g !== lawn && g.at[1] + g.size[1] / 2 > top + 0.01 && inside(g, x, z))) continue;
      const hue = (random() - 0.5) * 2 * HUE_JITTER, light = 0.95 + random() * 0.1;
      grass.push({ x, y: top, z, sprite: Math.floor(random() * GRASS_SPRITES), lawn, tone: lawnToneAt(lawn, x, z), hue, light });
      if (clump(x * 0.9 + 40, z * 0.9 - 17) > 1 && random() < FLOWER_CHANCE) {
        const petal = FLOWER_COLOURS[clump(x * 0.5 + 90, z * 0.5) > 0 ? 0 : 1];
        flowers.push({ x: x + (random() - 0.5) * 0.2, y: top, z: z + (random() - 0.5) * 0.2, sprite: FLOWER_SPRITE, petal, hue: 0, light });
      }
    }
  }

  const isOccupied = vegetationMask([...placedFootprints(blocks), ...[...footprints, ...paths.map(surfaceBounds)].map(box => groundFootprint(box))]);
  const sweptReach = bladeReach();
  const candidates = [...grass, ...flowers].filter(({ x, y, z }) => !isOccupied(x, y, z, sweptReach));
  // Over the cap, keep an even sample so every lawn keeps the same density.
  const keep = Math.min(1, MAX_TUFTS / candidates.length);
  const placed = candidates.filter(() => keep === 1 || random() < keep);
  if (placed.length === 0) return new THREE.Group();

  // Named 'lawn' and not cloned, so the time-of-day palettes tint the tufts with the lawn.
  const material = mapMaterial(new THREE.MeshLambertMaterial({ color: '#ffffff', name: 'lawn', map: bladeAtlas() }));
  material.alphaTest = 0.5;
  const geometry = quadGeometry();
  geometry.setAttribute('sprite', new THREE.InstancedBufferAttribute(new Float32Array(placed.map((p) => p.sprite)), 1));
  const mesh = new THREE.InstancedMesh(geometry, material, placed.length);
  mesh.userData.noOutline = true;
  mesh.receiveShadow = true;
  const matrix = new THREE.Matrix4();
  placed.forEach(({ x, y, z }, i) => mesh.setMatrixAt(i, matrix.makeTranslation(x, y, z)));
  // Blade colour = the lawn texel under the root times the ground colour, which changes with the saturation slider.
  const color = new THREE.Color();
  mesh.userData.recolour = () => {
    const bases = new Map(lawns.map((lawn) => [lawn, new THREE.Color(groundColor(lawn.color))]));
    placed.forEach(({ tone, lawn, petal, hue, light }, i) => {
      if (petal) color.set(petal);
      else color.set(tone).multiply(bases.get(lawn));
      color.multiplyScalar((light * 255) / BODY);
      color.r *= 1 + hue; color.b *= 1 - hue;
      mesh.setColorAt(i, color);
    });
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  };
  mesh.userData.recolour();
  mesh.frustumCulled = false;
  mesh.name = 'grass';
  addShader(mesh, material);
  return mesh;
}

// Wind and passers-by, in the vertex shader: the tip of each tuft sways with a gust that runs
// across the lawn, and tufts near a figure lean away from it. The root stays put.
const PUSHERS = 2;
const PUSH_RADIUS = 0.8; // metres
const SWAY_METRES = 0.02; // under one texel: a whisper of wind, not a wave

/** Maximum horizontal reach of a camera-facing tuft, including wind and both pushers. */
export function bladeReach(scale = 1, sway = SWAY_METRES) {
  return scale * SPRITE_WIDTH * TEXEL_METRES / 2 + sway + PUSHERS * BEND_METRES;
}

const billboardVertex = (sway, step) => /* glsl */ `
vec3 root = (modelMatrix * vec4(instanceMatrix[3].xyz, 1.0)).xyz;
// Turned round the vertical axis to the camera; the height is stretched so a texel stays square on screen.
vec3 bladeRight = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
float tilt = max(0.2, length(vec2(viewMatrix[0][2], viewMatrix[2][2])));
float bladeScale = length(instanceMatrix[0].xyz); // 1 for the lawn's tufts; the thick-vegetation tufts vary
vec4 worldPosition4 = vec4(root + bladeRight * position.x * bladeScale + vec3(0.0, position.y * bladeScale / tilt, 0.0), 1.0);
float lift = uv.y;
float gust = sin(windTime * 1.7 + root.x * 0.45 + root.z * 0.3) * 0.6 + sin(windTime * 2.9 + root.x * 1.3) * 0.4;
float swayMetres = gust * ${sway.toFixed(3)} * lift;
${step > 0 ? `swayMetres = floor(swayMetres / ${step.toFixed(4)} + 0.5) * ${step.toFixed(4)};` : ''}
worldPosition4.x += swayMetres;
for (int i = 0; i < ${PUSHERS}; i++) {
  vec2 away = root.xz - pushers[i].xy;
  float d = length(away);
  float bend = pushers[i].z * max(0.0, 1.0 - d / ${PUSH_RADIUS.toFixed(1)});
  if (d > 0.001) worldPosition4.xz += normalize(away) * bend * ${BEND_METRES.toFixed(2)} * lift;
  worldPosition4.y -= bend * 0.04 * lift;
}
vec4 mvPosition = viewMatrix * worldPosition4;
gl_Position = projectionMatrix * mvPosition;`;

/**
 * Patches a toon shader into the blade shader; throws if an anchor of three's shader moved.
 * stepMetres above 0 snaps the sway of the tips to whole steps, so it jumps by an art pixel instead of shimmering.
 */
export function patchBladeShader(shader, { swayMetres = SWAY_METRES, stepMetres = 0 } = {}) {
  const swaps = [
    ['#include <common>', `#include <common>
attribute float sprite;
uniform float windTime;
uniform vec3 pushers[${PUSHERS}];`],
    ['#include <uv_vertex>', `#include <uv_vertex>
vMapUv.x = (vMapUv.x + sprite) / ${SPRITES.toFixed(1)};`],
    ['#include <project_vertex>', billboardVertex(swayMetres, stepMetres)],
    // Light and shadow are taken at the root, so the whole blade has the ground's shade under it.
    ['vViewPosition = - mvPosition.xyz;', 'vViewPosition = - (viewMatrix * vec4(root, 1.0)).xyz;'],
    ['#include <worldpos_vertex>', 'vec4 worldPosition = vec4(root, 1.0);']
  ];
  for (const [anchor, code] of swaps) {
    if (!shader.vertexShader.includes(anchor)) throw new Error(`grass shader: anchor "${anchor}" not found`);
    shader.vertexShader = shader.vertexShader.replace(anchor, code);
  }
}

function addShader(mesh, material) {
  const uniforms = {
    windTime: { value: 0 },
    pushers: { value: Array.from({ length: PUSHERS }, () => new THREE.Vector3(0, 0, 0)) }
  };
  // The toon mapping already patched the shader for the local lights (lamps, softlights): keep that, then add the blades.
  const patchToon = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    patchToon.call(material, shader, renderer);
    Object.assign(shader.uniforms, uniforms);
    patchBladeShader(shader);
  };
  material.customProgramCacheKey = () => 'grass-blades';
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)');
  mesh.onBeforeRender = () => {
    if (!still?.matches) uniforms.windTime.value = performance.now() / 1000;
  };
  /** Positions (x, z) of up to two figures walking on the lawn; others are ignored. */
  mesh.userData.setPushers = (positions) => {
    uniforms.pushers.value.forEach((p, i) => {
      const at = positions[i];
      p.set(at?.x ?? 0, at?.z ?? 0, at ? 1 : 0);
    });
  };
}
