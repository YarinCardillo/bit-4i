// The picker's pictures: every family and species drawn by the game's own figure builder, one still each.
import * as THREE from 'three';
import { FAMILIES, VARIANTS } from '../shared/agent-look.js';
import { createFamilyFigure } from '../scene/figure-families.js';
import { installFaces } from '../scene/germoglio-face.js';

const WIDTH_M = 1.1, HEIGHT_M = 1.55, CENTRE_Y = 0.7;
const ELEVATION = 0.5, TURN = -0.5; // radians: the camera's height over the floor, and how far the figure turns from it
const MAX_PIXEL_RATIO = 3;

/** @type {Map<string, Promise<Map<string, string>>>} */
const cache = new Map();

export const thumbnailKey = ({ family, species }) => `${family}:${species}`;

/**
 * One PNG address for every family and species, keyed "family:species". Drawn once per width and pixel ratio.
 * @param {number} cssWidth the picture's width on screen, in CSS pixels
 */
export function modelThumbnails(cssWidth) {
  const pixelRatio = Math.min(MAX_PIXEL_RATIO, Math.max(1, Math.ceil(globalThis.devicePixelRatio ?? 1)));
  const key = `${cssWidth}@${pixelRatio}`;
  if (!cache.has(key)) cache.set(key, Promise.resolve().then(() => draw(cssWidth, pixelRatio)).catch(error => { cache.delete(key); throw error; }));
  return cache.get(key);
}

function draw(cssWidth, pixelRatio) {
  const width = Math.round(cssWidth * pixelRatio), height = Math.round(width * HEIGHT_M / WIDTH_M);
  const density = width / WIDTH_M; // art pixels per metre, which the face layer wants
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: false, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  const camera = new THREE.OrthographicCamera(-WIDTH_M / 2, WIDTH_M / 2, HEIGHT_M / 2, -HEIGHT_M / 2, 0.1, 60);
  const target = new THREE.Vector3(0, CENTRE_Y, 0);
  camera.position.set(0, Math.sin(ELEVATION), Math.cos(ELEVATION)).multiplyScalar(20).add(target);
  camera.lookAt(target);
  camera.updateMatrixWorld();
  const pictures = new Map();
  try {
    for (const family of FAMILIES) for (const species of VARIANTS[family]) {
      const scene = new THREE.Scene();
      const sun = new THREE.DirectionalLight('#ffffff', 1.2);
      sun.position.set(2, 4, 3);
      scene.add(new THREE.AmbientLight('#ffffff', 1.1), sun);
      const figure = createFamilyFigure({ family, species }, { seed: 'picker' });
      figure.root.rotation.y = TURN;
      scene.add(figure.root);
      installFaces(scene, () => ({ density, night: 0 }));
      scene.updateMatrixWorld(true);
      renderer.render(scene, camera);
      pictures.set(thumbnailKey({ family, species }), canvas.toDataURL('image/png'));
      figure.dispose();
    }
  } finally {
    renderer.dispose();
    renderer.forceContextLoss();
  }
  return pictures;
}
