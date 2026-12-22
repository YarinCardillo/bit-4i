// The favicon and the touch icon: the 4 of the mark (src/brand/wordmark.js) in grey dots on a rounded lilac field.
// `node scripts/brand-icons.mjs`.
import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import png from 'upng-js';
import { DOTS, GREY, LILAC } from '../src/brand/wordmark.js';

const PUBLIC = new URL('../public/', import.meta.url);
const SAMPLES = 4; // per pixel side, for the edges
// The 4 has 14 x 19 cells: far too many for 16 px. Every third cell of it (a lattice of the wordmark's own dots) still
// draws the stem, the slant and the bar, 13 dots instead of about 60.
const FOUR_COLUMNS = [40, 43, 46, 49, 52];
const FOUR_ROWS = [1, 4, 7, 10, 13, 16];
const GRID = 7.5; // the icon's side, in lattice steps
const DOT_RADIUS = 0.42; // of a step: round like the mark's dots, with a gap between neighbours
const CORNER_RADIUS = 1.7; // of the field, in steps
const START_X = (GRID - FOUR_COLUMNS.length) / 2 + 0.5;
const START_Y = (GRID - FOUR_ROWS.length) / 2 + 0.5;

const dots = DOTS.filter(({ x, y }) => FOUR_COLUMNS.includes(x) && FOUR_ROWS.includes(y)).map(({ x, y }) => [x, y]);
/** @type {{ dots: number[][] }} the dots of the 4, as cells of the wordmark */
export const MARK = { dots };

/** Centres of the dots in icon steps. */
const centres = () => dots.map(([x, y]) => [START_X + FOUR_COLUMNS.indexOf(x), START_Y + FOUR_ROWS.indexOf(y)]);

/** `isFullBleed`: a square field, for the touch icon (the phone rounds it). */
export function iconSvg({ isFullBleed = false } = {}) {
  const corners = isFullBleed ? '' : ` rx="${CORNER_RADIUS}"`;
  const circles = centres().map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${DOT_RADIUS}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${GRID} ${GRID}"><rect width="${GRID}" height="${GRID}"${corners} fill="${LILAC}"/><g fill="${GREY}">${circles}</g></svg>\n`;
}
export const faviconSvg = () => iconSvg();

const rgb = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16));

/** Is the point (in steps) inside the rounded square field? */
function isInField(x, y) {
  const dx = Math.max(CORNER_RADIUS - x, x - (GRID - CORNER_RADIUS), 0), dy = Math.max(CORNER_RADIUS - y, y - (GRID - CORNER_RADIUS), 0);
  return dx * dx + dy * dy <= CORNER_RADIUS ** 2;
}

/** A PNG of `size` pixels with smoothed edges; the corners are transparent unless `isFullBleed`. */
export function iconPng(size, { isFullBleed = false } = {}) {
  const pitch = size / GRID, spots = centres();
  const ink = rgb(GREY), field = rgb(LILAC);
  const pixels = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    let inField = 0, onDot = 0;
    for (let sy = 0; sy < SAMPLES; sy++) for (let sx = 0; sx < SAMPLES; sx++) {
      const px = (x + (sx + 0.5) / SAMPLES) / pitch, py = (y + (sy + 0.5) / SAMPLES) / pitch;
      if (isFullBleed || isInField(px, py)) inField++;
      if (spots.some(([cx, cy]) => (px - cx) ** 2 + (py - cy) ** 2 <= DOT_RADIUS ** 2)) onDot++;
    }
    const total = SAMPLES ** 2, share = onDot / total;
    pixels.set([...field.map((value, channel) => Math.round(value + (ink[channel] - value) * share)), Math.round(255 * inField / total)], (y * size + x) * 4);
  }
  return Buffer.from(png.encode([pixels.buffer], size, size, 0));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await writeFile(new URL('favicon.svg', PUBLIC), faviconSvg());
  await writeFile(new URL('favicon-32.png', PUBLIC), iconPng(32));
  await writeFile(new URL('apple-touch-icon.png', PUBLIC), iconPng(180, { isFullBleed: true }));
  console.log('icons written to public/');
}
