import * as THREE from 'three';

export const TILE_METRES = 4;
export const TILE_SIZE = TILE_METRES * 24;
const mod = (n, period) => ((n % period) + period) % period;
// The lawn covers whole courtyards: a 16 m tile keeps its clumps from repeating like wallpaper.
const TILE_SIZES = { lawn: 4 * TILE_SIZE };
/** The motif's period in texels. */
export const tileSizeOf = (name) => TILE_SIZES[name] ?? TILE_SIZE;

function parquet(x, y) {
  const row = Math.floor(y * 18 / TILE_SIZE);
  const v = y - Math.ceil(row * TILE_SIZE / 18);
  const staggered = x + [0, 17, 7, 26, 11, 21][row % 6];
  return v === 0 ? '#c9a477' : ['#dcb98a', '#d4b083', '#e0bd90'][(row + Math.floor(staggered / 32)) % 3];
}

function tile(x, y, paver) {
  const w = paver ? 16 : 12, h = paver ? 8 : 12;
  const row = Math.floor(y / h);
  const staggered = x + (paver && row % 2 ? w / 2 : 0);
  const u = staggered % w, v = y % h;
  return !u || !v ? '#cfd0cc' : '#e2e1d9';
}

// Periodic waves (whole cycles per tile) so the turf tiles seamlessly.
// [cycles across the tile in x, in y, phase, weight]: broad soft patches, then smaller clumps.
const LAWN_WAVES = [[1, 2, 0.3, 1], [2, -1, 1.9, 1], [3, 1, 4.1, 0.9], [-1, 3, 2.6, 0.9], [6, 5, 5.2, 0.6], [7, -6, 0.9, 0.5]];
const hash = (x, y) => (((x * 73856093) ^ (y * 19349663)) >>> 0) % 1000 / 1000;

function lawn(x, y) {
  // t3ssel8r's turf: a light field with darker clumps.
  let n = 0;
  for (const [fx, fy, phase, weight] of LAWN_WAVES) n += weight * Math.sin(2 * Math.PI * (fx * x + fy * y) / tileSizeOf('lawn') + phase);
  if (n > 2.4) return '#85a690';
  if (n > 1.5) return '#9fc189';
  if (n > 0.7) return '#bcd493';
  return '#cbd8a5';
}

function leaves(x, y) {
  // Leaf clusters on a 6-texel grid: a lit crown on top, a mid ring, dark gaps between them.
  let nearest = 9, dyOfNearest = 0;
  for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1], [-1, 0], [0, -1], [-1, -1], [1, -1], [-1, 1]]) {
    const cx = Math.floor(x / 6) + ox, cy = Math.floor(y / 6) + oy;
    const px = cx * 6 + 3 + Math.round((hash(cx, cy) - 0.5) * 3), py = cy * 6 + 3 + Math.round((hash(cy, cx) - 0.5) * 3);
    const d = Math.hypot(x - px, y - py);
    if (d < nearest) { nearest = d; dyOfNearest = y - py; }
  }
  if (nearest < 2.3) return dyOfNearest > 0 ? '#ffffff' : '#e6eedb';
  if (nearest < 3.4) return '#c0d0b0';
  return '#7f9886';
}

const motifs = {
  parquet, lawn, leaves,
  tiles: (x, y) => tile(x, y, false),
  pavers: (x, y) => tile(x, y, true),
  carpet: () => '#dde1da',
  wall: (x, y) => {
    if (y < 3) return '#afb4b4';
    if (y === 3) return '#dad9cc';
    if (y === 4) return '#fffaf0';
    return (x + 5 * y) % 48 === 0 && y % 6 === 0 ? '#e7e5df' : '#f8f6ef';
  },
  frost: (x, y) => {
    const band = y % 24;
    if (band >= 8 && band <= 12) return '#f9fffa';
    return band === 7 ? '#b5cdda' : '#cddfe9';
  }
};

/** Sample the periodic motif in integer texels, with y increasing from the floor. */
export function patternTone(name, x, y) {
  return motifs[name](mod(x, tileSizeOf(name)), mod(y, tileSizeOf(name)));
}

const textures = new Map();

/** Shared, metric, nearest-filtered swatch drawn from original pixel motifs. */
export function patternTexture(name) {
  if (textures.has(name)) return textures.get(name);
  const canvas = document.createElement('canvas');
  const size = tileSizeOf(name);
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (name === 'frost') ctx.globalAlpha = y % 24 >= 7 && y % 24 <= 12 ? 1 : 0.48;
    ctx.fillStyle = patternTone(name, x, y);
    ctx.fillRect(x, size - 1 - y, 1, 1);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.userData.tileMetres = size / (TILE_SIZE / TILE_METRES);
  textures.set(name, texture);
  return texture;
}
