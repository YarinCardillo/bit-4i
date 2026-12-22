// The TV's QR code to this same address, drawn as the favicon is: grey dots on a lilac tile, the 4 in the middle.
import { GREY, LILAC, YELLOW } from '../brand/wordmark.js';
import { qrCode } from '../shared/qr-code.js';
import { h } from './dom.js';

const QUIET = 4; // modules of plain tile a reader needs around
const DOT = 0.94; // of a module: neighbours nearly touch, as in the mark
const CORNER = 7, MIDDLE = 7;
const MARKED_SIZE = 29; // a smaller code has too little to spare for a mark over its middle
const FOUR = ['...#.', '..##.', '.#.#.', '#..#.', '#####', '...#.'];

const dots = (cells, colour) => `<path stroke="${colour}" d="${cells.map(([x, y]) => `M${x + 0.5} ${y + 0.5}h0`).join('')}"/>`;
const cellsOf = rows => rows.flatMap((row, y) => [...row].flatMap((cell, x) => cell === true || cell === '#' ? [[x, y]] : []));
/** A square of the pattern as one rounded ring with its filled middle: readers find the code by these. */
const eye = (x, y, size) => `<rect x="${x + 0.5}" y="${y + 0.5}" width="${size - 1}" height="${size - 1}" rx="${size / 4}" stroke="${GREY}" stroke-width="1"/>`
  + `<rect x="${x + 2}" y="${y + 2}" width="${size - 4}" height="${size - 4}" rx="${(size - 4) / 3}" fill="${GREY}"/>`;

/** @param {string} address @returns {string | null} an SVG, or null for an address too long to draw */
export function tvQrSvg(address) {
  const rows = qrCode(address);
  if (!rows) return null;
  const size = rows.length, middle = (size - MIDDLE) / 2, isMarked = size >= MARKED_SIZE;
  const isIn = (from, length, x, y, fromY = from) => x >= from && x < from + length && y >= fromY && y < fromY + length;
  const eyes = [[0, 0, CORNER], [size - CORNER, 0, CORNER], [0, size - CORNER, CORNER], ...(size > 21 ? [[size - 9, size - 9, 5]] : [])];
  const cells = cellsOf(rows).filter(([x, y]) => !eyes.some(([left, top, length]) => isIn(left, length, x, y, top)) && !(isMarked && isIn(middle, MIDDLE, x, y)));
  const mark = `<rect x="${middle}" y="${middle}" width="${MIDDLE}" height="${MIDDLE}" rx="1.6" fill="${GREY}"/>`
    + dots(cellsOf(FOUR).map(([x, y]) => [middle + 1 + x, middle + 0.5 + y]), YELLOW);
  const box = size + 2 * QUIET;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-QUIET} ${-QUIET} ${box} ${box}" fill="none" stroke-width="${DOT}" stroke-linecap="round">`
    + `<rect x="${-QUIET}" y="${-QUIET}" width="${box}" height="${box}" rx="3.4" fill="${LILAC}"/>${dots(cells, GREY)}${eyes.map(([x, y, length]) => eye(x, y, length)).join('')}${isMarked ? mark : ''}</svg>`;
}

/** Shown for as long as the page is in TV mode, over the map and the still screen alike. */
export function showTvQr() {
  const address = location.origin, svg = tvQrSvg(address);
  if (!svg) return;
  const root = h('div', { class: 'tv-qr', role: 'img', 'aria-label': address });
  root.innerHTML = svg;
  document.body.append(root);
}
