// Dense vegetation of the default look: thick grass tufts and rounded bushes on the lawns,
// thickest along the edges of paths and round the trees, thin on open lawn, none on paths or under blocks.
// Two InstancedMesh (tufts, bushes), so the whole map costs two draw calls (more with the bushes' shadows).
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { organicSurface, paintGeometry } from './organic.js';
import { bladeAtlas, clump, GRASS_SPRITES, lawnToneAt, patchBladeShader, quadGeometry } from './grass.js';
import { clearFootprints } from './vegetation-footprints.js';

const PAVERS = '#334155';
const REACH = 26; // metres round the building, as for the lawn's tufts
const TUFT_CELL = 0.28; // metres: one candidate tuft per cell, jittered inside it
const BUSH_CELL = 1.5;
const BASE_DENSITY = 0.1; // open lawn
const PATH_REACH = 1.6, TREE_REACH = 3; // metres over which the edge thickening fades
const TUFT_MARGIN = 0.05, BUSH_MARGIN = 0.1;
const MAX_TUFTS = 40000;
const BUSH_PATH_BAND = [0.5, 1.5], BUSH_TREE_BAND = [1.1, 2.7]; // metres from a path edge / a trunk where bushes grow
const BUSH_CHANCE = { open: 0.02, path: 0.55, tree: 0.7 };
const SWAY_METRES = 0.06, SWAY_STEP_METRES = 1 / 24; // the tips jump by one art pixel at most, never shimmer

// A hash of the cell and a salt, 0..1: a point's vegetation depends on where it is, never on the order of placement.
function hash(ix, iz, salt) {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(salt, 2246822519);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

const topOf = (g) => g.at[1] + g.size[1] / 2;
const insideEntry = (g, x, z) => Math.abs(x - g.at[0]) < g.size[0] / 2 && Math.abs(z - g.at[2]) < g.size[2] / 2;
// A clear rectangle is axis-aligned (minX..maxZ) or oriented (cx, cz, half sizes along the unit axes ux/uz, as a
// wall turned by the map's rotation, about Y only).
const insideRect = (r, x, z, margin) => r.axes ? Math.abs((x - r.cx) * r.axes[0] + (z - r.cz) * r.axes[1]) < r.hx + margin
  && Math.abs((x - r.cx) * r.axes[2] + (z - r.cz) * r.axes[3]) < r.hz + margin
  : x > r.minX - margin && x < r.maxX + margin && z > r.minZ - margin && z < r.maxZ + margin;
const outsideDistance = (g, x, z) => Math.hypot(Math.max(Math.abs(x - g.at[0]) - g.size[0] / 2, 0), Math.max(Math.abs(z - g.at[2]) - g.size[2] / 2, 0));
const rimDistance = (g, x, z) => Math.min(g.size[0] / 2 - Math.abs(x - g.at[0]), g.size[2] / 2 - Math.abs(z - g.at[2]));

/**
 * Where the tufts and bushes go, from the map's ground and what stands on it. Pure and deterministic.
 * @param {{ lawns: any[], paths: any[], clear: {minX: number, maxX: number, minZ: number, maxZ: number}[], trees: {x: number, z: number}[], reach: {minX: number, maxX: number, minZ: number, maxZ: number} }} world
 *   lawns and paths are ground entries; clear are footprints to keep free; reach is the area that gets vegetation
 * @param {any} [memo] kept by the caller between plantings: while the ground and the trees stay as they were, only the
 *   spots inside a footprint that changed are tested again (memo.retested counts them)
 */
export function placeVerde(world, memo = {}) {
  const { lawns, paths, clear, trees, reach } = world;
  const sceneKey = JSON.stringify([lawns, paths, trees, reach]);
  if (memo.sceneKey !== sceneKey) {
    memo.sceneKey = sceneKey;
    memo.spots = spotsOf(world);
    memo.footprints = null;
  }
  const footprints = new Map(clear.map((r) => [JSON.stringify(r), r]));
  const changed = memo.footprints && [...footprints, ...memo.footprints].filter(([key]) => !footprints.has(key) || !memo.footprints.has(key)).map(([, r]) => r);
  memo.footprints = footprints;
  memo.retested = 0;
  for (const spot of memo.spots) {
    if (changed && !changed.some((r) => insideRect(r, spot.x, spot.z, spot.margin))) continue;
    spot.isBlocked = clear.some((r) => insideRect(r, spot.x, spot.z, spot.margin));
    memo.retested++;
  }
  const open = memo.spots.filter((spot) => !spot.isBlocked);
  const tufts = open.filter((spot) => spot.isTuft), bushes = open.filter((spot) => !spot.isTuft);
  // Over the cap, keep an even sample so every lawn keeps the same density.
  const keep = Math.min(1, MAX_TUFTS / tufts.length);
  return { tufts: keep === 1 ? tufts : tufts.filter((_, i) => hash(i, 0, 21) < keep), bushes };
}

/** Every tuft and bush the ground and trees allow, footprints aside: those are tested by placeVerde. */
function spotsOf({ lawns, paths, trees, reach }) {
  const spots = [];
  for (const lawn of lawns) {
    const top = topOf(lawn);
    const above = paths.filter((p) => topOf(p) >= top - 0.001);
    // A lawn lying over a wider paved border (the courtyard garden) has its own rim as the paving's edge.
    const hasPavedRim = paths.some((p) => topOf(p) < top && insideEntry(p, lawn.at[0], lawn.at[2]));
    const higher = lawns.filter((g) => g !== lawn && topOf(g) > top + 0.01);
    const x0 = Math.max(lawn.at[0] - lawn.size[0] / 2, reach.minX), x1 = Math.min(lawn.at[0] + lawn.size[0] / 2, reach.maxX);
    const z0 = Math.max(lawn.at[2] - lawn.size[2] / 2, reach.minZ), z1 = Math.min(lawn.at[2] + lawn.size[2] / 2, reach.maxZ);

    /** Distance to the nearest paving edge and trunk, or null where the spot is covered by a path or a higher lawn. */
    const measure = (x, z) => {
      if (above.some((p) => insideEntry(p, x, z)) || higher.some((g) => insideEntry(g, x, z))) return null;
      let path = Math.min(Infinity, ...above.map((p) => outsideDistance(p, x, z)));
      if (hasPavedRim) path = Math.min(path, rimDistance(lawn, x, z));
      return { path, tree: Math.min(Infinity, ...trees.map((t) => Math.hypot(x - t.x, z - t.z))) };
    };
    const inside = (x, z) => x > x0 && x < x1 && z > z0 && z < z1 && insideEntry(lawn, x, z);

    for (let ix = Math.floor(x0 / TUFT_CELL); ix <= Math.floor(x1 / TUFT_CELL); ix++) {
      for (let iz = Math.floor(z0 / TUFT_CELL); iz <= Math.floor(z1 / TUFT_CELL); iz++) {
        const x = (ix + hash(ix, iz, 1)) * TUFT_CELL, z = (iz + hash(ix, iz, 2)) * TUFT_CELL;
        if (!inside(x, z)) continue;
        const d = measure(x, z);
        if (!d) continue;
        const edge = Math.max(1 - d.path / PATH_REACH, 1 - d.tree / TREE_REACH, 0);
        const patch = 0.35 + 0.65 * THREE.MathUtils.smoothstep(clump(x * 2.2, z * 2.2), -0.8, 0.6);
        if (hash(ix, iz, 3) > (BASE_DENSITY + (1 - BASE_DENSITY) * edge ** 1.5) * patch) continue;
        spots.push({ isTuft: true, margin: TUFT_MARGIN, isBlocked: false, x, y: top, z, lawn, edge, sprite: Math.floor(hash(ix, iz, 4) * GRASS_SPRITES),
          scale: 1 + 0.6 * edge * hash(ix, iz, 5), light: 0.8 + 0.25 * hash(ix, iz, 6) });
      }
    }

    for (let ix = Math.floor(x0 / BUSH_CELL); ix <= Math.floor(x1 / BUSH_CELL); ix++) {
      for (let iz = Math.floor(z0 / BUSH_CELL); iz <= Math.floor(z1 / BUSH_CELL); iz++) {
        const x = (ix + hash(ix, iz, 11)) * BUSH_CELL, z = (iz + hash(ix, iz, 12)) * BUSH_CELL;
        if (!inside(x, z)) continue;
        const d = measure(x, z);
        const scale = 0.9 + 0.8 * hash(ix, iz, 13); // times the clump's base size of about 0.9 m across
        if (!d || d.path < scale * 0.45 + BUSH_MARGIN) continue;
        const chance = d.tree >= BUSH_TREE_BAND[0] && d.tree <= BUSH_TREE_BAND[1] ? BUSH_CHANCE.tree
          : d.path >= BUSH_PATH_BAND[0] && d.path <= BUSH_PATH_BAND[1] ? BUSH_CHANCE.path : BUSH_CHANCE.open;
        if (hash(ix, iz, 14) > chance) continue;
        spots.push({ isTuft: false, margin: scale * 0.45 + BUSH_MARGIN, isBlocked: false, x, y: top, z, lawn, scale, rotation: hash(ix, iz, 15) * Math.PI * 2 });
      }
    }
  }
  return spots;
}

// A bush: a dome of small overlapping blobs with smooth normals, so the toon bands cut it into stepped, rounded
// clumps. The lower blobs take the leaf_dark colour and the few on top leaf_light (organic.js, the same foliage as the
// potted plants), as vertex colours on one opaque material, so the bushes cost one draw per pass.
const BLOBS = 6, TOP_BLOBS = 2, BLOB_RADIUS = [0.17, 0.23], CLUMP_RADIUS = 0.3;
let bushShape = null; // one for every planting: the palettes keep repainting it
function bushGeometry() {
  return bushShape ??= buildBushGeometry();
}
function buildBushGeometry() {
  const blobs = (from, to, place) => mergeGeometries(Array.from({ length: to - from }, (_, i) => {
    const k = from + i, ico = new THREE.IcosahedronGeometry(BLOB_RADIUS[0] + (BLOB_RADIUS[1] - BLOB_RADIUS[0]) * hash(k, 0, 31), 1);
    ico.deleteAttribute('normal');
    ico.deleteAttribute('uv');
    const blob = mergeVertices(ico);
    const [x, y, z] = place(k);
    blob.translate(x, y, z);
    return blob;
  }));
  /** @type {(k: number) => number[]} */
  const ring = (k) => {
    const angle = k * 2.39996, reach = CLUMP_RADIUS * Math.sqrt(k / (BLOBS - TOP_BLOBS - 1));
    return [Math.cos(angle) * reach, 0.14 + 0.1 * (1 - reach / CLUMP_RADIUS), Math.sin(angle) * reach];
  };
  const crown = (k) => {
    const angle = k * 2.39996, reach = 0.1;
    return [Math.cos(angle) * reach, 0.36, Math.sin(angle) * reach];
  };
  const lower = blobs(0, BLOBS - TOP_BLOBS, ring), top = blobs(BLOBS - TOP_BLOBS, BLOBS, crown);
  const merged = mergeGeometries([lower, top]);
  merged.computeVertexNormals();
  const own = () => /** @type {any} */ ({ color: new THREE.Color(), userData: {} });
  paintGeometry(merged, [{ count: lower.attributes.position.count, name: 'leaf_dark', own: own() },
    { count: top.attributes.position.count, name: 'leaf_light', own: own() }]);
  return merged;
}

// What the planting reads from the blocks: the footprints that keep it clear and the trees it thickens round.
// A wide, tall block is either a ring of walls round a courtyard or a solid platform: the ring clears nothing for the
// lawn's tufts, but here each of its meshes does, as an oriented rectangle.
const round = (n) => Math.round(n * 100) / 100;
const THIN_WALL = 0.6; // metres; a rotated mesh thinner than this in either direction is a wall, cleared as the rectangle it is
const OFF_AXIS = 0.01; // |cos * sin| of the turn above which a mesh is not lined up with the map's axes
const sizeOf = new THREE.Vector3();
function hasRotatedWall(block) {
  let found = false;
  block.traverse((o) => {
    if (found || !o.isMesh) return;
    o.geometry.computeBoundingBox();
    const m = o.matrixWorld.elements, [sx, sz] = [Math.hypot(m[0], m[2]), Math.hypot(m[8], m[10])];
    o.geometry.boundingBox.getSize(sizeOf);
    found = Math.abs(m[0] * m[2]) / (sx * sx) > OFF_AXIS && Math.min(sizeOf.x * sx, sizeOf.z * sz) < THIN_WALL;
  });
  return found;
}

/** What a planting reads from the blocks: the footprints to keep clear and the trees. */
export function plantingInputs(blocks) {
  // Oriented: the solid platforms and rings of walls, and any block with a rotated wall (whatever its bounding box area).
  const isOriented = (b) => (!clearFootprints([b]).length && !new THREE.Box3().setFromObject(b).isEmpty()) || hasRotatedWall(b);
  const solid = blocks.filter(isOriented);
  const clear = clearFootprints(blocks.filter((b) => !solid.includes(b))).map((b) => ({ minX: round(b.min.x), maxX: round(b.max.x), minZ: round(b.min.z), maxZ: round(b.max.z) }));
  const centre = new THREE.Vector3(), size = new THREE.Vector3();
  for (const block of solid) block.traverse((o) => {
    if (!o.isMesh) return;
    o.geometry.computeBoundingBox();
    const m = o.matrixWorld.elements, box = o.geometry.boundingBox;
    const [sx, sz] = [Math.hypot(m[0], m[2]), Math.hypot(m[8], m[10])];
    box.getCenter(centre).applyMatrix4(o.matrixWorld);
    box.getSize(size);
    clear.push({ cx: round(centre.x), cz: round(centre.z), hx: round(size.x * sx / 2 + 0.15), hz: round(size.z * sz / 2 + 0.15),
      axes: [m[0] / sx, m[2] / sx, m[8] / sz, m[10] / sz].map((n) => round(n)) });
  });
  const trees = blocks.filter((b) => b.userData.isTree).map((b) => ({ x: round(b.position.x), z: round(b.position.z) }));
  return { clear, trees };
}

/** The inputs of plantingInputs as a string: equal strings plant the same vegetation. */
export const plantingKey = ({ clear, trees }) => {
  // Sorted: the editor appends a renamed block to the registry, which must not look like a change.
  const sorted = (list) => list.map((item) => JSON.stringify(item)).sort();
  return JSON.stringify({ clear: sorted(clear), trees: sorted(trees) });
};

/** The middle of the building's footprints, the centre of the planting window: take it once, so a moved prop does not shift it. */
export function plantingCentre(blocks) {
  return clearFootprints(blocks).reduce((all, box) => all.union(box), new THREE.Box3()).getCenter(new THREE.Vector3());
}

// The tufts' source material and its wind uniforms, one for every planting: the palettes keep a mapped copy of the
// material, tinted by the time of day, and a replant must not start a new one.
let tuftSource = null;
const WIND = { windTime: { value: 0 }, pushers: { value: [new THREE.Vector3(), new THREE.Vector3()] } };
function tuftMaterial(mapMaterial) {
  tuftSource ??= new THREE.MeshLambertMaterial({ color: '#ffffff', name: 'lawn', map: bladeAtlas() });
  const material = mapMaterial(tuftSource);
  if (!material.userData.isVerde) {
    material.userData.isVerde = true;
    material.alphaTest = 0.5;
    material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, WIND);
      patchBladeShader(shader, { swayMetres: SWAY_METRES, stepMetres: SWAY_STEP_METRES });
    };
    material.customProgramCacheKey = () => 'verde-blades';
  }
  return material;
}

/**
 * The vegetation meshes, in a group named 'verde' whose userData.recolour follows the saturation slider.
 * @param {any[]} ground the map's ground entries
 * @param {THREE.Object3D[]} blocks the built blocks, whose footprints stay clear
 * @param {(hex: string) => string} groundColor the default look's ground colour
 * @param {(m: THREE.Material) => THREE.Material} mapMaterial the look's material mapping
 * @param {THREE.Vector3} [middle] the centre of the planting window (the blocks' footprints by default)
 * @param {any} [memo] the placeVerde memo of the previous planting, so an edit tests only the spots it touches
 * @param {ReturnType<typeof plantingInputs>} [inputs] the blocks' plantingInputs, when the caller has them already
 */
export function buildVerde(ground, blocks, groundColor, mapMaterial, middle = plantingCentre(blocks), memo = {}, inputs = plantingInputs(blocks)) {
  const { clear, trees } = inputs;
  const { tufts, bushes } = placeVerde({
    lawns: ground.filter((g) => g.color !== PAVERS), paths: ground.filter((g) => g.color === PAVERS), trees, clear,
    reach: { minX: middle.x - REACH, maxX: middle.x + REACH, minZ: middle.z - REACH, maxZ: middle.z + REACH }
  }, memo);
  const group = new THREE.Group();
  group.name = 'verde';
  const matrix = new THREE.Matrix4(), color = new THREE.Color();

  const bladeMaterial = tuftMaterial(mapMaterial);
  const tuftGeometry = quadGeometry();
  tuftGeometry.setAttribute('sprite', new THREE.InstancedBufferAttribute(new Float32Array(tufts.map((t) => t.sprite)), 1));
  const tuftMesh = new THREE.InstancedMesh(tuftGeometry, bladeMaterial, tufts.length);
  tufts.forEach((t, i) => tuftMesh.setMatrixAt(i, matrix.makeScale(t.scale, t.scale, t.scale).setPosition(t.x, t.y, t.z)));
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)');
  tuftMesh.onBeforeRender = () => { if (!still?.matches) WIND.windTime.value = performance.now() / 1000; };

  const bushMesh = new THREE.InstancedMesh(bushGeometry(), mapMaterial(organicSurface), bushes.length);
  bushMesh.castShadow = bushMesh.receiveShadow = true;
  bushes.forEach((b, i) => bushMesh.setMatrixAt(i, matrix.makeRotationY(b.rotation).scale(new THREE.Vector3(b.scale, b.scale, b.scale)).setPosition(b.x, b.y - 0.04, b.z)));

  for (const mesh of [tuftMesh, bushMesh]) {
    mesh.userData.noOutline = mesh === tuftMesh;
    mesh.frustumCulled = false;
  }
  tuftMesh.receiveShadow = true;
  tuftMesh.name = 'verde-tufts';
  bushMesh.name = 'verde-bushes';
  // Colour = the lawn's own colour at the root (as the lawn's tufts), a little darker; bushes are darker still.
  group.userData.recolour = () => {
    const bases = new Map(ground.map((g) => [g, new THREE.Color(groundColor(g.color))]));
    tufts.forEach(({ x, z, lawn, light }, i) => {
      tuftMesh.setColorAt(i, color.set(lawnToneAt(lawn, x, z)).multiply(bases.get(lawn)).multiplyScalar((light * 255) / 175));
    });
    if (tufts.length) tuftMesh.instanceColor.needsUpdate = true;
  };
  group.userData.recolour();
  group.add(tuftMesh, bushMesh);
  return group;
}
