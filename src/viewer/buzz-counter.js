import { h } from '../ui/dom.js';
import { LANGUAGE, text } from '../ui/strings.js';

const COUNT_MS = 400;
const CREDIT_MS = 1600;
const number = new Intl.NumberFormat(LANGUAGE);

/** The balance stays in place while one daily credit rises beside it. */
export function createBuzzCounter() {
  const count = h('span', { class: 'game-buzz-count' });
  const credit = h('span', { class: 'game-buzz-credit', role: 'status' });
  const el = h('span', { class: 'game-buzz tabular' }, credit, count);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let total, previous, frame, timeout;

  function draw(value) {
    count.textContent = number.format(value);
  }

  function update(value) {
    previous = total;
    if (total === value) return;
    total = value;
    cancelAnimationFrame(frame);
    draw(total);
  }

  function showCheckIn(amount) {
    credit.textContent = text('checkInBuzz').replace('{buzz}', number.format(amount));
    clearTimeout(timeout);
    timeout = setTimeout(() => { credit.textContent = ''; }, CREDIT_MS);
    // An offering or another simultaneous change can make the net movement differ from the credit.
    const from = previous;
    if (motion.matches || total - from !== amount) return;
    const start = performance.now();
    function tick(now) {
      const progress = motion.matches || !el.isConnected ? 1 : Math.min(1, (now - start) / COUNT_MS);
      draw(Math.floor(from + (total - from) * progress));
      if (progress < 1) frame = requestAnimationFrame(tick);
    }
    cancelAnimationFrame(frame);
    tick(start);
  }

  return { el, update, showCheckIn };
}
