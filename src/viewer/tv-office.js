// TV mode: the office that never moves is drawn from pictures made at build time (scripts/render-tv-office.mjs)
// through the same scene and pixel-art pipeline: colour, normals and depth at the art-pixel grid. A full-screen
// quad copies them into the pixel-art targets, depth included, and the renderer draws only what moves on top, so
// occlusion stays right. The outline and upscale passes run unchanged on the combined result.
import * as THREE from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { civilMinute } from '../shared/office-location.js';
import { MAX_ROOM_LEVELS } from '../shared/room-occupancy.js';
import { ROOM_AT_GLSL } from '../scene/local-lights.js';
import { createRowSwap, createTileLights } from './tv-tile-lights.js';

/** Drawn live: it moves, changes with the clock between two pictures, or reacts to the agents. */
const LIVE_NAMES = new Set([
  'receptionist', 'drone', 'cleaner', 'creature-crowd', 'figure-faces', 'motes', 'halos', 'sunbeams', 'ray-dust', 'fireflies', 'cigarette-smoke',
  'map-screen', 'sliding-doors', 'elevator-pavilion', 'cloud-bank', 'roof-halos', 'roof-pool', 'roof-pool-lining', 'fountain-water',
  'shrine-glow', 'roof-brazier-fire', 'roof-ac-fans', 'roof-ac-vapour', 'roof-ac-eyes', 'pergola-bulbs', 'office-mugs', 'office-steam'
]);
const TIME_UNIFORMS = ['time', 'uTime'];
/** Pictures older than this no longer match the sun (it moves up to half a degree a day). */
export const MAX_AGE_DAYS = 14;
const MAX_CLOUDINESS = 0.2;
const MAX_HOUR_GAP = 1;
const MAX_UPSAMPLE = 2; // a glide between two steps reads the finer one, at most this much finer
// What the scene holds that never moves is looked for again all the time, as models arrive late: this many objects a frame.
const SURVEY_STEP = 120;
// A walk costs frames and finds almost nothing new: the next one waits this long after the last. An object that arrives
// meanwhile is drawn live over its picture, which looks the same, and is found by the next walk.
const SURVEY_REST_MS = 10_000;
const MOST_TILES = 4;
const READY_MARGIN = 256; // texels round the view whose tiles are got ready: a slow drift or somebody followed gets there next
// Whole tiles sent at once stop a TV for a tenth of a second each: they go in strips, for this long a frame.
const STRIP_ROWS = 128, UPLOAD_MS = 3;
const DEPTH_STEPS = 65_535; // depth is stored in 16 bits: 1.6 mm over the office's depth; 65535 is empty

/**
 * A batch that holds what moves together with what stands still has userData.showParts('still' | 'moving' | 'all').
 * @param {any} o
 */
function isLive(o) {
  if (o.userData.showParts || o.isLight || o.isPoints || o.isSkinnedMesh || o.userData.isCharacter || LIVE_NAMES.has(o.name)) return true;
  return o.isMesh && [o.material].flat().some(m => TIME_UNIFORMS.some(name => m?.uniforms && name in m.uniforms));
}
const hasLive = o => isLive(o) || o.children.some(hasLive);

function placeAgain(o) {
  if (o.matrixAutoUpdate) o.updateMatrix();
  if (o.parent) o.matrixWorld.multiplyMatrices(o.parent.matrixWorld, o.matrix);
  else o.matrixWorld.copy(o.matrix);
}

/**
 * Walks the scene once, stopping (a yield) after each object, so that a TV can spread the walk over many frames. What stands
 * still is placed again on the way, as the scene's own pass leaves it alone (see leaveInPlace).
 * roots: the outermost visible objects holding nothing live, what the pictures stand in for.
 * unseen: the outermost objects that are not shown at all, such as the blocks drawn in batches.
 * mixed: the batches with something that moves and something that does not.
 * @returns {Generator<void, { roots: THREE.Object3D[], unseen: THREE.Object3D[], mixed: THREE.Object3D[] }>}
 */
export function* surveyScene(scene) {
  const roots = [], unseen = [], mixed = [];
  function* placeUnder(o) {
    placeAgain(o);
    yield;
    for (const child of o.children) yield* placeUnder(child);
  }
  /** @returns {Generator<void, boolean>} whether it holds something live */
  function* visit(o) {
    if (!o.visible) {
      unseen.push(o);
      const isHoldingLive = hasLive(o);
      if (!isHoldingLive) yield* placeUnder(o);
      return isHoldingLive;
    }
    if (o.userData.showParts) mixed.push(o);
    const before = roots.length;
    let isHoldingLive = isLive(o);
    const isItself = isHoldingLive;
    if (!isItself) placeAgain(o);
    yield;
    for (const child of [...o.children]) isHoldingLive = (yield* visit(child)) || isHoldingLive;
    if (isItself || !isHoldingLive) roots.length = before;
    if (!isHoldingLive) roots.push(o);
    return isHoldingLive;
  }
  for (const child of [...scene.children]) yield* visit(child);
  return { roots, unseen, mixed };
}

/**
 * What stands still in the scene, walked a few objects a frame (all of it the first time), with a rest between walks.
 * @param {() => number} [now] milliseconds
 * @returns {(scene: THREE.Scene) => { roots: THREE.Object3D[], unseen: THREE.Object3D[], mixed: THREE.Object3D[] }} the last complete walk's answer
 */
export function createSurvey(now = () => performance.now()) {
  let found = { roots: [], unseen: [], mixed: [] }, walk = null, isFirst = true, nextWalkAt = 0;
  return scene => {
    if (!walk && now() >= nextWalkAt) walk = surveyScene(scene);
    for (let i = 0; walk && (i < SURVEY_STEP || isFirst); i++) {
      const { done, value } = walk.next();
      if (!done) continue;
      found = value;
      walk = null;
      isFirst = false;
      nextWalkAt = now() + SURVEY_REST_MS;
    }
    return found;
  };
}

function surveyNow(scene) {
  const walk = surveyScene(scene);
  for (;;) {
    const { done, value } = walk.next();
    if (done) return value;
  }
}
/** The outermost visible objects holding nothing live: what the pictures stand in for. */
export const staticRoots = scene => surveyNow(scene).roots;
/** The outermost objects that are not shown at all: the renderer would still place them on every frame. */
export const unseenRoots = scene => surveyNow(scene).unseen;

const leaveAlone = () => {};

/**
 * The scene's pass over the matrices skips these objects until the returned function is called. Not by
 * matrixWorldAutoUpdate: a parent that places itself on every frame, as they do by default, forces its children too.
 */
export function leaveInPlace(objects) {
  const left = objects.filter(o => !Object.hasOwn(o, 'updateMatrixWorld')); // the others already place themselves (human.js)
  for (const o of left) o.updateMatrixWorld = leaveAlone;
  return () => { for (const o of left) delete o.updateMatrixWorld; };
}

/** Capture only: hides what is drawn live, so the scene is the static office. Returns what puts it back. */
export function hideLive(scene) {
  const hidden = [], mixed = [];
  scene.traverse(o => { if (o.visible && !o.isLight && isLive(o)) (o.userData.showParts ? mixed : hidden).push(o); });
  for (const o of hidden) o.visible = false;
  for (const o of mixed) o.userData.showParts('still');
  return () => {
    for (const o of hidden) o.visible = true;
    for (const o of mixed) o.userData.showParts('all');
  };
}

/** Capture only: the extent of the static office on the camera's right, up and forward axes, in metres: [[min, max], ...]. */
export function projectedBounds(scene, quaternion) {
  const box = new THREE.Box3();
  for (const o of staticRoots(scene)) box.expandByObject(o);
  const axes = [[1, 0, 0], [0, 1, 0], [0, 0, -1]].map(axis => new THREE.Vector3(...axis).applyQuaternion(quaternion));
  const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(i => new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z));
  return axes.map(axis => { const along = corners.map(c => axis.dot(c)); return [Math.min(...along), Math.max(...along)]; });
}

/** The hour (0 to 23) in the office, rounded to the nearest. */
export function officeHour(time) {
  const [, hours, minutes] = /T(\d\d):(\d\d)/.exec(civilMinute(time));
  return (Number(hours) + (Number(minutes) >= 30 ? 1 : 0)) % 24;
}

/**
 * The picture set for this instant, or null when the live scene must be drawn: the pictures show clear weather,
 * the build day's sun, at whole hours. Which rooms are lit is not in the state: see createOfficeBackdrop.
 * @param {{ builtOn: string, states: string[] }} manifest
 * @param {{ time: Date, cloudiness: number, isRaining: boolean }} clock
 */
export function pickState(manifest, { time, cloudiness, isRaining }) {
  if (cloudiness > MAX_CLOUDINESS || isRaining) return null;
  if (Math.abs(+time - Date.parse(manifest.builtOn)) > MAX_AGE_DAYS * 86_400_000) return null;
  const hour = officeHour(time);
  let best = null, gap = Infinity;
  for (const id of manifest.states) {
    const distance = Math.min((parseInt(id) - hour + 24) % 24, (hour - parseInt(id) + 24) % 24);
    if (distance < gap) { gap = distance; best = id; }
  }
  return gap <= MAX_HOUR_GAP ? best : null;
}

/** The step for an art density: the smallest at or above it, no more than MAX_UPSAMPLE times finer; past the finest, the finest. */
export function pickStep(steps, density) {
  const step = steps.filter(s => s >= density - 1e-6).sort((a, b) => a - b)[0] ?? Math.max(...steps);
  return step / density <= MAX_UPSAMPLE ? step : null;
}

// rect: the part of the view that holds the tile (see tileOnScreen).
const coverVertex = /* glsl */ `
uniform vec4 rect;
uniform vec2 runSize;
void main() { gl_Position = vec4(mix(rect.xy, rect.zw, position.xy) / runSize * 2.0 - 1.0, 0.0, 1.0); }`;
/**
 * The colour pass reads the tile's picture. Only while a room's light has just changed (see tv-tile-lights.js) it reads the
 * other look too and takes it for the rooms whose level is 0. The room of a texel is in the unlit picture's alpha.
 */
export const COVER_FRAGMENT = /* glsl */ `
uniform sampler2D tSource, tDepth, tUnlit;
uniform vec2 camCell, runSize, phase, origin, imgSize, tileOrigin, tileSize;
uniform float ratio, depthA, depthB, isNormals, hasUnlit;
uniform float roomLevel[${MAX_ROOM_LEVELS}], swappedLevel[${MAX_ROOM_LEVELS}];
uniform float swappedRows;
void main() {
  // The art-pixel cell of this texel in the live view, taken to the picture's grid.
  vec2 cell = camCell + gl_FragCoord.xy - 0.5 * runSize;
  vec2 at = clamp(floor(cell * ratio - phase + 0.5) - origin, vec2(0.0), imgSize - 1.0);
  // The picture's rows count from the top; each tile is drawn for the texels it holds.
  vec2 inTile = vec2(at.x, imgSize.y - 1.0 - at.y) - tileOrigin;
  if (inTile.x < 0.0 || inTile.y < 0.0 || inTile.x >= tileSize.x || inTile.y >= tileSize.y) discard;
  vec2 uv = (inTile + 0.5) / tileSize;
  // Two depths in one picture: the colour pass's in red and green, the normals pass's in blue and alpha.
  vec4 bytes = floor(texture2D(tDepth, uv) * 255.0 + 0.5);
  vec2 pair = isNormals > 0.5 ? bytes.ba : bytes.rg;
  float depth = (pair.x * 256.0 + pair.y) / ${DEPTH_STEPS.toFixed(1)};
  gl_FragDepth = depth >= 1.0 ? 1.0 : clamp(depthA + depth * depthB, 0.0, 1.0);
  vec4 lit = texture2D(tSource, uv);
  if (isNormals < 0.5 && hasUnlit > 0.5) {
    vec4 unlit = texture2D(tUnlit, uv);
    int room = int(unlit.a * 255.0 + 0.5);
    float level = room >= ${MAX_ROOM_LEVELS} ? 1.0 : inTile.y < swappedRows ? swappedLevel[room] : roomLevel[room];
    // The target's alpha is the lit picture's: the outline pass reads it.
    gl_FragColor = vec4(mix(unlit.rgb, lit.rgb, level), lit.a);
  } else gl_FragColor = lit;
}`;

const packVertex = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }`;
const packFragment = /* glsl */ `
uniform sampler2D tDepth;
uniform vec2 size;
void main() { gl_FragColor = vec4(texture2D(tDepth, gl_FragCoord.xy / size).r, 0.0, 0.0, 1.0); }`;

// Capture only: the room of each texel, from the world point its depth gives, by the light shader's own roomAt.
export const ROOM_PASS_FRAGMENT = /* glsl */ `
${ROOM_AT_GLSL}
uniform sampler2D tDepth;
uniform vec2 size;
uniform mat4 unproject;
void main() {
  vec2 at = gl_FragCoord.xy / size;
  vec4 world = unproject * vec4(at * 2.0 - 1.0, texture2D(tDepth, at).r * 2.0 - 1.0, 1.0);
  gl_FragColor = vec4(float(min(roomAt(world.xyz / world.w), 255)) / 255.0, 0.0, 0.0, 1.0);
}`;

/**
 * Capture only: reads what the pixel-art targets hold after a frame. Depths are 0 to 1 over the camera's near and
 * far; 1 is empty. The colour target gets a depth texture the first time, so the frame it follows may be empty.
 * roomUniforms: the light system's room texture and bounds; read(view) then also answers each texel's room (0 to 255),
 * where `view` is the camera the frame was drawn with.
 */
export function createTileReader(renderer, pixelArt, roomUniforms) {
  const { target, normalsTarget } = pixelArt;
  const { width, height } = target;
  if (!target.depthTexture) {
    target.depthTexture = new THREE.DepthTexture(width, height, THREE.UnsignedIntType);
    target.dispose();
  }
  const packed = new THREE.WebGLRenderTarget(width, height, { type: THREE.FloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const material = new THREE.ShaderMaterial({ uniforms: { tDepth: { value: null }, size: { value: new THREE.Vector2(width, height) } }, vertexShader: packVertex, fragmentShader: packFragment });
  const quad = new FullScreenQuad(material);
  const rgba = from => { const out = new Uint8Array(width * height * 4); renderer.readRenderTargetPixels(from, 0, 0, width, height, out); return out; };
  const depth = texture => {
    material.uniforms.tDepth.value = texture;
    renderer.setRenderTarget(packed);
    quad.render(renderer);
    const out = new Float32Array(width * height * 4);
    renderer.readRenderTargetPixels(packed, 0, 0, width, height, out);
    renderer.setRenderTarget(null);
    return Float32Array.from({ length: width * height }, (_, i) => out[i * 4]);
  };
  const roomTarget = new THREE.WebGLRenderTarget(width, height, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  const roomMaterial = new THREE.ShaderMaterial({
    uniforms: { ...roomUniforms, tDepth: { value: null }, size: { value: new THREE.Vector2(width, height) }, unproject: { value: new THREE.Matrix4() } },
    vertexShader: packVertex, fragmentShader: ROOM_PASS_FRAGMENT
  });
  const roomQuad = new FullScreenQuad(roomMaterial);
  const rooms = view => {
    roomMaterial.uniforms.tDepth.value = target.depthTexture;
    roomMaterial.uniforms.unproject.value.multiplyMatrices(view.matrixWorld, view.projectionMatrixInverse);
    renderer.setRenderTarget(roomTarget);
    roomQuad.render(renderer);
    renderer.setRenderTarget(null);
    const out = rgba(roomTarget);
    return Uint8Array.from({ length: width * height }, (_, i) => out[i * 4]);
  };
  return {
    width, height,
    read: view => ({ colour: rgba(target), normals: rgba(normalsTarget), depth: depth(target.depthTexture), normalsDepth: depth(normalsTarget.depthTexture),
      rooms: roomUniforms && view ? rooms(view) : null })
  };
}

const right = new THREE.Vector3(), up = new THREE.Vector3(), forward = new THREE.Vector3();

const RETRY_MS = 30_000;
// Pictures that take longer than this to come (a fault, not a slow start) no longer hold the screen: the live scene is drawn.
const LONGEST_HOLD_MS = 20_000;
/** What the pictures may hold on the graphics card: six full tiles with an unlit picture (eight without), most of what a view and the next one read. A TV shares it with everything else it runs. */
const MEMORY_BUDGET_BYTES = 100 * 2 ** 20;

/** A texture filled strip by strip from a picture. Its `next()` sends one and answers whether that was the last. */
function createStrips(renderer, bitmap, colorSpace) {
  // Room on the card, filled below. A render target's, as a tile's looks are drawn into each other (tv-tile-lights.js).
  const target = new THREE.WebGLRenderTarget(bitmap.width, bitmap.height, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false, colorSpace });
  const { texture } = target;
  texture.userData.target = target;
  const gl = renderer.getContext();
  let row = 0;
  return {
    texture,
    /** Not wanted any more. */
    drop() {
      target.dispose();
      bitmap.close();
    },
    next() {
      if (row === 0) {
        const before = renderer.getRenderTarget();
        renderer.setRenderTarget(target);
        renderer.setRenderTarget(before);
      }
      const rows = Math.min(STRIP_ROWS, bitmap.height - row);
      renderer.state.activeTexture(gl.TEXTURE0);
      renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(texture).__webglTexture);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, row);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, row, bitmap.width, rows, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      row += rows;
      if (row < bitmap.height) return false;
      bitmap.close();
      return true;
    }
  };
}

const PICTURE_TIMEOUT_MS = 30_000; // then the tile is asked for again
async function loadStrips(renderer, url, colorSpace) {
  const response = await fetch(url, { signal: AbortSignal.timeout(PICTURE_TIMEOUT_MS) });
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  return createStrips(renderer, await createImageBitmap(await response.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }), colorSpace);
}

/**
 * Keeps the tiles in use, within a budget: loaded in the background, sent to the card a few strips a frame.
 * isPlain(state, step, tx, ty): the tile has no unlit picture of its own (it is the lit one). Without it no tile has one.
 */
export function createPictures(renderer, base, version, load = loadStrips, isPlain = undefined) {
  const tiles = new Map();
  let uploadUntil = 0, frame = 0;

  const heldBytes = () => [...tiles.values()].reduce((sum, { bytes }) => sum + bytes, 0);
  const drop = strips => { for (const strip of Object.values(strips ?? {})) strip.drop(); };
  /** Lets go of tiles this frame has not asked for, the longest unused first. Answers whether there is room. */
  function makeRoom(bytes) {
    let held = heldBytes() + bytes;
    for (const [key, entry] of [...tiles].sort((a, b) => a[1].used - b[1].used)) {
      if (held <= MEMORY_BUDGET_BYTES) break;
      if (entry.frame === frame) continue;
      drop(entry.strips);
      tiles.delete(key);
      held -= entry.bytes;
    }
    return held <= MEMORY_BUDGET_BYTES;
  }
  return {
    get heldBytes() { return heldBytes(); },
    /** This frame has sent something to the card. */
    get isSending() { return uploadUntil !== 0; },
    /** Once per frame, before the first get. */
    newFrame() {
      uploadUntil = 0;
      frame++;
    },
    /**
     * The tile's textures once they are on the card; otherwise starts or goes on getting them there, and answers null.
     * A tile for later (isAhead) that has no room answers undefined: getting it would cost one that is on screen.
     */
    get(state, step, tx, ty, [width, height], { isAhead = false, isPrefetch = false } = {}) {
      const key = `${state}/${step}/${tx}/${ty}`;
      let entry = tiles.get(key);
      if (!entry) {
        const kinds = [['colour', THREE.SRGBColorSpace], ['normals', THREE.NoColorSpace], ['depth', THREE.NoColorSpace]];
        if (isPlain && !isPlain(state, step, tx, ty)) kinds.push(['unlit', THREE.SRGBColorSpace]);
        const bytes = width * height * 4 * kinds.length;
        if (!makeRoom(bytes) && (isAhead || isPrefetch)) return undefined;
        entry = { strips: null, waiting: null, textures: null, bytes, used: 0, frame };
        tiles.set(key, entry);
        const get = (kind, space) => load(renderer, `${base}/${state}/${step}-${tx}-${ty}-${kind}.png?v=${version}`, space);
        Promise.all(kinds.map(([kind, space]) => get(kind, space)))
          .then(loaded => {
            const strips = Object.fromEntries(kinds.map(([kind], i) => [kind, loaded[i]]));
            if (tiles.get(key) !== entry) return drop(strips); // let go of meanwhile
            entry.strips = strips;
            entry.waiting = loaded;
          })
          .catch(error => {
            console.warn('tv office picture not loaded:', error.message);
            setTimeout(() => tiles.delete(key), RETRY_MS); // a TV stays on for days: one network fault must not cost it the tile for good
          });
      }
      entry.frame = frame;
      if (!isPrefetch) entry.used = performance.now(); // a tile only got ready for later is the first to go
      while (entry.waiting && (uploadUntil === 0 || performance.now() < uploadUntil)) {
        uploadUntil ||= performance.now() + UPLOAD_MS; // at least one strip a frame, however slow
        if (entry.waiting[0].next()) entry.waiting.shift();
        if (entry.waiting.length) continue;
        entry.waiting = null;
        entry.textures = Object.fromEntries(Object.entries(entry.strips).map(([kind, { texture }]) => [kind, texture]));
      }
      return entry.textures;
    }
  };
}

/**
 * The tiles of a step's picture that the view reads, with their sizes: [column, row from the top, [width, height]].
 * @param {{ size: number[], origin: number[], tile: number }} spec
 */
export function tilesInView({ size: [imgW, imgH], origin, tile }, { camX, camY, width, height, ratio }) {
  const phaseX = width % 2 ? 0 : 0.5, phaseY = height % 2 ? 0 : 0.5;
  // The picture's column and (counted from the bottom) row of the view's first and last texel.
  const column = i => Math.floor((camX + i + 0.5 - width / 2) * ratio - phaseX + 0.5) - origin[0];
  const row = j => Math.floor((camY + j + 0.5 - height / 2) * ratio - phaseY + 0.5) - origin[1];
  const clamp = (v, max) => Math.min(max - 1, Math.max(0, v));
  const [c0, c1] = [clamp(column(0), imgW), clamp(column(width - 1), imgW)];
  const [r0, r1] = [imgH - 1 - clamp(row(height - 1), imgH), imgH - 1 - clamp(row(0), imgH)];
  const found = [];
  for (let ty = Math.floor(r0 / tile); ty <= Math.floor(r1 / tile); ty++) {
    for (let tx = Math.floor(c0 / tile); tx <= Math.floor(c1 / tile); tx++) {
      found.push([tx, ty, [Math.min(tile, imgW - tx * tile), Math.min(tile, imgH - ty * tile)]]);
    }
  }
  return found;
}

const RECT_MARGIN = 1; // art pixels, for the rounding: the shader leaves out what is not the tile's

/** The part of the view that holds a tile of tilesInView: [left, bottom, right, top] in art pixels. A tile at the picture's edge holds all that is past it. */
export function tileOnScreen({ size: [imgW, imgH], origin, tile }, { camX, camY, width, height, ratio }, [tx, ty, [w, h]]) {
  // The view's pixel where a column or row of the picture begins, counted from the left and from the bottom.
  const pixel = (at, start, cam, size) => (at + start + (size % 2 ? 0 : 0.5) - 0.5) / ratio - cam + size / 2;
  const span = (from, to, full, start, cam, size) => [
    from <= 0 ? 0 : Math.max(0, Math.floor(pixel(from, start, cam, size)) - RECT_MARGIN),
    to >= full ? size : Math.min(size, Math.ceil(pixel(to, start, cam, size)) + RECT_MARGIN)];
  const [left, right] = span(tx * tile, tx * tile + w, imgW, origin[0], camX, width);
  const [bottom, top] = span(imgH - ty * tile - h, imgH - ty * tile, imgH, origin[1], camY, height);
  return [left, bottom, right, top];
}

/**
 * @param {{ renderer: THREE.WebGLRenderer, manifest: any, base: string, stateOf: () => string | null, roomLevel?: Float32Array, areLightsOn?: () => boolean }} options
 * stateOf: the picture set for now, or null when the live scene must be drawn (see pickState).
 * roomLevel: the level of each room (1 lit, 0 dark), read on every frame; the live lights' own array.
 * areLightsOn: while the ceilings are off by day a dark room differs only by its monitors, so every room keeps its lit picture.
 */
export function createOfficeBackdrop({ renderer, manifest, base, stateOf, roomLevel = new Float32Array(MAX_ROOM_LEVELS).fill(1), areLightsOn = () => true }) {
  // manifest.plain: per picture set, the tiles whose unlit picture is the lit one. Without it the pictures have no unlit version.
  const isPlain = manifest.plain ? (state, step, tx, ty) => manifest.plain[state]?.includes(`${step}-${tx}-${ty}`) ?? false : undefined;
  const pictures = createPictures(renderer, base, manifest.id, undefined, isPlain);
  const tileLights = createTileLights(createRowSwap(renderer, Math.max(...Object.values(manifest.steps).map(({ tile }) => tile))));
  const everyRoomLit = new Float32Array(MAX_ROOM_LEVELS).fill(1);
  const levelsNow = () => areLightsOn() ? roomLevel : everyRoomLit;
  const steps = Object.keys(manifest.steps).map(Number);
  const uniforms = {
    tSource: { value: null }, tDepth: { value: null }, camCell: { value: new THREE.Vector2() }, runSize: { value: new THREE.Vector2() },
    phase: { value: new THREE.Vector2() }, origin: { value: new THREE.Vector2() }, imgSize: { value: new THREE.Vector2() },
    tileOrigin: { value: new THREE.Vector2() }, tileSize: { value: new THREE.Vector2() },
    ratio: { value: 1 }, depthA: { value: 0 }, depthB: { value: 1 }, isNormals: { value: 0 }
  };
  // One mesh per tile in view (at most four: the view is at most twice a tile), drawn in a single render call.
  const square = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 0, 1, 0, 0, 1, 1, 0], 3));
  const covers = Array.from({ length: MOST_TILES }, () => {
    const own = { tSource: { value: null }, tDepth: { value: null }, tUnlit: { value: null }, hasUnlit: { value: 0 }, tileOrigin: { value: new THREE.Vector2() }, tileSize: { value: new THREE.Vector2() }, rect: { value: new THREE.Vector4() },
      roomLevel: { value: new Float32Array(MAX_ROOM_LEVELS) }, swappedLevel: { value: new Float32Array(MAX_ROOM_LEVELS) }, swappedRows: { value: 0 } };
    const mesh = new THREE.Mesh(square, new THREE.ShaderMaterial({ uniforms: { ...uniforms, ...own }, vertexShader: coverVertex, fragmentShader: COVER_FRAGMENT, depthTest: true, depthWrite: true, depthFunc: THREE.AlwaysDepth }));
    mesh.frustumCulled = false;
    return { mesh, own };
  });
  const coverScene = new THREE.Scene();
  coverScene.add(...covers.map(({ mesh }) => mesh));
  const coverCamera = new THREE.Camera();
  const quaternion = new THREE.Quaternion().fromArray(manifest.quaternion);
  const surveyOn = createSurvey();
  let current = null, drawn = null, hidden = [], mixed = [], putBack = () => {}, previousAutoClear = true;
  let next = null, isNextReady = false;
  /** Why the last frame was drawn live ('' when it was not): state, view, step or loading. For measurements. */
  const misses = { reason: '' };
  let awaitedSince = null;
  let ahead = []; // the textures got ready for later

  const tilesOf = (step, view) => tilesInView(manifest.steps[step], { ...view, ratio: step / view.density });
  const texturesOf = (key, step, tiles, options) => tiles.map(([tx, ty, size]) => pictures.get(key, step, tx, ty, size, options));

  /** The tiles of the next shot's view: the camera cuts to it, so nothing on the way is seen. */
  function getNextReady(key, view) {
    const { density } = next, step = pickStep(steps, density);
    if (!step) return true;
    const camX = Math.round(next.x * density), camY = Math.round(next.y * density);
    const sets = texturesOf(key, step, tilesOf(step, { ...view, camX, camY, density }), { isAhead: true });
    ahead = sets.filter(Boolean);
    return !sets.includes(null) && ahead.every(textures => tileLights.isSettled(textures, levelsNow()));
  }

  return {
    misses,
    /** What the pictures take on the graphics card. */
    get heldBytes() { return pictures.heldBytes; },
    /**
     * Gets the pictures ready for a shot before the camera leaves for it: its centre on the camera's right and up axes,
     * in metres, and its art density; null once there. Answers whether they are, as the last frame found.
     */
    expect(shot) {
      if (!next) isNextReady = false;
      next = shot;
      return isNextReady;
    },
    /** The last `begin` found the pictures of its view still loading, not for too long. */
    get isAwaited() { return awaitedSince !== null && performance.now() - awaitedSince < LONGEST_HOLD_MS; },
    /**
     * Prepares a frame: the live scene is drawn without what the pictures stand in for. False: draw everything.
     * @param {{ density: number, width: number, height: number }} frame the art density in pixels per metre
     */
    begin(scene, view, frame) {
      const { density, width, height } = frame;
      const state = stateOf();
      const isMatching = view.quaternion.angleTo(quaternion) < 1e-4
        && width % 2 === manifest.parity[0] && height % 2 === manifest.parity[1];
      const step = state && isMatching ? pickStep(steps, density) : null;
      const spec = step && manifest.steps[step];
      right.set(1, 0, 0).applyQuaternion(view.quaternion);
      up.set(0, 1, 0).applyQuaternion(view.quaternion);
      const camX = Math.round(right.dot(view.position) * density), camY = Math.round(up.dot(view.position) * density);
      pictures.newFrame();
      const key = manifest.aliases[state] ?? state, seen = { camX, camY, width, height, density };
      let use = null;
      if (spec) {
        const tiles = tilesOf(step, seen).slice(0, MOST_TILES), sets = texturesOf(key, step, tiles);
        if (!sets.includes(null)) use = { key, step, tiles, sets };
        else if (drawn && step / drawn.step <= MAX_UPSAMPLE) {
          // Until the pictures of the new hour or zoom are here, those of the last frame still do.
          const old = tilesOf(drawn.step, seen);
          const oldSets = old.length <= MOST_TILES ? texturesOf(drawn.key, drawn.step, old) : [null];
          if (!oldSets.includes(null)) use = { key: drawn.key, step: drawn.step, tiles: old, sets: oldSets };
        }
      }
      misses.reason = use ? '' : !state ? 'state' : !isMatching ? 'view' : !step ? 'step' : 'loading';
      if (misses.reason !== 'loading') awaitedSince = null;
      else awaitedSince ??= performance.now();
      ahead = [];
      if (next) isNextReady = !spec || getNextReady(key, seen);
      if (!use) return false;
      drawn = { key: use.key, step: use.step };
      if (!next) ahead = texturesOf(key, step, tilesOf(step, { ...seen, width: width + 2 * READY_MARGIN, height: height + 2 * READY_MARGIN }), { isPrefetch: true }).filter(Boolean);
      if (!pictures.isSending) tileLights.step([...use.sets, ...ahead], levelsNow());
      const shown = manifest.steps[use.step];
      forward.set(0, 0, -1).applyQuaternion(view.quaternion);
      const rangeNow = view.far - view.near;
      uniforms.camCell.value.set(camX, camY);
      uniforms.runSize.value.set(width, height);
      uniforms.phase.value.set(width % 2 ? 0 : 0.5, height % 2 ? 0 : 0.5); // where an art pixel's centre sits
      uniforms.origin.value.fromArray(shown.origin);
      uniforms.imgSize.value.fromArray(shown.size);
      uniforms.ratio.value = use.step / density;
      uniforms.depthA.value = (shown.depthFrom - forward.dot(view.position) - view.near) / rangeNow;
      uniforms.depthB.value = shown.depthRange / rangeNow;
      current = use.tiles.map(([tx, ty, size], i) => ({ textures: use.sets[i], origin: [tx * shown.tile, ty * shown.tile], size, rect: tileOnScreen(shown, { ...seen, ratio: use.step / density }, use.tiles[i]) }));
      const { roots, unseen, ...found } = surveyOn(scene);
      mixed = found.mixed;
      hidden = roots.filter(o => o.visible);
      putBack = leaveInPlace([...hidden, ...unseen.filter(o => !o.visible)]);
      for (const o of hidden) o.visible = false;
      for (const o of mixed) o.userData.showParts('moving');
      previousAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      return true;
    },
    /** Into the current target: the static office's colour (or normals) and depth. */
    draw(kind) {
      uniforms.isNormals.value = kind === 'normals' ? 1 : 0;
      const levels = levelsNow();
      covers.forEach(({ mesh, own }, i) => {
        mesh.visible = i < current.length;
        if (!mesh.visible) return;
        own.tSource.value = current[i].textures[kind];
        own.tDepth.value = current[i].textures.depth;
        own.tUnlit.value = current[i].textures.unlit ?? current[i].textures.colour; // a sampler needs a texture, read only when hasUnlit
        own.hasUnlit.value = tileLights.isSettled(current[i].textures, levels) ? 0 : 1;
        if (own.hasUnlit.value) own.swappedRows.value = tileLights.fill(current[i].textures, levels, own.roomLevel.value, own.swappedLevel.value);
        own.rect.value.fromArray(current[i].rect);
        own.tileOrigin.value.fromArray(current[i].origin);
        own.tileSize.value.fromArray(current[i].size);
      });
      renderer.render(coverScene, coverCamera);
    },
    end() {
      for (const o of hidden) o.visible = true;
      for (const o of mixed) o.userData.showParts('all');
      putBack();
      putBack = () => {};
      hidden = [];
      renderer.autoClear = previousAutoClear;
    }
  };
}

/** A short fingerprint of the map the pictures were made from (FNV-1a over its JSON). */
export function mapHash(map) {
  let hash = 2166136261;
  for (const char of JSON.stringify(map)) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
  return hash.toString(16);
}

const TV_OFFICE_BASE = './tv-office';
const MANIFEST_TIMEOUT_MS = 10_000;

/** The list of the pictures made at build time, or null when there are none of the map with this mapHash. */
export async function loadTvManifest(key, base = TV_OFFICE_BASE) {
  const manifest = await fetch(`${base}/manifest.json`, { signal: AbortSignal.timeout(MANIFEST_TIMEOUT_MS) }).then(r => r.ok ? r.json() : null).catch(() => null);
  return manifest?.mapKey === key ? manifest : null;
}

/** TV mode: use the pictures of the manifest. Whenever they do not fit the moment (see pickState), the live scene is drawn. */
export function installTvOffice(viewer, manifest, base = TV_OFFICE_BASE) {
  // The shadows are in the pictures; the live figures would only add their own, for a whole pass more.
  // shortcut: without pictures for the moment the live office has no sun shadows either; they are rebuilt before MAX_AGE_DAYS.
  viewer.rig.renderer.shadowMap.enabled = false;
  viewer.rig.pixelArt.setBackdrop(createOfficeBackdrop({
    renderer: viewer.rig.renderer, manifest, base,
    stateOf: () => viewer.clockState ? pickState(manifest, viewer.clockState) : null,
    roomLevel: viewer.localLights?.roomLevel,
    areLightsOn: () => (viewer.clockState?.officeDarkMinutes ?? 1) > 0
  }));
}
