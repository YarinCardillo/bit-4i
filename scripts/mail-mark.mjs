// The mark the mails carry: the login page's fixed drawing (src/brand/wordmark.js) on its black, as a PNG at twice the
// size a mail shows it, for retina. Mail clients run no scripts and drop SVG. `node scripts/mail-mark.mjs`.
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import png from 'upng-js';
import { COLUMNS, DOTS, DOT_RADIUS, GREY, ROWS } from '../src/brand/wordmark.js';

const SAMPLES = 4; // per pixel side, for the edges
const BLACK = '#000000';
/** Pixels per cell of the PNG: the mail shows it at half this, 4 CSS px a cell like the login page on a phone. */
export const MARK_CELL = 8;

const rgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));

/** The mark as a PNG: round dots with smoothed edges, each in its word colour when lit and grey when not. */
export function markPng() {
  const width = COLUMNS * MARK_CELL, height = ROWS * MARK_CELL;
  const dots = new Map(DOTS.map(dot => [`${dot.x},${dot.y}`, rgb(dot.isLit ? dot.ink : GREY)]));
  const back = rgb(BLACK);
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sum = [0, 0, 0];
    for (let sy = 0; sy < SAMPLES; sy++) for (let sx = 0; sx < SAMPLES; sx++) {
      const px = (x + (sx + 0.5) / SAMPLES) / MARK_CELL - 0.5, py = (y + (sy + 0.5) / SAMPLES) / MARK_CELL - 0.5;
      const cx = Math.round(px), cy = Math.round(py);
      const ink = (px - cx) ** 2 + (py - cy) ** 2 <= DOT_RADIUS ** 2 ? dots.get(`${cx},${cy}`) : undefined;
      (ink ?? back).forEach((value, channel) => { sum[channel] += value; });
    }
    pixels.set([...sum.map(value => Math.round(value / SAMPLES ** 2)), 255], (y * width + x) * 4);
  }
  return Buffer.from(png.encode([pixels.buffer], width, height, 0));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await writeFile(new URL('../public/mail-mark.png', import.meta.url), markPng());
  console.log('mail mark written to public/');
}
