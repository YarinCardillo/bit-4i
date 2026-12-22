// The mark repeated in bands over a whole page: behind the sign-in pages (dimmed by their CSS).
// Its motion is the wordmark's own. A few live marks are drawn off screen and stamped on one canvas, copy by copy.
import { placeOwnMark } from './own-mark.js';
import { COLUMNS, ROWS, markMotion } from './wordmark.js';

/** A dot's cell in CSS px: the mark is 236 px wide on a phone, 472 from WIDE_PX up. */
export const PHONE_CELL = 4;
export const DESKTOP_CELL = 8;
const WIDE_PX = 600;
/** In cells: between two copies of a row, between two rows, and how much further each row starts than the one above. */
const GAP_CELLS = 10;
const ROW_GAP_CELLS = 8;
const ROW_OFFSET_CELLS = 26; // shares no factor with PERIOD, so no two rows of a screen start alike
const PERIOD = COLUMNS + GAP_CELLS;
const PITCH = ROWS + ROW_GAP_CELLS;
const LIVE_MARKS = 3;
const FRAME_MS = 1000 / 15; // a software-drawn page canvas at 30 took half a core
const MAX_RATIO = 2; // a page-tall canvas at 3x costs more than the sharpness is worth

const rowStart = row => (row * ROW_OFFSET_CELLS) % PERIOD - PERIOD;

/** Where the copies go on a width x height box, in CSS px. */
export function bandCopies(width, height) {
  const cell = width < WIDE_PX ? PHONE_CELL : DESKTOP_CELL;
  const copies = [];
  for (let row = 0; row * PITCH * cell < height; row++) {
    let column = 0;
    for (let x = rowStart(row) * cell; x < width; x += PERIOD * cell) {
      if (x + COLUMNS * cell <= 0) continue;
      copies.push({ row, x, y: row * PITCH * cell, mark: (row * 5 + column++) % LIVE_MARKS });
    }
  }
  return copies;
}

/**
 * Fills host with the bands and keeps them right for its size and the motion setting.
 * @param {HTMLElement} host a positioned box; the canvas takes its size
 * @returns {() => void} stops the motion and leaves the last drawing in place
 */
export function mountBands(host) {
  if (placeOwnMark(host)) return () => {};
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;top:0;left:0;display:block';
  const ctx = canvas.getContext('2d');
  let marks = [], copies = [], ratio = 1, shown = '', frame = 0, painted = 0, isResumed = true;

  function paint() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const { x, y, mark } of copies) ctx.drawImage(marks[mark].sprite, x * ratio, y * ratio);
  }
  function tick(now) {
    frame = requestAnimationFrame(tick);
    if (now - painted < FRAME_MS - 2) return; // 2 ms of slack, or a 60 Hz screen paints at 12
    // After a pause the clocks start again, so the dots that waited do not all change at once.
    if (isResumed) for (const mark of marks) mark.restart(now);
    isResumed = false;
    painted = now;
    for (const mark of marks) mark.roll(now);
    paint();
  }
  const resume = () => { isResumed = true; };
  function render() {
    const width = host.clientWidth, height = host.clientHeight;
    const cell = width < WIDE_PX ? PHONE_CELL : DESKTOP_CELL;
    const nextRatio = Math.min(MAX_RATIO, Math.round(devicePixelRatio || 1));
    const key = `${width} ${height} ${nextRatio} ${reduced.matches}`;
    if (key === shown) return;
    shown = key;
    const spriteKey = `${cell} ${nextRatio} ${reduced.matches}`;
    ratio = nextRatio;
    if (canvas.dataset.sprites !== spriteKey) {
      canvas.dataset.sprites = spriteKey;
      marks = Array.from({ length: LIVE_MARKS }, () => {
        const sprite = document.createElement('canvas');
        const pitch = cell * ratio;
        sprite.width = COLUMNS * pitch;
        sprite.height = ROWS * pitch;
        const context = sprite.getContext('2d');
        context.setTransform(pitch, 0, 0, pitch, pitch / 2, pitch / 2);
        const motion = markMotion(context);
        motion.atRest();
        return { sprite, ...motion };
      });
    }
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    copies = bandCopies(width, height);
    paint();
    cancelAnimationFrame(frame);
    frame = reduced.matches ? 0 : requestAnimationFrame(tick);
  }
  host.replaceChildren(canvas);
  const resizes = new ResizeObserver(render);
  resizes.observe(host);
  reduced.addEventListener('change', render);
  document.addEventListener('visibilitychange', resume);
  render();
  return () => {
    resizes.disconnect();
    reduced.removeEventListener('change', render);
    document.removeEventListener('visibilitychange', resume);
    cancelAnimationFrame(frame);
  };
}
