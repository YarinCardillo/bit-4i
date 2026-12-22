// The Blender models (public/models/organico) in place of the box builders of desks,
// chairs and monitors, plus a small test zone on the lawn. On by default; with ?organico=0
// nothing here is loaded and the map keeps its boxes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import people from '../data/people.json' with { type: 'json' };
import { MAT } from './materials.js';
import { getOffice, OFFICE_MODELS, officeFurniture, onOffice } from '../shared/office.js';
import { LAMP_MATERIALS, litPartsOf } from '../shared/light-points.js';
import { FURNITURE } from '../shared/furniture.js';
import { KINDS } from '../shared/kinds-schema.js';
import { saturate } from './saturation.js';
import { RULES as SEATING } from './organic-models/seating.js';
import { RULES as STORAGE, refreshBookSpines } from './organic-models/storage.js';
import { RULES as GREEN, CHRISTMAS_SPARK, christmasSparkMaterial, christmasTreeLights, christmasTreeLightTiers } from './organic-models/green.js';
import { ROOF_MODELS } from './roof-props.js';
import { SHRINE_MODELS } from './roof-shrine.js';
import { FOUNTAIN_MODEL } from './roof-fountain.js';
import { crownCardGeometry, crownCards, crownHoles, inCrownHole, LEAF_COLORS } from './crown-cards.js';
import { createLeafCardMaterial, leafCardUvs } from './roof-leaf-cards.js';

export { isOrganic } from './organic-flag.js';

/** The models of the kinds whose blocks need no name for theirs: one list per furniture package, the first match wins.
 * @type {{ model: string, kind: string, fields?: Record<string, unknown> }[]} */
export const KIND_MODELS = [...SEATING, ...STORAGE, ...GREEN];
/** Every static model the engine draws, by name. */
export const MODELS = [...new Set([...ROOF_MODELS, 'desk', 'chair', 'monitor', 'monitor_wide', 'rock_1', 'rock_2', 'rock_3', 'ruin_pillar', 'tree_1', 'tree_2', 'bush', 'cafe_table', 'cafe_chair', 'bicycle', 'brazier', 'fire_bench', ...SHRINE_MODELS, FOUNTAIN_MODEL,
  ...KIND_MODELS.map(r => r.model), ...Object.values(FURNITURE).flatMap(({ glb }) => glb ?? [])])];
const MODELS_URL = 'models/organico/';
/** The skinned people (src/viewer/office-person.js, characters.js), one per key of people.json: kept whole, with skeleton and clips. */
export const PEOPLE_MODELS = Object.keys(people).map(key => `person_${key}`);
const LOADED = [...MODELS, ...PEOPLE_MODELS];
// Content hashes from the build (vite.config.js): the request's name changes with the file, so it is cached for good.
const VERSIONS = import.meta.env?.BIT4I_MODEL_VERSIONS ?? {};
// Model material name -> the shared material it stands for, so the palettes, the screens' on/off
// switch and the time-of-day tints treat it like the box it replaces.
const SHARED = {
  desk_top: 'deskTop', metal_grey: 'greyMetal', chair_black: 'chairBlack', metal_dark: 'darkMetal',
  screen: 'codeScreen',
  white_furn: 'whiteFurn', leather_black: 'leatherBlack', cushion_burgundy: 'cushionBurgundy', pouf_blue: 'poufBlue',
  chair_grey: 'chairGrey', bubble_teal: 'bubbleTeal', bubble_blue: 'bubbleBlue', alu_frame: 'aluFrame', frosted: 'frosted', glass_ext: 'glassExt',
  tv: 'blueTv', board: 'whiteboard', locker: 'lockerFront', cabinet: 'whiteFurn',
  steel: 'steelInox', binder: 'bottleBlue', status: 'bubbleTeal',
  spines: 'bookSpines', beech: 'beigeWall', oak: 'bleacherWood', aluminium: 'aluFrame', navy: 'navyWall',
  red: 'redSafety', yellow: 'binYellow', blue: 'binBlue', grey: 'binGrey', brown: 'binBrown', orange: 'bottleOrange',
  pot_grey: 'potGrey', pot_white: 'whiteFurn', trunk: 'bleacherWood', ornament_gold: 'binYellow',
  lamp_warm: 'lampWarm', lamp_cool: 'lampCool', lamp_amber: 'lampAmber'
};
// These materials keep the model's colour and take the time-of-day class of a shared material.
const CLASS_OF = { rock: 'potGrey', rock_dark: 'potGrey', rock_light: 'potGrey', stone: 'potGrey',
  brick_a: 'potGrey', brick_b: 'potGrey', brick_c: 'potGrey', wood: 'bleacherWood', camel: 'chairBlack', coal: 'darkMetal',
  picture_sky: 'bleacherWood', picture_ridge: 'bleacherWood', picture_meadow: 'bleacherWood',
  leaf: 'plantDark', leaf_dark: 'plantDark', leaf_light: 'plantGreen', leaf_gap: 'plantDark', leaf_sun: 'plantGreen', water: 'bubbleBlue',
  terracotta: 'bottleOrange', terracotta_shade: 'bottleOrange', terracotta_under: 'bottleOrange', canvas_cream: 'whiteFurn',
  terracotta_rug: 'bottleOrange', terracotta_rug_band: 'bottleOrange',
  brick_red: 'redSafety', ochre: 'binYellow', slate_blue: 'binBlue', cushion_muted: 'cushionBurgundy',
  timber: 'bleacherWood', timber_top: 'bleacherWood', board_light: 'potGrey', board_dark: 'potGrey', chess_cream: 'whiteFurn', chess_ebony: 'chairBlack',
  shrine_stone: 'pavers', shrine_stone_light: 'pavers', shrine_stone_dark: 'pavers', moss: 'plantGreen',
  bike_frame: 'greyMetal', bike_spoke: 'greyMetal',
  paper: 'whiteFurn', cup: 'whiteFurn', wax: 'whiteFurn', ribbon: 'redSafety', bronze: 'binYellow', monolith: 'pavers', monolith_light: 'pavers', monolith_dark: 'pavers', crack: 'pavers',
  rune: 'pavers', rune_halo: 'pavers', deck_cover: 'poufBlue', coin_edge: 'chairBlack',
  figure_coral: 'bottleOrange', figure_eye_black: 'chairBlack', figure_periwinkle: 'bubbleBlue',
  figure_white: 'whiteFurn', figure_plinth: 'bubbleBlue' };

// The night's amber tint is for the lawn and the trees: a plant under the office lights stays green.
const POTTED = /^potted_plant/;
const leafCardBand = name => name.startsWith('card_') && Object.hasOwn(LEAF_COLORS, name.slice(5)) ? name.slice(5) : null;
const TREE_CROWN_CORE_SCALE = 0.62;
const CROWN_MODELS = ['tree_1', 'tree_2', 'bush'];
const BUSH_CLUMPS = [2, 3];
const TREE_CROWN_SPREAD = 1.22; // cards reach this much wider than the crown mesh, sideways
const HOLE_CORE_GROW = 1.6; // the core is cut wider than the cards, so no dark sliver stays at a hole's edge
const TRUNK_INK_REACH = 0.35; // crown heights below its bottom where the trunk's ink stays hidden

/** Whether a model part with this material name can be drawn. */
export const isModelMaterial = name => Boolean(leafCardBand(name)) || name === CHRISTMAS_SPARK || Object.hasOwn(SHARED, name) || Object.hasOwn(CLASS_OF, name);

let assets = null;
let completedModelLoads = 0;

/** Counts models whose render parts have been prepared. */
export const getCompletedModelLoads = () => completedModelLoads;

/** The loaded models, or null without the flag (or when loading failed). */
export const organicAssets = () => assets;

/**
 * The material a model part is drawn with: the shared one it stands for, or the model's own colour
 * named after its time-of-day class (one material per model material).
 * @param {string} name the model's material name
 * @param {THREE.Material & { color: THREE.Color }} [own] the model's material, for names with no shared counterpart
 */
export function organicMaterial(name, own) {
  name = leafCardBand(name) ?? name;
  if (SHARED[name]) return MAT[SHARED[name]];
  if (name === CHRISTMAS_SPARK && own) return christmasSparkMaterial(own.color);
  if (!CLASS_OF[name] || !own) throw new Error(`Unknown organic material "${name}"`);
  if (!own.userData.organic) {
    const color = name in LEAF_COLORS ? saturate(LEAF_COLORS[name]) : own.color;
    own.userData.organic = new THREE.MeshLambertMaterial({ color, name: CLASS_OF[name] });
  }
  return own.userData.organic;
}

// The one material every model's opaque parts are drawn with: white, the palette colours sit in the vertices.
const SURFACE = new THREE.MeshLambertMaterial({ color: 0xffffff, vertexColors: true, name: 'organicSurface' });
let leafSurface;
/** The shared material of every model's opaque parts: a block edit must not dispose it. */
export const organicSurface = SURFACE;
// Textured, translucent and light-emitting palette entries cannot give their colour to the vertices.
const isSeparate = material => material.map || material.transparent || material.isMeshBasicMaterial;
// How the time of day tints a material, as a [r, g, b] multiplier (set by the viewer's clock), or none by day.
let tintOf = null;
// Per painted geometry: the model material each run of vertices takes its colour from.
const painted = new Map();

// The colour a model material has on screen now: the palette entry it stands for, or its own leaf green.
function paletteColour(name, own) {
  return name in LEAF_COLORS ? saturate(LEAF_COLORS[name]) : organicMaterial(name, own).color;
}

// The mask follows palette runs into merged roof geometry and the roof's opaque batch.
function maskFigureInk(geometry, runs) {
  if (!runs.some(({ name }) => name.startsWith('figure_'))) return;
  const mask = new Uint8Array(geometry.getAttribute('position').count);
  let start = 0;
  for (const { count, name } of runs) {
    if (name.startsWith('figure_')) mask.fill(1, start, start + count);
    start += count;
  }
  geometry.setAttribute('skipInk', new THREE.BufferAttribute(mask, 1));
}

function paint(geometry, runs) {
  const colors = geometry.attributes.color;
  let at = 0;
  for (const { count, name, own, shade = 1, isUntinted } of runs) {
    const [tr, tg, tb] = (!isUntinted && tintOf?.(organicMaterial(name, own))) || [1, 1, 1];
    const colour = paletteColour(name, own);
    const [sr, sg, sb] = typeof shade === 'number' ? [shade, shade, shade] : shade;
    const [r, g, b] = [colour.r * tr * sr, colour.g * tg * sg, colour.b * tb * sb];
    for (let i = 0; i < count; i++) colors.setXYZ(at + i, r, g, b);
    at += count;
  }
  colors.needsUpdate = true;
}

// One indexed geometry of positions and normals: the only attributes the parts have in common.
function bareGeometry({ geometry }) {
  const bare = new THREE.BufferGeometry();
  bare.setAttribute('position', geometry.attributes.position);
  bare.setAttribute('normal', geometry.attributes.normal);
  bare.setIndex(geometry.index ?? [...Array(geometry.attributes.position.count).keys()]);
  return bare;
}

// Models whose opaque parts are the same geometries and colour sources (shareIdenticalParts) share one collapsed geometry.
const collapsed = new Map();

function collapse(parts, isPotted) {
  const opaque = parts.filter(({ material }) => !isSeparate(organicMaterial(material.name, material)));
  if (!opaque.length) return parts;
  const key = opaque.map(({ geometry, material }) => `${geometry.id}/${material.name}`).join();
  if (!collapsed.has(key)) {
    const geometry = mergeGeometries(opaque.map(bareGeometry));
    const runs = opaque.map(({ geometry: { attributes }, material }) => ({ count: attributes.position.count, name: material.name, own: material,
      isUntinted: isPotted && material.name in LEAF_COLORS }));
    paintGeometry(geometry, runs);
    maskFigureInk(geometry, runs);
    collapsed.set(key, geometry);
  }
  return [{ geometry: collapsed.get(key), material: SURFACE }, ...parts.filter(part => !opaque.includes(part))];
}

/**
 * What a model is drawn with: its opaque parts as one geometry with the palette colours per vertex on one
 * shared material (colours cost no draw), then its textured, translucent and light-emitting parts as they are.
 * Built on first use, once the palettes have their textures.
 */
export function modelParts(name) {
  assets.drawn ??= {};
  if (!assets.drawn[name]) refreshBookSpines(tintOf);
  return assets.drawn[name] ??= collapse(assets.parts[name].filter(({ material }) => !leafCardBand(material.name)), POTTED.test(name));
}

/**
 * Gives a geometry per-vertex colours that follow the palettes: each run of vertices takes the colour of a model material.
 * @param {THREE.BufferGeometry} geometry
 * @param {{ count: number, name: string, own: any, isUntinted?: boolean }[]} runs
 */
export function paintGeometry(geometry, runs) {
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(geometry.attributes.position.count * 3, 3));
  painted.set(geometry, runs);
  paint(geometry, runs);
}

/** Repaints the models already built after the palette changed (saturation, vivid palette). */
export function recolourOrganic() {
  for (const [geometry, runs] of painted) paint(geometry, runs);
  refreshBookSpines(tintOf);
}

/**
 * Sets the time-of-day tint of the models' colours and repaints them.
 * @param {((material: THREE.Material) => number[]) | null} mixOf the [r, g, b] multiplier of a shared material, or null for none
 */
export function tintOrganic(mixOf) {
  tintOf = mixOf;
  recolourOrganic();
}

// The screens have no uvs in the model: lay the code texture flat on the screen's front (+Z) face.
function addScreenUvs(geometry) {
  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  const pos = geometry.attributes.position, uv = new Float32Array(pos.count * 2);
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) - min.x) / (max.x - min.x);
    uv[i * 2 + 1] = (pos.getY(i) - min.y) / (max.y - min.y);
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}

/** A static model as its parts: one shared geometry and the model's material per part. */
export function partsOf(scene) {
  const parts = [];
  scene.updateMatrixWorld(true);
  scene.traverse(o => {
    if (!o.isMesh) return;
    const geometry = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (o.material.name === 'screen') addScreenUvs(geometry);
    parts.push({ geometry, material: o.material });
  });
  completedModelLoads++;
  return parts;
}

// A key for a part's content: its material name and an FNV-1a hash of its vertices and indices.
function contentKey({ geometry, material }) {
  let hash = 2166136261;
  for (const array of [geometry.attributes.position.array, geometry.index?.array ?? []]) {
    const bytes = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
    for (let i = 0; i < bytes.length; i++) hash = Math.imul(hash ^ bytes[i], 16777619);
  }
  return `${material.name}/${geometry.attributes.position.count}/${hash >>> 0}`;
}

/**
 * Makes identical parts of different models (the leaves of both plant sizes, a lamp's stand) one geometry
 * and one material, so the render batches draw them together. Changes the given part lists in place.
 * @param {Record<string, { geometry: THREE.BufferGeometry, material: THREE.Material }[]>} models
 */
export function shareIdenticalParts(models) {
  const first = new Map();
  for (const parts of Object.values(models)) {
    for (const part of parts) {
      const key = contentKey(part);
      if (!first.has(key)) first.set(key, part);
      else Object.assign(part, first.get(key));
    }
  }
}

// A stalled request must not keep the map from rendering: past this the boxes are drawn.
const LOAD_TIMEOUT_MS = 10000;
// Requests in flight at once: a burst of more connections than the system's accept queue (128 on macOS) is reset.
const MAX_IN_FLIGHT = 32;
// How long the engine's models, once loaded, wait for the office's own.
const OWN_WAIT_MS = 1000;

/**
 * Loads every model once, the engine's at once and the office's own when `office` says which. Call before the map is
 * built; builders then use them. Rejects after the deadline, counted from the office, so the caller can draw the boxes;
 * the requests go on, and `onLate` is called once the models are installed after all. A model of the office that fails is
 * left out with a warning, and a slow one is installed when it comes, with `onLate` again.
 */
export async function loadOrganicAssets(baseUrl = MODELS_URL, { timeoutMs = LOAD_TIMEOUT_MS, onLate = () => {}, office = Promise.resolve(getOffice()) } = {}) {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const requests = new AbortController();
  let isLate = false, timer;
  const deadline = office.then(() => new Promise((_, reject) => {
    timer = setTimeout(() => { isLate = true; reject(new Error(`models not loaded within ${timeoutMs} ms`)); }, timeoutMs);
  }));
  const fetchModel = async (name, folder = baseUrl, version = VERSIONS[`${folder}${name}.glb`]) => {
    const response = await fetch(`${folder}${name}.glb${version ? `?v=${version}` : ''}`, { signal: requests.signal });
    if (!response.ok) throw new Error(`${name}.glb: HTTP ${response.status}`);
    return loader.parseAsync(await response.arrayBuffer(), folder);
  };
  const loaded = [];
  let next = 0;
  const fetchNext = async () => { while (next < LOADED.length) { const i = next++; loaded[i] = await fetchModel(LOADED[i]); } };
  const own = {};
  // As a list, which nobody waits for before the engine's are there.
  const askOwn = office.then(({ models = {} }) => Object.entries(models).map(([name, version]) => fetchModel(name, OFFICE_MODELS, version)
    .then(gltf => { own[name] = gltf; }, error => console.warn(`organico: ${OFFICE_MODELS}${name}.glb left out`, error))));
  const load = Promise.all([office, askOwn, ...Array.from({ length: MAX_IN_FLIGHT }, fetchNext)]).then(async ([{ people: { receptionist } }, asked]) => {
    clearTimeout(timer);
    let wait;
    const allOwn = Promise.all(asked).then(() => true);
    const isWhole = await Promise.race([allOwn, new Promise(resolve => { wait = setTimeout(resolve, OWN_WAIT_MS, false); })]);
    clearTimeout(wait);
    const installed = assets = { parts: Object.fromEntries(MODELS.map((name, i) => [name, partsOf(loaded[i].scene)])), people: Object.fromEntries(PEOPLE_MODELS.map((name, i) => [name, loaded[MODELS.length + i]])) };
    const installOwn = () => {
      for (const [name, gltf] of Object.entries(own)) {
        if (name === receptionist?.model?.name) installed.people[name] = gltf;
        else installed.parts[name] ??= partsOf(gltf.scene);
      }
    };
    installOwn();
    shareIdenticalParts(assets.parts);
    if (!isWhole) allOwn.then(() => { installOwn(); onLate(); });
    if (isLate) onLate();
    return assets;
  });
  load.catch(error => { if (isLate) console.warn('organico: late models not loaded', error); });
  try {
    return await Promise.race([load, deadline]);
  } catch (error) {
    if (!isLate) requests.abort(); // a failed model: the rest are no use
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** Test hook: use these assets as if loaded. */
export function setOrganicAssets(next) {
  assets = next;
}

/**
 * Adds a model's parts to a block group, flagged so the render batches instance them per geometry.
 * @param {THREE.Group} group
 * @param {string} name a static model
 * @param {{ scale?: number[], rotY?: number, at?: number[] }} [placement]
 */
export function addModel(group, name, { scale = [1, 1, 1], rotY = 0, at = [0, 0, 0] } = {}, parts = modelParts(name)) {
  return parts.map(({ geometry, material }) => {
    const surface = material === SURFACE ? SURFACE : organicMaterial(material.name, material);
    const isSpark = material.name === CHRISTMAS_SPARK;
    // The topper uses the bulbs' self-lit path through the registry and render batches.
    const mesh = isSpark ? new THREE.InstancedMesh(geometry, surface, 1) : new THREE.Mesh(geometry, surface);
    mesh.scale.fromArray(scale);
    mesh.rotation.y = rotY;
    mesh.position.fromArray(at);
    mesh.castShadow = mesh.receiveShadow = !isSpark;
    if (isSpark) mesh.userData.noOutline = true;
    mesh.userData.isInstanced = true;
    group.add(mesh);
    return mesh;
  });
}

// A box in a leaf colour has no model material: a stand-in the palettes can read.
const leafStubs = {};
const leafStub = name => leafStubs[name] ??= { userData: {}, color: new THREE.Color() };

const crownSeed = at => at.map(v => v.toFixed(2)).join();
const crownBox = (box, spread = 1) => {
  const [rx, ry, rz] = box.getSize(new THREE.Vector3()).multiplyScalar(0.5).toArray();
  return { centre: box.getCenter(new THREE.Vector3()).toArray(), radii: [rx * spread, ry, rz * spread] };
};
const coverAttribute = (geometry, id = 0) =>
  new THREE.BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(id), 1);

/** Shrink a tree's crown to a core. Returns its original bounds and the vertices it moved. */
function shrinkTreeCrown(geometry, runs) {
  const positions = geometry.attributes.position;
  const bounds = new THREE.Box3();
  const point = new THREE.Vector3();
  const leaves = [];
  let start = 0;
  for (const { count, name } of runs) {
    if (Object.hasOwn(LEAF_COLORS, name)) {
      for (let i = start; i < start + count; i++) {
        bounds.expandByPoint(point.fromBufferAttribute(positions, i));
        leaves.push(i);
      }
    }
    start += count;
  }
  const centre = bounds.getCenter(new THREE.Vector3());
  for (const i of leaves) {
    point.fromBufferAttribute(positions, i).lerp(centre, 1 - TREE_CROWN_CORE_SCALE);
    positions.setXYZ(i, point.x, point.y, point.z);
  }
  return { bounds, leaves: new Set(leaves) };
}

/**
 * Many placed models and plain boxes as the fewest meshes: every opaque piece in one geometry on the shared
 * surface (colours per vertex, repainted with the palettes like any model), and each textured, translucent
 * or light-emitting part merged per material. For scenery that never moves: one draw however much stands.
 * @param {{ model: string, at: number[], rotY?: number, scale?: number | number[], shade?: number[], frameShade?: number[], hasLeafCards?: boolean }[]} placements shade: r, g, b
 *   factors on the copy's opaque colours (a repeated piece's own variation), with optional frame paint for a bicycle
 * @param {{ size: number[], at: number[], material: string, rotY?: number, shade?: number[] }[]} boxes material: a model material name (oak, steel,
 *   pot_grey...); rotY turns the box about its centre, shade is r, g, b factors on its colour
 * @param {Map<object, number>} coverIds the placed objects with their own opacity in the roof batch
 * @returns {THREE.Mesh[]} meshes with castShadow and receiveShadow on; the boxes only without loaded models
 */
export function buildStatic(placements, boxes = [], coverIds = new Map()) {
  const opaque = [], runs = [], separate = new Map(), cards = [], cardRuns = [];
  const addRun = (count, name, own, shade) => {
    const last = runs[runs.length - 1];
    if (last && last.name === name && last.own === own && last.shade === shade) last.count += count;
    else runs.push({ count, name, own, shade });
  };
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const placement of assets ? placements : []) {
    if (!assets.parts[placement.model]) continue; // a figure of the office that did not load
    const { model, at, rotY = 0, scale = 1, shade, frameShade, hasLeafCards } = placement;
    const coverId = coverIds.get(placement) ?? 0;
    matrix.compose(new THREE.Vector3(...at), turn.setFromAxisAngle(up, rotY), Array.isArray(scale) ? new THREE.Vector3(...scale) : new THREE.Vector3(scale, scale, scale));
    let crown = null, core = null;
    for (const part of modelParts(model)) {
      const placed = bareGeometry(part).clone(); // bareGeometry shares the model's arrays: never move those
      if (part.material === SURFACE) {
        const modelRuns = painted.get(part.geometry);
        if (CROWN_MODELS.includes(model) && hasLeafCards) {
          const shrunk = shrinkTreeCrown(placed, modelRuns);
          crown = shrunk.bounds.applyMatrix4(matrix);
          core = { leaves: shrunk.leaves, runs: modelRuns };
        }
        placed.setAttribute('color', new THREE.Float32BufferAttribute(placed.attributes.position.count * 3, 3));
        if (coverIds.size) placed.setAttribute('coverId', coverAttribute(placed, crown ? 0 : coverId));
        opaque.push(placed);
        for (const { count, name, own } of modelRuns) {
          addRun(count, name, own, name === 'bike_frame' ? frameShade ?? shade : shade);
        }
      } else {
        const material = organicMaterial(part.material.name, part.material);
        if (!separate.has(material)) separate.set(material, []);
        separate.get(material).push(placed);
      }
      placed.applyMatrix4(matrix);
      if (core?.leaves && part.material === SURFACE) {
        // The crown core joins the cards so it occludes edges without generating its own ink.
        const crownCore = placed.clone();
        const index = placed.index.array, position = placed.attributes.position, wood = [], leaf = [];
        const crownAt = crown.getCenter(new THREE.Vector3()).toArray(), holes = crownHoles(crownBox(crown, model === 'bush' ? 1 : TREE_CROWN_SPREAD), crownSeed(at));
        const spot = new THREE.Vector3(), isBush = model === 'bush';
        // The trunk's top lies inside the crown: its ink would show through the cards, down to the crown's lowest leaves.
        const coreBottom = crown.min.y - TRUNK_INK_REACH * (crown.max.y - crown.min.y);
        for (let i = 0; i < index.length; i += 3) {
          const corners = [0, 1, 2].map(k => index[i + k]);
          const inCrown = core.leaves.has(index[i]) || corners.some(c => position.getY(c) > coreBottom);
          if (!inCrown) { wood.push(...corners); continue; }
          spot.set(0, 0, 0);
          for (const c of corners) spot.add(new THREE.Vector3().fromBufferAttribute(position, c));
          if (!isBush && inCrownHole(holes, crownAt, spot.divideScalar(3).toArray(), HOLE_CORE_GROW)) continue;
          leaf.push(...corners);
        }
        placed.setIndex(wood);
        crownCore.setIndex(leaf);
        crownCore.setAttribute('uv', leafCardUvs(crownCore.attributes.position.count));
        if (coverIds.size) crownCore.setAttribute('coverId', coverAttribute(crownCore, coverId));
        cards.push(crownCore);
        // The core takes the cool dark green seen between the clumps.
        for (const { count, name, own } of core.runs) {
          const isLeaf = Object.hasOwn(LEAF_COLORS, name);
          cardRuns.push({ count, name: isLeaf ? 'leaf_dark' : name, own: isLeaf ? leafStub('leaf_dark') : own, shade });
        }
        core = null;
      }
    }
    if (crown) {
      const isBush = model === 'bush';
      const { geometry, runs: bands } = crownCardGeometry(crownCards(crownBox(crown, isBush ? 1 : TREE_CROWN_SPREAD), crownSeed(at),
        isBush ? { clumps: BUSH_CLUMPS, hasTrunk: false, hasHoles: false } : undefined));
      const count = geometry.attributes.position.count;
      geometry.setAttribute('uv', leafCardUvs(count, geometry.attributes.uv));
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(count * 3, 3));
      if (coverIds.size) geometry.setAttribute('coverId', coverAttribute(geometry, coverId));
      cards.push(geometry);
      for (const { count: runCount, name } of bands) if (runCount) cardRuns.push({ count: runCount, name, own: leafStub(name), shade });
    }
  }
  for (const { size, at, material, rotY = 0, shade } of boxes) {
    const box = bareGeometry({ geometry: new THREE.BoxGeometry(size[0], size[1], size[2]).rotateY(rotY).translate(at[0], at[1], at[2]) });
    if (material.startsWith('lamp_')) { // a lit piece: the lamp material, drawn with the models' lamps
      const lamp = organicMaterial(material);
      if (!separate.has(lamp)) separate.set(lamp, []);
      separate.get(lamp).push(box);
      continue;
    }
    box.setAttribute('color', new THREE.Float32BufferAttribute(box.attributes.position.count * 3, 3));
    if (coverIds.size) box.setAttribute('coverId', coverAttribute(box));
    opaque.push(box);
    addRun(box.attributes.position.count, material, material in LEAF_COLORS ? leafStub(material) : undefined, shade);
  }
  const meshes = [];
  if (opaque.length) {
    const geometry = mergeGeometries(opaque);
    painted.set(geometry, runs);
    maskFigureInk(geometry, runs);
    paint(geometry, runs);
    meshes.push(new THREE.Mesh(geometry, SURFACE));
  }
  for (const [material, geometries] of separate) meshes.push(new THREE.Mesh(mergeGeometries(geometries), material));
  if (cards.length) {
    leafSurface ??= createLeafCardMaterial();
    const geometry = mergeGeometries(cards);
    painted.set(geometry, cardRuns);
    paint(geometry, cardRuns);
    const mesh = new THREE.Mesh(geometry, leafSurface);
    mesh.userData.isLeafCards = true;
    meshes.push(mesh);
  }
  for (const mesh of meshes) mesh.castShadow = mesh.receiveShadow = true;
  return meshes;
}

/**
 * Placed models that may move, as one BatchedMesh: each placement an object whose matrix a move sets
 * (setMatrixAt with the placement's index). Their opaque parts only, in palette colours repainted like any model,
 * each scaled by its placement's shade (1 by default).
 * The static scenery can join after the movers. The optional card range shares its alpha-tested material.
 * @param {{ model: string, at: number[], rotY?: number, scale?: number, shade?: number }[]} placements
 * @param {THREE.BufferGeometry} [scenery] the opaque geometry of a buildStatic mesh
 * @param {THREE.BufferGeometry} [cards] the leaf cards of the same static scenery
 * @returns {THREE.BatchedMesh | null} null without loaded models
 */
export function batchModels(placements, scenery, cards) {
  if (!assets || !(placements.length || scenery)) return null;
  const geometries = placements.map(({ model }) => modelParts(model).find(part => part.material === SURFACE).geometry);
  if (scenery) geometries.push(scenery);
  if (cards) geometries.push(cards);
  const vertices = geometries.reduce((sum, g) => sum + g.attributes.position.count, 0);
  const indices = geometries.reduce((sum, g) => sum + g.index.count, 0);
  const mesh = new THREE.BatchedMesh(geometries.length, vertices, indices, cards ? leafSurface : SURFACE);
  const hasCovers = scenery?.hasAttribute('coverId') || cards?.hasAttribute('coverId');
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), runs = [];
  geometries.forEach((geometry, i) => {
    // Keep the source geometries unmodified. Plain surfaces sample only the atlas's opaque texel.
    let added = geometry;
    if ((cards && geometry !== cards) || (hasCovers && !geometry.hasAttribute('coverId'))) {
      added = bareGeometry({ geometry }).setAttribute('color', geometry.attributes.color);
      if (cards) added.setAttribute('uv', leafCardUvs(geometry.attributes.position.count));
      if (hasCovers) added.setAttribute('coverId', geometry.attributes.coverId ?? coverAttribute(geometry));
    }
    const id = mesh.addGeometry(added); // reserves exactly its vertices: the runs follow one another
    if (geometry === cards) mesh.userData.outlineLeafBatchId = id;
    const { at = [0, 0, 0], rotY = 0, scale = 1, shade } = placements[i] ?? {};
    mesh.setMatrixAt(id, matrix.compose(new THREE.Vector3(...at), turn.setFromAxisAngle(up, rotY), new THREE.Vector3(scale, scale, scale)));
    runs.push(...painted.get(geometry).map(run => ({ ...run, shade: shade ?? run.shade })));
  });
  painted.set(mesh.geometry, runs);
  maskFigureInk(mesh.geometry, runs);
  paint(mesh.geometry, runs);
  mesh.castShadow = mesh.receiveShadow = true;
  return mesh;
}

/**
 * The world bounds of a placed model's vertices, optionally only those near its base.
 * @param {{ model: string, at: number[], rotY?: number, scale?: number | number[] }} placement
 * @param {number} [maxY] the highest world vertex to include
 * @returns {THREE.Box3 | null}
 */
export function footprintOf({ model, at, rotY = 0, scale = 1 }, maxY = Infinity) {
  if (!assets?.parts[model]) return null;
  const matrix = new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), rotY),
    Array.isArray(scale) ? new THREE.Vector3(...scale) : new THREE.Vector3(scale, scale, scale));
  const box = new THREE.Box3(), vertex = new THREE.Vector3();
  for (const { geometry } of assets.parts[model]) {
    const position = geometry.attributes.position;
    for (let i = 0; i < position.count; i++) {
      vertex.fromBufferAttribute(position, i).applyMatrix4(matrix);
      if (vertex.y <= maxY) box.expandByPoint(vertex);
    }
  }
  return box.isEmpty() ? null : box;
}

/** Frees a mesh made by buildStatic: its geometry and its place in the palette repaints. */
export function releaseStatic(mesh) {
  painted.delete(mesh.geometry);
  mesh.geometry.dispose();
}

/** The model file a map entry is drawn with, if any: the furniture it names, the office's or the engine's, else what its kind and fields say. */
export function modelFor(entry) {
  if (officeFurniture().includes(entry.model)) return entry.model;
  const saved = key => entry[key] ?? KINDS[entry.kind].fields[key]?.value;
  const furniture = FURNITURE[entry.model];
  if (!furniture) return KIND_MODELS.find(({ kind, fields = {} }) => kind === entry.kind && Object.entries(fields).every(([key, value]) => saved(key) === value))?.model;
  // The box builder has what the files have not: a table with an open end, a lamp with no light to place.
  const isLampUnlit = litPartsOf(furniture.starts).length > 0 && !litPartsOf(entry).length;
  return isLampUnlit || (saved('openEnds') ?? 'none') !== 'none' ? undefined : furniture.glb ?? undefined;
}

const isShade = ({ material }) => SHARED[material.name] in LAMP_MATERIALS;

/**
 * Replaces a block group's boxes with a model stretched to the same bounds. A lamp's shade is not stretched: it keeps its
 * size, goes to the centre of the entry's lit parts (the point lightPoints() reads) and takes the tone of the first one;
 * the body stretches from the base to the boxes' top or the light, whichever is lower.
 * @param {THREE.Group} group
 * @param {string} name
 * @param {{ parts?: any[] }} [entry] the map entry, for its lit parts
 */
export function fitModel(group, name, entry = {}) {
  const lit = litPartsOf(entry);
  const drawn = modelParts(name);
  const shade = lit.length ? drawn.filter(isShade) : [];
  const body = drawn.filter(part => !shade.includes(part));
  const target = new THREE.Box3();
  group.traverse((/** @type {any} */ o) => { if (o.isMesh && !(lit.length && Object.keys(LAMP_MATERIALS).some(k => MAT[k] === o.material))) target.expandByObject(o); });
  if (target.isEmpty()) target.setFromObject(group);
  const light = [0, 1, 2].map(i => lit.reduce((sum, p) => sum + p.at[i], 0) / lit.length);
  const shadeBounds = new THREE.Box3();
  for (const { geometry } of shade) {
    geometry.computeBoundingBox();
    shadeBounds.union(geometry.boundingBox);
  }
  const shadeCentre = shadeBounds.getCenter(new THREE.Vector3());
  const model = new THREE.Box3();
  for (const { geometry } of body) {
    geometry.computeBoundingBox();
    model.union(geometry.boundingBox);
  }
  if (shade.length) target.max.y = Math.min(target.max.y, light[1]);
  const want = target.getSize(new THREE.Vector3()), have = model.getSize(new THREE.Vector3());
  const scale = [want.x / have.x, want.y / have.y, want.z / have.z];
  const at = [(target.min.x + target.max.x) / 2 - (model.min.x + model.max.x) / 2 * scale[0], target.min.y - model.min.y * scale[1],
    (target.min.z + target.max.z) / 2 - (model.min.z + model.max.z) / 2 * scale[2]];
  group.clear();
  // A TV mapped with the code screen keeps it (it goes dark after hours) in place of the model's blue one.
  const showsCode = entry.parts?.some(p => p.mat === 'codeScreen') && !entry.parts.some(p => p.mat === 'blueTv');
  const meshes = addModel(group, name, { scale, at }, body);
  if (meshes.some(mesh => mesh.material.name === CHRISTMAS_SPARK)) { // the tree, whatever the office calls its model
    const bulbs = christmasTreeLights();
    bulbs.scale.fromArray(scale);
    bulbs.position.fromArray(at);
    group.add(bulbs);
    group.userData.treeLights = christmasTreeLightTiers().map(({ at: centre, color }) => ({
      at: centre.map((v, i) => v * scale[i] + at[i]), color, radius: 1.65, energy: 0.72
    }));
    for (const mesh of meshes.filter(mesh => mesh.material.name === CHRISTMAS_SPARK)) {
      mesh.geometry.computeBoundingBox();
      group.userData.treeLights.push({
        at: mesh.geometry.boundingBox.getCenter(new THREE.Vector3()).multiply(mesh.scale).add(mesh.position).toArray(),
        color: '#ffc081', radius: 1.65, energy: 0.6
      });
    }
  }
  for (const mesh of meshes) if (showsCode && mesh.material === MAT.blueTv) mesh.material = MAT.codeScreen;
  // The screen follows its own mapped part, which may have moved or resized inside the TV's outer bounds.
  const screenPart = entry.parts?.find(p => p.mat === 'blueTv') ?? entry.parts?.find(p => p.mat === 'codeScreen');
  for (const mesh of meshes.filter(m => screenPart && m.material === MAT[screenPart.mat])) {
    mesh.geometry.computeBoundingBox();
    const box = mesh.geometry.boundingBox, size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
    mesh.scale.fromArray(screenPart.size.map((v, i) => v / size.getComponent(i)));
    mesh.position.fromArray(screenPart.at.map((v, i) => v - centre.getComponent(i) * mesh.scale.getComponent(i)));
  }
  if (!shade.length) return;
  for (const mesh of addModel(group, name, { at: light.map((v, i) => v - shadeCentre.getComponent(i)) }, shade)) mesh.material = MAT[lit[0].mat];
}

/** The lawn test zone: models placed by hand on the grass (lawnProps in the office's roof.json).
 * @type {{ model: string, at: number[], rotY: number, scale: number }[]} */
export let TEST_ZONE = [];
onOffice(({ roof }) => { TEST_ZONE = roof.lawnProps ?? []; });

/** The test zone as one group of plain meshes, materials through mapMaterial. */
export function buildTestZone(mapMaterial = m => m) {
  const zone = new THREE.Group();
  zone.name = 'organic-test-zone';
  for (const { model, at, rotY, scale } of TEST_ZONE) {
    const piece = new THREE.Group();
    piece.position.fromArray(at);
    piece.rotation.y = rotY;
    piece.scale.setScalar(scale);
    piece.userData.isTree = model === 'tree_1'; // the lawn thickens round it, as round the map's tree blocks
    for (const { geometry, material } of modelParts(model)) {
      const mesh = new THREE.Mesh(geometry, mapMaterial(material === SURFACE ? SURFACE : organicMaterial(material.name, material)));
      mesh.castShadow = mesh.receiveShadow = true;
      piece.add(mesh);
    }
    zone.add(piece);
  }
  return zone;
}
