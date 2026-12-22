// Browser side of germoglio-eyes.editor.spec.js: draws one figure at art resolution, as the game does, and
// measures where its two eyes sit between the edges of the visible head.
import * as THREE from 'three';
import { createGermoglio } from '../../src/scene/germoglio.js';
import { installFaces } from '../../src/scene/germoglio-face.js';
import { creatureFigure } from '../../src/viewer/game-creatures.js';

const BACKGROUND = [232, 226, 212], ELEVATION = 0.5, WIDTH_M = 1.3, HEIGHT_M = 1.7, CENTRE_Y = 0.62;
const INK_TOLERANCE = 8;
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setPixelRatio(1);

function build({ species, isGame, family }) {
  if (family) { const root = creatureFigure({ agentId: 'eyes', equippedBySlot: { form: undefined }, crowned: false, model: { family, species } }); return { root, dispose: root.userData.dispose }; }
  if (isGame) { const root = creatureFigure({ agentId: 'eyes', equippedBySlot: { form: 'mint' }, crowned: false }); return { root, dispose: root.userData.dispose }; }
  const figure = createGermoglio({ species });
  return { figure, root: figure.root, dispose: figure.dispose };
}

/** Pixels of one view, the camera on the art grid as the game snaps it. `turn` turns the figure, in degrees; without its face, the bare head. */
function draw(spec, turn, density, hasFace = true) {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(`rgb(${BACKGROUND})`);
  scene.add(new THREE.AmbientLight('#ffffff', 1.1));
  const item = build(spec);
  item.root.rotation.y = -turn * Math.PI / 180;
  scene.add(item.root);
  if (hasFace) installFaces(scene, () => ({ density, night: 0 }));
  const width = Math.round(WIDTH_M * density), height = Math.round(HEIGHT_M * density);
  renderer.setSize(width, height, false);
  const camera = new THREE.OrthographicCamera(-width / (2 * density), width / (2 * density), height / (2 * density), -height / (2 * density), 0.1, 60);
  const target = new THREE.Vector3(0, CENTRE_Y, 0);
  camera.position.set(0, Math.sin(ELEVATION), Math.cos(ELEVATION)).multiplyScalar(20).add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion), up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const x = right.dot(camera.position) * density, y = up.dot(camera.position) * density;
  camera.position.addScaledVector(right, -(x - Math.round(x)) / density).addScaledVector(up, -(y - Math.round(y)) / density);
  camera.updateMatrixWorld();
  scene.updateMatrixWorld(true);
  renderer.render(scene, camera);
  const copy = document.createElement('canvas');
  copy.width = width; copy.height = height;
  copy.getContext('2d').drawImage(renderer.domElement, 0, 0);
  item.dispose?.();
  return copy;
}

const isInk = (ink, data, i) => ink.every((value, k) => Math.abs(data[i + k] - value) < INK_TOLERANCE);
/** The ink of a figure's eyes as rgb, and whether a mouth is drawn in it too. */
function eyesOf(spec) {
  const item = build(spec), { ink, decals } = (item.root.userData.agent ?? item.figure).eyes;
  item.dispose?.();
  return { ink: [1, 3, 5].map(at => parseInt(ink.slice(at, at + 2), 16)), hasMouth: Boolean(decals?.length) };
}
const isBackground = (data, i) => BACKGROUND.every((value, k) => data[i + k] === value);

/** The two eyes' distances to the head's edges on the eyes' row, and the eyes' tops, in art pixels. */
window.measureEyes = ({ spec, turn, density }) => {
  const canvas = draw(spec, turn, density), { width, height } = canvas;
  const data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
  let top = height, bottom = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (!isBackground(data, (y * width + x) * 4)) { top = Math.min(top, y); bottom = Math.max(bottom, y); }
  const headLimit = top + (bottom - top) * 0.55;
  const { ink, hasMouth } = eyesOf(spec);
  const eyes = []; // columns of ink in the head's upper part, grouped into two runs
  const columns = new Map();
  let firstRow = Infinity; // of the eyes: the mouth, in the same ink, starts below them
  for (let y = Math.ceil(top); y < headLimit; y++) for (let x = 0; x < width; x++) {
    if (!isInk(ink, data, (y * width + x) * 4) || (hasMouth && y >= firstRow + density / 6)) continue;
    firstRow = Math.min(firstRow, y);
    columns.set(x, Math.min(columns.get(x) ?? y, y));
  }
  for (const x of [...columns.keys()].sort((a, b) => a - b)) {
    const last = eyes.at(-1);
    if (last && x - last.x1 <= 1) { last.x1 = x; last.top = Math.min(last.top, columns.get(x)); } else eyes.push({ x0: x, x1: x, top: columns.get(x) });
  }
  if (eyes.length !== 2) return { eyes: eyes.length };
  // Eyes drawn on a screen: the pixels just beside and above each eye must be the screen's warm white, not the shell.
  const isScreen = (x, y) => { const i = (y * width + x) * 4; return data[i] > 150 && data[i] > data[i + 2] + 10; }; // warm and light: the shell is blue
  const onScreen = eyes.every(eye => isScreen(eye.x0 - 1, Math.round(eye.top + 1)) && isScreen(eye.x1 + 1, Math.round(eye.top + 1)) && isScreen(eye.x0, eye.top - 1));
  // The head's edges without the face: an eye hanging over the edge gives a negative distance.
  const bare = draw(spec, turn, density, false).getContext('2d').getImageData(0, 0, width, height).data;
  const row = Math.round(eyes[0].top + 1);
  let headLeft = null, headRight = null;
  for (let x = 0; x < width; x++) if (!isBackground(bare, (row * width + x) * 4)) { headLeft ??= x; headRight = x; }
  return { eyes: 2, onScreen, left: eyes[0].x0 - headLeft, right: headRight - eyes[1].x1, tops: [eyes[0].top, eyes[1].top] };
};

/** The view as a PNG, for the photos. */
window.photograph = ({ spec, turn, density, box, up }) => {
  const canvas = draw(spec, turn, density), [x, y, w, h] = box;
  const out = document.createElement('canvas');
  out.width = w * up; out.height = h * up;
  const g = out.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.drawImage(canvas, x, y, w, h, 0, 0, w * up, h * up);
  return out.toDataURL('image/png');
};
window.isReady = true;
