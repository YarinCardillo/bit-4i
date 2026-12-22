// The bit-4i mark: BIT4I as a dot matrix in Geist Pixel Circle, BIT yellow and 4I lilac. The one source for every place
// that draws it. The data and the still strings need no DOM (the mail image and the tests read them); mountWordmark does.

import { placeOwnMark } from './own-mark.js';

/** The dots of each capital, read once from the font: 19 rows, one character per cell. */
const GRID = [
  '#########........##...##############.............##......##',
  '###########......##...##############.............##......##',
  '##.......##......##.........##..................###......##',
  '##........##.....##.........##.................####......##',
  '##........##.....##.........##................#####......##',
  '##........##.....##.........##...............###.##......##',
  '##.......##......##.........##..............###..##......##',
  '##.......##......##.........##.............###...##......##',
  '#########........##.........##............###....##......##',
  '###########......##.........##...........###.....##......##',
  '##.......###.....##.........##..........###......##......##',
  '##........###....##.........##..........##.......##......##',
  '##.........##....##.........##.........##........##......##',
  '##.........##....##.........##.........##############....##',
  '##.........##....##.........##.........##############....##',
  '##........###....##.........##...................##......##',
  '##.......###.....##.........##...................##......##',
  '###########......##.........##...................##......##',
  '#########........##.........##...................##......##'
];
const SPLIT_COLUMN = 36; // the first column of 4I

export const YELLOW = '#fff383';
export const LILAC = '#dbb8ff';
export const GREY = '#3d3d3d';
export const ROWS = GRID.length;
export const COLUMNS = GRID[0]?.length ?? 0;
export const DOT_RADIUS = 0.52; // of a cell: the font's dots just touch
// Below this many device pixels a dot is a blur, grey and lit mix into a dirty grey: every dot takes its word's colour.
export const MIN_DOT_PX = 4;
const LIT_SHARE = 0.6;
const MEAN_DIM_CHANCE = 0.18 + 0.45 / 4;
const MAX_LIT_CHANCE = 0.95;
export const REROLL_EVERY_MS = 640;
export const FADE_MS = 160;

/** Lit dots weigh toward the bottom rows. */
const isLitRoll = (y, roll) => roll < Math.min(MAX_LIT_CHANCE, (0.18 + 0.45 * (y / (ROWS - 1)) ** 3) * LIT_SHARE / MEAN_DIM_CHANCE);

/** The reference page's seeded generator: the fixed drawing is the same everywhere and on every load. */
function seeded(text) {
  let s = [...text].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 2654435761), 7) >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const random = seeded('BIT4I');
/** Every dot, row by row, with its word colour and whether the fixed drawing lights it. */
export const DOTS = GRID.flatMap((row, y) => [...row].flatMap((cell, x) =>
  cell === '#' ? [{ x, y, ink: x < SPLIT_COLUMN ? YELLOW : LILAC, isLit: isLitRoll(y, random()) }] : []));

const PLATE_MARGIN = 4; // dots of plain background around the mark

/**
 * The mark as one inline SVG that fills its box's width.
 * @param {{ isDrawn?: boolean, background?: string }} [options] isDrawn: the fixed lit and grey drawing, not all word colours
 */
export function wordmarkSvg({ isDrawn = false, background } = {}) {
  const paths = new Map();
  for (const { x, y, ink, isLit } of DOTS) {
    const colour = isDrawn && !isLit ? GREY : ink;
    paths.set(colour, `${paths.get(colour) ?? ''}M${x} ${y}h0`);
  }
  const edge = background ? PLATE_MARGIN + 0.514 : 0.514;
  const plate = background ? `<rect x="${-edge}" y="${-edge}" width="100%" height="100%" rx="2" fill="${background}"/>` : '';
  // A zero length stroke with a round cap is a dot: a few bytes each, so index.html stays small.
  const dots = [...paths].map(([colour, d]) => `<path stroke="${colour}" d="${d}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-edge} ${-edge} ${COLUMNS - 1 + 2 * edge} ${ROWS - 1 + 2 * edge}" aria-hidden="true" style="display:block;width:100%;height:auto" fill="none" stroke-width="1.028" stroke-linecap="round">${plate}${dots}</svg>`;
}

/** 'solid': too small for two tones, nothing moves. 'still': reduced motion, the fixed drawing. 'live': it moves. */
export function modeFor(width, ratio, isReduced) {
  if ((width / COLUMNS) * Math.max(1, Math.round(ratio || 1)) < MIN_DOT_PX) return 'solid';
  return isReduced ? 'still' : 'live';
}

const ease = { out: p => 1 - (1 - p) ** 3, inOut: p => p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2 };
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, k) => { const to = rgb(b); return `rgb(${rgb(a).map((v, i) => Math.round(v + (to[i] - v) * k)).join(',')})`; };

/**
 * The mark's motion on a context whose unit is one cell, the dot (0, 0) at the origin: the one source for every live copy.
 * atRest draws it as it is, roll changes the dots that are due, restart sets their clocks again after a pause.
 */
export function markMotion(ctx) {
  const dots = DOTS.map(dot => ({ ...dot, rollAt: 0, greyAt: 0, start: 0, end: 0, landAt: /** @type {number | undefined} */ (undefined) }));
  const restInk = dot => dot.isLit ? dot.ink : GREY;
  const circle = (dot, fill, radius = DOT_RADIUS) => {
    if (radius <= 0) return;
    ctx.fillStyle = fill; ctx.beginPath(); ctx.arc(dot.x, dot.y, radius, 0, Math.PI * 2); ctx.fill();
  };
  const clear = () => ctx.clearRect(-0.5, -0.5, COLUMNS + 1, ROWS + 1);
  function atRest() {
    clear();
    for (const colour of [GREY, YELLOW, LILAC]) {
      ctx.fillStyle = colour; ctx.beginPath();
      for (const dot of dots) if (restInk(dot) === colour) { ctx.moveTo(dot.x + DOT_RADIUS, dot.y); ctx.arc(dot.x, dot.y, DOT_RADIUS, 0, Math.PI * 2); }
      ctx.fill();
    }
  }

  const fades = new Map();
  const nextRoll = now => now + REROLL_EVERY_MS * (0.5 + Math.random());
  function roll(now) {
    for (const dot of dots) {
      if (now < dot.rollAt) continue;
      dot.rollAt = nextRoll(now);
      // Rolled again with the odds of the first drawing, so the share of lit dots and their weight stay.
      const isLit = isLitRoll(dot.y, Math.random());
      if (isLit === dot.isLit || fades.has(dot)) continue;
      fades.set(dot, { from: restInk(dot), at: now });
      dot.isLit = isLit;
    }
    if (!fades.size) return;
    atRest();
    for (const [dot, fade] of fades) {
      const k = Math.min(1, (now - fade.at) / FADE_MS);
      circle(dot, mix(fade.from, restInk(dot), ease.inOut(k)));
      if (k === 1) fades.delete(dot);
    }
  }

  const restart = now => { for (const dot of dots) dot.rollAt = nextRoll(now); };
  return { dots, restInk, circle, clear, atRest, roll, restart };
}

const FALL_MS = 420;
const FALL_ROWS = 6; // where a dot starts, above its cell

/**
 * Sets every dot's entry clocks so the whole mark builds over buildMs: each dot drops from above at a random moment and
 * lands on its cell (greyAt to start), then a lit one lights up (start to end). random is injectable for tests.
 */
export function scheduleBuild(dots, buildMs, random = Math.random) {
  for (const dot of dots) {
    const span = FALL_MS + (dot.isLit ? FADE_MS : 0);
    dot.greyAt = random() * (buildMs - span);
    dot.start = dot.isLit ? dot.greyAt + FALL_MS : dot.greyAt;
    dot.end = dot.greyAt + span;
    dot.landAt = dot.greyAt + FALL_MS;
  }
}

/** How many rows above its cell a dot of a scheduled build is at t: 0 once landed, easing out as it comes down. */
export function fallOffset(dot, t) {
  if (t >= dot.landAt) return 0;
  return -FALL_ROWS * (1 - ease.out(Math.max(0, (t - dot.greyAt) / FALL_MS)));
}

/** Draws the moving mark on the canvas: the entry once (over buildMs when given), then dots changing one at a time while it can be seen. */
function animate(canvas, width, shouldEnter, buildMs) {
  const ratio = devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  const pitch = canvas.width / COLUMNS;
  canvas.height = Math.round(ROWS * pitch);
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'display:block;width:100%;height:auto';
  const ctx = canvas.getContext('2d');
  ctx.setTransform(pitch, 0, 0, pitch, pitch / 2, pitch / 2); // one unit is one cell, a dot sits on its integer place

  const { dots, restInk, circle, clear, atRest, roll, restart } = markMotion(ctx);
  // Entry: the grey dots grow in first, then the lit ones light up.
  let enteredAt = null, isEntering = shouldEnter;
  if (isEntering && buildMs) scheduleBuild(dots, buildMs);
  else if (isEntering) {
    for (const dot of dots) {
      dot.greyAt = Math.random() * 300;
      dot.start = dot.isLit ? 300 + Math.random() * 420 : dot.greyAt;
      dot.end = dot.start + (dot.isLit ? FADE_MS : 140);
    }
  } else atRest();
  const entryEnd = Math.max(...dots.map(dot => dot.end));
  function enter(t) {
    clear();
    for (const dot of dots) {
      if (t >= dot.end) { circle(dot, restInk(dot)); continue; }
      if (dot.landAt !== undefined) { // a build: the dot comes down in grey, then a lit one lights up
        if (t < dot.greyAt) continue;
        if (t < dot.landAt) { circle({ x: dot.x, y: dot.y + fallOffset(dot, t) }, GREY); continue; }
        circle(dot, mix(GREY, dot.ink, ease.inOut((t - dot.start) / (dot.end - dot.start))));
        continue;
      }
      const p = (t - dot.start) / (dot.end - dot.start);
      if (!dot.isLit) { if (p >= 0) circle(dot, GREY, DOT_RADIUS * ease.out(p)); }
      else if (p >= 0) circle(dot, mix(GREY, dot.ink, ease.inOut(p)));
      else if (t >= dot.greyAt) circle(dot, GREY);
    }
  }

  let frame = 0, isInView = false, isResumed = true;
  function tick(now) {
    if (isEntering) {
      enteredAt ??= now;
      enter(now - enteredAt);
      if (now - enteredAt >= entryEnd) { isEntering = false; isResumed = true; atRest(); }
    } else {
      // Back from a pause the clocks start again, so the dots that waited do not all change at once.
      if (isResumed) restart(now);
      isResumed = false;
      roll(now);
    }
    frame = requestAnimationFrame(tick);
  }
  /** No frame is asked for off screen or in a hidden tab. */
  function sync() {
    const isLive = isInView && !document.hidden;
    if (isLive && !frame) { isResumed = true; frame = requestAnimationFrame(tick); }
    else if (!isLive && frame) { cancelAnimationFrame(frame); frame = 0; }
  }
  const seen = new IntersectionObserver(entries => { isInView = entries.at(-1).isIntersecting; sync(); });
  seen.observe(canvas);
  document.addEventListener('visibilitychange', sync);
  return () => {
    seen.disconnect();
    document.removeEventListener('visibilitychange', sync);
    cancelAnimationFrame(frame);
    frame = 0;
  };
}

/**
 * Puts the mark in host, as wide as host, and keeps it right for the host's size and the motion setting.
 * @param {HTMLElement} host
 * @param {{ shouldEnter?: boolean, buildMs?: number }} [options] shouldEnter false: the host already shows the fixed drawing, the motion starts from it;
 *   buildMs: the entry takes this long, dot by dot, instead of the page's quick one
 * @returns {() => void} stops the motion and leaves the last drawing in place
 */
export function mountWordmark(host, { shouldEnter = true, buildMs } = {}) {
  if (placeOwnMark(host)) return () => {};
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let shown = '', stopMotion = () => {}, hasEntered = !shouldEnter;
  function render() {
    const width = host.clientWidth;
    const mode = modeFor(width, devicePixelRatio, reduced.matches);
    const key = mode === 'live' ? `${mode} ${width} ${devicePixelRatio}` : mode;
    if (key === shown) return;
    shown = key;
    stopMotion();
    stopMotion = () => {};
    if (mode !== 'live') { host.innerHTML = wordmarkSvg({ isDrawn: mode === 'still' }); return; }
    const canvas = document.createElement('canvas');
    host.replaceChildren(canvas);
    stopMotion = animate(canvas, width, !hasEntered, buildMs);
    hasEntered = true;
  }
  const resizes = new ResizeObserver(render);
  resizes.observe(host);
  reduced.addEventListener('change', render);
  render();
  return () => {
    resizes.disconnect();
    reduced.removeEventListener('change', render);
    stopMotion();
  };
}
