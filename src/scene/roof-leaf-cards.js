import * as THREE from 'three';

const CARD_SIZE = 32;
// Four transparent texels around the mask accommodate the exported UV offsets.
const MARGIN = 4;
const ATLAS_SIZE = CARD_SIZE + 2 * MARGIN;
const FIRST_CARD_COLUMN = 2;
/** @type {[number, number, number, number, number][]} */
const CARD_LEAVES = [
  // Tip and stem in atlas pixels, then the half width of the blade.
  [5, 24, 17, 7, 3.8], [4, 12, 17, 12, 3.1], [12, 29, 19, 12, 4.3],
  [24, 30, 20, 13, 3.8], [30, 24, 20, 11, 3.7], [30, 12, 19, 7, 3.1],
  [23, 5, 17, 8, 3.2], [12, 18, 19, 6, 3.2]
];

/** Fill opaque geometry with one white texel. Fit the cards' UVs into the rest of the atlas. */
export function leafCardUvs(count, source) {
  const uv = new THREE.Float32BufferAttribute(count * 2, 2);
  for (let i = 0; i < count; i++) {
    const u = source ? MARGIN + FIRST_CARD_COLUMN + (CARD_SIZE - FIRST_CARD_COLUMN - 1) * source.getX(i) : 0;
    // glTF UVs start at the top. The procedural atlas is drawn from the bottom up.
    const v = source ? MARGIN + (CARD_SIZE - 1) * (1 - source.getY(i)) : 0;
    uv.setXY(i, (u + 0.5) / ATLAS_SIZE, (v + 0.5) / ATLAS_SIZE);
  }
  return uv;
}

function isInLeaf(x, y, [tipX, tipY, stemX, stemY, width]) {
  const dx = tipX - stemX, dy = tipY - stemY;
  const length = Math.hypot(dx, dy), px = x - stemX, py = y - stemY;
  const along = (px * dx + py * dy) / (length * length);
  if (along <= 0 || along >= 1) return false;
  const across = Math.abs(px * dy - py * dx) / length;
  const serration = Math.floor(along * 11) % 2 === 0 ? 1 : 0.77;
  return across < width * Math.sin(Math.PI * along) * serration;
}

let mask;

/** White RGB leaves palette colours intact. The binary alpha feeds both the colour and shadow passes. */
export function roofLeafCutout() {
  if (!mask) {
    const rgba = new Uint8Array(ATLAS_SIZE * ATLAS_SIZE * 4).fill(255);
    for (let alpha = 7; alpha < rgba.length; alpha += 4) rgba[alpha] = 0;
    for (let y = 0; y < CARD_SIZE; y++) {
      for (let x = FIRST_CARD_COLUMN; x < CARD_SIZE; x++) {
        if (CARD_LEAVES.some(leaf => isInLeaf(x, y, leaf))) {
          rgba[((y + MARGIN) * ATLAS_SIZE + x + MARGIN) * 4 + 3] = 255;
        }
      }
    }
    mask = new THREE.DataTexture(rgba, ATLAS_SIZE, ATLAS_SIZE);
    mask.needsUpdate = true;
  }
  return { map: mask, alphaTest: 0.5, dithering: false, alphaToCoverage: false, alphaHash: false };
}

/** Material used by the tree crowns and climbing foliage, with colour baked into the vertices. */
export function createLeafCardMaterial() {
  return new THREE.MeshLambertMaterial({ ...roofLeafCutout(), vertexColors: true, name: 'roofLeafCards' });
}

/** Sample the same nearest-neighbour mask as a leaf or blossom card. */
export function isOpaqueLeafUv(atlas, u, v) {
  const { data, width, height } = atlas.image;
  const x = Math.floor(u * width), y = Math.floor(v * height);
  const pixel = y * width + x;
  return x >= 0 && x < width && y >= 0 && y < height &&
    data[atlas.format === THREE.RedFormat ? pixel : pixel * 4 + 3] !== 0;
}
