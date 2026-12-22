// The faces of all figures of a scene, drawn at art resolution so both eyes always get the same
// pixels, and all in one mesh: one draw call however many agents there are. Every eye is a quad of its own on the
// head (figure-eyes.js says where); only the MCP card, which has no canvas, takes the flat front view below.
import * as THREE from 'three';
import { FACE_AT, figureNight, liveFigures, screenDoor } from './germoglio.js';
import { CELL, EYE_UNIT, centreOf, drawFeature, drawRim, outlineOf, reachAlong, placeInside, rimMargin, spotsOf } from './figure-eyes.js';

const INK = '#33202e', SHINE = '#fff3df', FRAME = '#6d7394';
const COLS = 14, ROWS = 8; // art pixels of the flat face at the smallest scale
const ATLAS = 1024, PER_ROW = Math.floor(ATLAS / CELL), CELLS = PER_ROW * PER_ROW;
const CLEAR = 0.01; // metres in front of the head's own nearest point
const EDGE_ON = 0.05; // a head turned this nearly side-on (about 3 degrees) shows no face: the eyes would be a line
const MIN_FACING = 0.12; // a feature facing the camera less than this (about 83 degrees away) is edge-on
const MOUTH_FACING = Math.cos(0.7); // a head turned further than this shows no mouth
const HEAD_REACH = 1; // metres: no head reaches further from its joint
const SAME_PIXEL = 1e-3; // of a pixel: how far off a whole one the camera's move may be by rounding
const SPARE_CELLS = 64; // a frame needs a few dozen new cells at most
const MOST_QUADS = 5; // two eyes, two cheeks and a mouth
// The expressions the poses name, as the shape of an eye; the rest are shapes already.
const SHAPE_OF = { left: 'open', right: 'open', up: 'open', down: 'open', happy: 'open', blink: 'slit' };
const SHIFT_OF = { left: [-1, 0], right: [1, 0], up: [0, 1], down: [0, -1] }; // a glance, in units; up is towards the top of the screen

/**
 * Draws the flat front face into a context whose origin is the top left of its COLS x ROWS times s cell: two dark
 * capsule eyes, 2 wide to 3 tall, each with a warm-white catchlight. There is no mouth and there are no cheeks.
 */
export function drawFace(g, expr, s, hasGlasses = false) {
  const px = (colour, x, y, w, h) => { g.fillStyle = colour; g.fillRect(x, y, w, h); };
  const width = COLS * s, eyeW = s, eyeH = Math.round(1.5 * s), space = (hasGlasses ? 3 : 2) * s; // two rims need the room
  const left = Math.floor((width - (2 * eyeW + space)) / 2), top = 2 * s;
  const shiftX = expr === 'left' ? -s : expr === 'right' ? s : 0;
  const shiftY = expr === 'down' ? s : expr === 'up' ? -s : 0;
  if (hasGlasses) {
    const t = Math.max(1, s / 2); // the rim, and the skin left between it and the eye
    for (let i = 0; i < 2; i++) {
      const x = left + i * (eyeW + space) - 2 * t, y = top - 2 * t, w = eyeW + 4 * t, h = eyeH + 4 * t;
      px(FRAME, x, y, w, t);
      px(FRAME, x, y + h - t, w, t);
      px(FRAME, x, y, t, h);
      px(FRAME, x + w - t, y, t, h);
    }
    px(FRAME, left + eyeW + 2 * t, top, Math.max(0, space - 4 * t), t);
  }
  for (let i = 0; i < 2; i++) {
    const x = left + i * (eyeW + space) + shiftX, y = top + shiftY;
    if (expr === 'blink') px(INK, x, top + eyeH - Math.ceil(s / 2), eyeW, Math.ceil(s / 2));
    else {
      px(INK, x, y, eyeW, eyeH);
      if (s >= 2) px(SHINE, x, y + (s >= 4 ? 1 : 0), s / 2, s / 2); // upper left, as the models have it
      if (s >= 4) for (const cx of [x, x + eyeW - 1]) for (const cy of [y, y + eyeH - 1]) g.clearRect(cx, cy, 1, 1); // round corners
    }
  }
}

// The MCP card has no canvas to paint on: a face pixel there is 1/24 m, about one of its art pixels.
const FLAT_SCALE = 2, FLAT_PIXEL = 1 / 24;

/**
 * The face seen from the front as flat rectangles in the head's space, grouped by colour, for a renderer
 * that only draws triangles.
 * @returns {{ colour: string, rects: number[][] }[]} each rect is four corners, counter-clockwise, as 12 numbers
 */
export function flatFace({ expr, hasGlasses }) {
  const colours = new Map();
  const context = {
    fillStyle: '',
    fillRect(x, y, w, h) {
      const colour = this.fillStyle;
      if (!colours.has(colour)) colours.set(colour, []);
      const left = FACE_AT.x + (x - COLS * FLAT_SCALE / 2) * FLAT_PIXEL, right = left + w * FLAT_PIXEL;
      const top = FACE_AT.y - (y - ROWS * FLAT_SCALE / 2) * FLAT_PIXEL, bottom = top - h * FLAT_PIXEL;
      // The highlight lies on the eye: a centimetre nearer, so a depth test keeps it.
      const z = FACE_AT.z + (colour === SHINE ? 0.01 : 0);
      colours.get(colour).push([left, bottom, z, right, bottom, z, right, top, z, left, top, z]);
    }
  };
  drawFace(context, expr, FLAT_SCALE, hasGlasses);
  return [...colours].map(([colour, rects]) => ({ colour, rects }));
}

function isShown(object, scene) {
  for (; object; object = object.parent) {
    if (object === scene) return true;
    if (!object.visible) return false;
  }
  return false;
}

/**
 * Draws the faces of the figures in this scene before every render of it.
 * @param {THREE.Scene} scene
 * @param {() => { density: number, night: number }} view art pixels per metre, and the night from 0 to 1
 * @param {() => HTMLCanvasElement} [createCanvas]
 */
export function installFaces(scene, view, createCanvas = () => document.createElement('canvas')) {
  const canvas = createCanvas();
  canvas.width = canvas.height = ATLAS;
  const context = canvas.getContext('2d');
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.magFilter = atlas.minFilter = THREE.NearestFilter;
  atlas.generateMipmaps = false;
  atlas.colorSpace = THREE.SRGBColorSpace;
  let cells = new Map();
  const material = new THREE.MeshBasicMaterial({ map: atlas, alphaTest: 0.3, transparent: true, depthWrite: false });
  const geometry = new THREE.BufferGeometry();
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'figure-faces';
  mesh.frustumCulled = false;
  mesh.userData.noOutline = true;
  scene.add(mesh);
  // The faces of covered agents once more, over whoever hides them, like the rest of their ghost.
  const ghostMaterial = screenDoor(material.clone());
  ghostMaterial.depthFunc = THREE.GreaterDepth;
  const ghost = new THREE.Mesh(new THREE.BufferGeometry(), ghostMaterial);
  ghost.name = 'figure-faces-ghost';
  ghost.frustumCulled = false;
  ghost.userData.noOutline = true;
  mesh.add(ghost);
  let capacity = 0;

  function reserve(count) {
    if (count <= capacity) return;
    capacity = Math.max(count, 2 * capacity, 16);
    geometry.dispose();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(capacity * 12), 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(capacity * 8), 2).setUsage(THREE.DynamicDrawUsage));
    geometry.setIndex(Array.from({ length: capacity }, (_, i) => [0, 2, 1, 2, 3, 1].map(corner => corner + i * 4)).flat());
    ghost.geometry.dispose();
    ghost.geometry.setAttribute('position', geometry.getAttribute('position'));
    ghost.geometry.setAttribute('uv', geometry.getAttribute('uv'));
    ghost.geometry.setIndex(geometry.getIndex());
  }

  /** The cell of the atlas holding a feature, drawn the first time it is wanted. */
  function cellOf(feature) {
    const key = [feature.name, feature.shape, feature.w, feature.h, feature.unit, feature.margin, feature.ink, feature.hasTwinShine, feature.side, feature.colour].join('|');
    let cell = cells.get(key);
    if (cell === undefined) {
      cell = cells.size;
      cells.set(key, cell);
      context.save();
      context.translate((cell % PER_ROW) * CELL, Math.floor(cell / PER_ROW) * CELL);
      context.clearRect(0, 0, CELL, CELL);
      drawFeature(context, feature);
      if (feature.margin) drawRim(context, feature);
      context.restore();
      atlas.needsUpdate = true;
    }
    return cell;
  }

  const right = new THREE.Vector3(), up = new THREE.Vector3(), toCamera = new THREE.Vector3(), flat = new THREE.Vector3();
  const position = new THREE.Vector3(), quaternion = new THREE.Quaternion(), scale = new THREE.Vector3(), inverse = new THREE.Quaternion();
  const sight = new THREE.Vector3(), point = new THREE.Vector3(), normal = new THREE.Vector3(), corner = new THREE.Vector3(), centre = new THREE.Vector3();
  const headRight = new THREE.Vector3(), headUp = new THREE.Vector3();

  /** Whether a head is wholly beside the view, so its face need not be worked out. */
  function isOutOfView({ head }, camera) {
    point.setFromMatrixPosition(head.matrixWorld).sub(camera.position);
    const x = point.dot(right), y = point.dot(up);
    return x < camera.left - HEAD_REACH || x > camera.right + HEAD_REACH || y < camera.bottom - HEAD_REACH || y > camera.top + HEAD_REACH;
  }

  /**
   * Where a figure's features go and at what depth, for a view of `density` with its pixel `phase`. Null when none shows.
   * @returns {{ depth: number, quads: { drawn: any, x: number, y: number, width: number, height: number }[] } | null} x and y in pixels from the camera
   */
  function layOut(figure, camera, density, [phaseX, phaseY]) {
    const spec = figure.eyes;
    figure.head.matrixWorld.decompose(position, quaternion, scale);
    normal.set(0, 0, 1).applyQuaternion(quaternion);
    const turn = Math.atan2(normal.dot(right), normal.dot(flat)); // of the head, about the vertical: a head thrown back still shows its face
    if (Math.cos(turn) <= EDGE_ON) return null; // a face turned away shows nothing, not even its cheek
    inverse.copy(quaternion).invert();
    headRight.copy(right).applyQuaternion(inverse);
    headUp.copy(up).applyQuaternion(inverse);
    const pixelsOf = p => { point.copy(p).applyMatrix4(figure.head.matrixWorld).sub(camera.position); return [point.dot(right) * density, point.dot(up) * density]; };
    const outline = outlineOf(spec.surface, pixelsOf, [headRight.toArray(), headUp.toArray()], scale.x * density);
    // Quads lie at the depth of the head's nearest point to the camera, so that only what is in front of the head hides them.
    sight.copy(toCamera).applyQuaternion(inverse);
    const depth = centre.copy(centreOf(spec.surface)).applyMatrix4(figure.head.matrixWorld).dot(toCamera) + reachAlong(spec.surface, sight) * scale.x + CLEAR;
    const { expr, hasGlasses } = figure.face;
    const shift = SHIFT_OF[expr] ?? [0, 0];
    let shape = SHAPE_OF[expr] ?? (expr === 'work' ? spec.working : expr);
    if (shape === 'glyph' && density * EYE_UNIT < 2) shape = 'dot'; // a chevron needs pixels
    const eyeUnits = shape === 'open' ? spec.units : spec.shapes[shape] ?? spec.units, eyeW = spec.units[0];
    const spots = spotsOf(spec);
    const features = [...spots.eyes.map((spot, i) => ({ ...spot, name: 'eye', side: i ? 1 : -1, units: eyeUnits, ink: spec.ink, shape })),
      ...spots.decals.map(spot => ({ ...spot, side: Math.sign(spot.x), ink: spec.ink }))];
    const inSight = features.flatMap(feature => {
      const side = Math.atan2(feature.normal.x, feature.normal.z), c = Math.cos(turn + side); // how squarely the feature faces the camera
      if (c < (feature.name === 'mouth' ? MOUTH_FACING : MIN_FACING)) return [];
      const squareness = Math.min(1, c / Math.cos(side)); // at rest a feature has its full size, wherever on the head it sits
      let [x, y] = pixelsOf(feature.at);
      if (feature.name === 'eye') { x += shift[0] * EYE_UNIT * density * squareness; y += shift[1] * EYE_UNIT * density; }
      return [{ ...feature, x, y, w: Math.max(1, Math.round(feature.units[0] * EYE_UNIT * density * squareness)), h: Math.max(1, Math.round(feature.units[1] * EYE_UNIT * density)) }];
    });
    // An eye near the edge of the head moves in until it lies on it; where there is no room for that, both shrink together.
    const reach = Math.ceil(EYE_UNIT * density), placements = new Map(); // each feature is placed once per size
    const placeOf = feature => {
      const known = placements.get(feature);
      if (known?.w === feature.w && known.h === feature.h) return known.place;
      const place = placeInside(outline, feature, [phaseX, phaseY], reach);
      placements.set(feature, { w: feature.w, h: feature.h, place });
      return place;
    };
    const pair = inSight.filter(({ name }) => name === 'eye');
    while (pair.some(eye => Math.max(eye.w, eye.h) > 1 && !placeOf(eye))) {
      const isTall = pair.some(({ w, h }) => h > 1 && h >= w);
      for (const eye of pair) if (isTall) eye.h--; else eye.w = Math.max(1, eye.w - 1);
    }
    const areTouching = () => {
      const [first, second] = pair.map(placeOf);
      return Boolean(first && second) && Math.abs(first.x - second.x) < Math.max(pair[0].w, pair[1].w);
    };
    while (areTouching() && pair.some(({ w }) => w > 1)) for (const eye of pair) eye.w = Math.max(1, eye.w - 1);
    // Two eyes that still run into each other, on a head nearly side-on, are one: the nearer.
    const hidden = areTouching() ? pair[sight.dot(pair[0].at) > sight.dot(pair[1].at) ? 1 : 0] : null;
    for (const cheek of inSight.filter(({ name }) => name === 'cheek')) while (cheek.w > 0 && !placeInside(outline, cheek, [phaseX, phaseY], 0)) cheek.w--; // it keeps its place under the eye
    const quads = [];
    for (const feature of inSight) {
      const { w, h } = feature, isEye = feature.name === 'eye', place = feature === hidden || !w ? null : placeOf(feature);
      const margin = isEye && hasGlasses ? rimMargin(Math.round(eyeW * EYE_UNIT * density)) : 0;
      if (!place || w + 2 * margin > CELL || h + 2 * margin > CELL) continue;
      const drawn = { ...feature, w, h, margin, unit: density * EYE_UNIT, hasTwinShine: spec.hasTwinShine, shape: isEye ? shape : 'open' };
      quads.push({ drawn, x: place.x - margin, y: place.y - margin, width: w + 2 * margin, height: h + 2 * margin });
    }
    return { depth, quads };
  }

  // Scenes are rendered twice a frame, figures move on twos and the camera by whole art pixels: most renders find a face
  // where it was, or as many whole pixels aside as the camera moved.
  const layouts = new WeakMap(), NO_SHIFT = { x: 0, y: 0 };
  function layoutOf(figure, camera, density, phase) {
    const key = [...figure.head.matrixWorld.elements, ...camera.matrixWorld.elements.slice(0, 12), density, ...phase, figure.face.expr, figure.face.hasGlasses];
    const at = { x: camera.position.dot(right) * density, y: camera.position.dot(up) * density };
    const known = layouts.get(figure);
    if (known && key.every((value, i) => value === known.key[i])) {
      const shift = { x: known.at.x - at.x, y: known.at.y - at.y };
      const whole = { x: Math.round(shift.x), y: Math.round(shift.y) };
      if (Math.hypot(shift.x - whole.x, shift.y - whole.y) < SAME_PIXEL) return { layout: known.layout, shift: whole };
    }
    const layout = layOut(figure, camera, density, phase);
    layouts.set(figure, { key, at, layout });
    return { layout, shift: NO_SHIFT };
  }

  const before = scene.onBeforeRender;
  scene.onBeforeRender = function (renderer, rendered, camera, target) {
    before.call(this, renderer, rendered, camera, target);
    const { density, night } = view();
    figureNight.value = night;
    material.color.setRGB(1 - 0.3 * night, 1 - 0.32 * night, 1 - 0.22 * night);
    right.setFromMatrixColumn(camera.matrixWorld, 0);
    up.setFromMatrixColumn(camera.matrixWorld, 1);
    toCamera.setFromMatrixColumn(camera.matrixWorld, 2);
    flat.set(toCamera.x, 0, toCamera.z).normalize();
    reserve(liveFigures.size * MOST_QUADS);
    if (!capacity) return;
    if (cells.size > CELLS - SPARE_CELLS) { cells = new Map(); context.clearRect(0, 0, ATLAS, ATLAS); } // the atlas is full: draw what is in use again
    const { left, right: edge, top, bottom } = /** @type {THREE.OrthographicCamera} */ (camera);
    // Pixel edges are half a pixel off the camera's centre when the view has an odd number of them.
    const phaseX = (Math.round((edge - left) * density) % 2) / 2, phaseY = (Math.round((top - bottom) * density) % 2) / 2;
    const positions = geometry.getAttribute('position'), uvs = geometry.getAttribute('uv');
    let count = 0, covered = 0;
    // Covered agents first: the ghost draws that leading run again.
    const isCovered = figure => Boolean(figure.root.userData.isCovered);
    for (const figure of [...liveFigures].sort((a, b) => Number(isCovered(b)) - Number(isCovered(a)))) {
      const spec = figure.eyes;
      if (!spec || !isShown(figure.head, scene)) continue;
      if (isOutOfView(figure, camera)) continue;
      const { layout, shift } = layoutOf(figure, camera, density, [phaseX, phaseY]);
      if (!layout) continue;
      const { depth, quads } = layout;
      for (const { drawn, x, y, width, height } of quads) {
        const index = cellOf(drawn);
        const u = (index % PER_ROW) * CELL, v = Math.floor(index / PER_ROW) * CELL;
        for (let i = 0; i < 4; i++) {
          const isRight = i % 2, isBottom = i > 1;
          corner.copy(camera.position).addScaledVector(right, (x + shift.x + (isRight ? width : 0)) / density).addScaledVector(up, (y + shift.y + (isBottom ? 0 : height)) / density);
          corner.addScaledVector(toCamera, depth - corner.dot(toCamera));
          positions.setXYZ(count * 4 + i, corner.x, corner.y, corner.z);
          uvs.setXY(count * 4 + i, (u + (isRight ? width : 0)) / ATLAS, 1 - (v + (isBottom ? height : 0)) / ATLAS);
        }
        count++;
        if (isCovered(figure)) covered++;
      }
    }
    geometry.setDrawRange(0, count * 6);
    ghost.geometry.setDrawRange(0, covered * 6);
    ghost.visible = covered > 0;
    ghostMaterial.color.copy(material.color);
    positions.needsUpdate = uvs.needsUpdate = true;
  };
  return mesh;
}
