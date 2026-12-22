// The "Add" sheet: one card per kind of block and per furniture model, with a pixel-art picture
// rendered from its own geometry. Tapping a card asks the editor to place a new block.
import * as THREE from 'three';
import { h } from '../ui/dom.js';
import { openSheet } from '../ui/sheet.js';
import { FURNITURE } from '../shared/furniture.js';
import { KINDS } from '../shared/kinds-schema.js';
import { buildEntry } from '../scene/blocks.js';
import { footprintOf } from '../scene/organic.js';
import { officeFurniture } from '../shared/office.js';
import { shown, text } from '../ui/strings.js';

const THUMB_PX = 56;
const CATEGORY_ORDER = ['Arredo', 'Tech', 'Verde', 'Luci', 'Oggetti', 'Persone', 'Struttura'];

// key: what the card is for, a kind or the name of a model. A kind never shares it with a model; an office's model may take the
// name of the engine's furniture, and then its card replaces the engine's (cardsWith).
const ITEMS = [
  ...Object.entries(KINDS).filter(([, { inCatalogue }]) => inCatalogue !== false).map(([kind, { name, category }]) => ({ key: kind, kind, name, category, model: undefined, starts: {} })),
  // A floor lamp is not drawn under a room's ceiling lights: placed from here it would vanish.
  ...Object.entries(FURNITURE).filter(([model]) => model !== 'floor-lamp').map(([model, { kind, name, category, starts }]) => ({ key: model, kind, name, category, model, starts }))
];

/** The office's own models, each starting at its own size; none until they are loaded. */
const officeItems = () => officeFurniture().flatMap(model => {
  const box = footprintOf({ model, at: [0, 0, 0] });
  if (!box) return [];
  const parts = [{ mat: 'whiteFurn', size: box.getSize(new THREE.Vector3()).toArray(), at: box.getCenter(new THREE.Vector3()).toArray() }];
  return [{ key: model, kind: 'custom', name: model, category: 'Oggetti', model, starts: { category: 'Oggetti', parts } }];
});

/** The engine's cards with the office's: a model of the office named like the engine's furniture shows once, as the office's. */
export const cardsWith = (engine, own) => [...engine.filter(({ key }) => !own.some(item => item.key === key)), ...own];

/** Renders one small isometric picture per item with the viewer's renderer. Returns key -> data URL. */
function renderThumbnails(renderer, items) {
  const target = new THREE.WebGLRenderTarget(THUMB_PX, THUMB_PX);
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight('#ffffff', '#3b496b', 1.1));
  const sun = new THREE.DirectionalLight('#fff7ed', 1.4);
  sun.position.set(-3, 6, 4);
  scene.add(sun);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 100);
  const pixels = new Uint8Array(THUMB_PX * THUMB_PX * 4);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = THUMB_PX;
  const ctx = canvas.getContext('2d');
  const previousClear = renderer.getClearColor(new THREE.Color());
  const previousAlpha = renderer.getClearAlpha();
  renderer.setClearColor('#000000', 0);

  const out = {};
  for (const { key, kind, model, starts } of items) {
    const group = new THREE.Group();
    buildEntry(group, { kind, model, ...starts });
    scene.add(group);
    const box = new THREE.Box3().setFromObject(group);
    if (box.isEmpty()) {
      scene.remove(group);
      continue;
    }
    const center = box.getCenter(new THREE.Vector3());
    const radius = box.getSize(new THREE.Vector3()).length() / 2;
    camera.left = camera.bottom = -radius;
    camera.right = camera.top = radius;
    camera.position.copy(center).add(new THREE.Vector3(-1, 0.9, 1).normalize().multiplyScalar(radius * 4));
    camera.lookAt(center);
    camera.updateProjectionMatrix();
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, THUMB_PX, THUMB_PX, pixels);
    const image = ctx.createImageData(THUMB_PX, THUMB_PX);
    for (let y = 0; y < THUMB_PX; y++) {
      image.data.set(pixels.subarray((THUMB_PX - 1 - y) * THUMB_PX * 4, (THUMB_PX - y) * THUMB_PX * 4), y * THUMB_PX * 4);
    }
    ctx.putImageData(image, 0, 0);
    out[key] = canvas.toDataURL();
    scene.remove(group);
  }
  renderer.setRenderTarget(null);
  renderer.setClearColor(previousClear, previousAlpha);
  target.dispose();
  return out;
}

/**
 * @param {THREE.WebGLRenderer} renderer
 * @param {(kind: string, model: string | undefined, item: { name: string, starts: Record<string, any> }) => void} onPick
 */
export function createCatalogue(renderer, onPick) {
  let thumbs = null, items = ITEMS;

  return {
    open() {
      if (!thumbs) {
        items = cardsWith(ITEMS, officeItems());
        thumbs = renderThumbnails(renderer, items);
      }
      /** @type {any[]} */
      const byCategory = CATEGORY_ORDER.map((cat) => [cat, items.filter(({ key, category }) => thumbs[key] && category === cat)]).filter(([, list]) => list.length);
      const body = byCategory.map(([cat, list]) => h('div', { class: 'group' },
        h('div', { class: 'group-label' }, shown(cat)),
        h('div', { class: 'catalogue-grid' }, list.map(({ key, kind, model, name, starts }) => h('button', {
          class: 'catalogue-card', type: 'button', dataset: { kind, ...(model && { model }) }, onClick: () => onPick(kind, model, { name: shown(name), starts })
        }, h('img', { src: thumbs[key], alt: '', width: THUMB_PX, height: THUMB_PX }), h('span', {}, shown(name)))))));
      openSheet({ key: 'catalogue', title: text('add'), body });
    }
  };
}
