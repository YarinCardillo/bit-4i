// One sheet at a time: a bottom sheet on a phone, a side panel on a wide screen.
// Swipe its header down (or press Escape, or the close button) to dismiss it.
import { h } from './dom.js';
import { icon } from './icons.js';
import { text } from './strings.js';

const SWIPE_CLOSE_PX = 70;

let current = null;
const root = () => document.getElementById('sheet-root');

/**
 * @param {object} opts
 * @param {string} opts.key identifies the sheet: opening the same key again replaces it
 * @param {string|Node} opts.title
 * @param {Node|Node[]} opts.body
 * @param {Node} [opts.footer] stays visible under the scrolling body
 * @param {() => void} [opts.onClose]
 * @param {string} [opts.focus] selector of a field to type in at once
 * @returns {{ key: string, close: () => void, setBody: (body: Node|Node[]) => void, setTitle: (t: string) => void, el: HTMLElement }}
 */
export function openSheet({ key, title, body, footer, onClose, focus }) {
  // The same sheet again (new content for it): swap it in place, no animation, same scroll.
  const replaced = current?.key === key ? current : null;
  if (replaced) {
    replaced.el.remove();
    current = null;
  } else {
    closeSheet();
  }
  const titleEl = h('h2', { class: 'sheet-title' }, title);
  const bodyEl = h('div', { class: 'sheet-body' }, body);
  const closeBtn = h('button', { class: 'icon-btn', 'aria-label': text('close'), onClick: () => close() }, icon('close', 18));
  const header = h('div', { class: 'sheet-header' }, h('div', { class: 'sheet-grip', 'aria-hidden': 'true' }), titleEl, closeBtn);
  const el = h('section', { class: 'sheet', role: 'dialog', 'aria-label': typeof title === 'string' ? title : key, dataset: { sheet: key } },
    header, bodyEl, footer ? h('div', { class: 'sheet-footer' }, footer) : null);

  // Swipe down on the header to close (phone).
  let startY = null;
  header.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    startY = e.clientY;
    header.setPointerCapture(e.pointerId);
  });
  header.addEventListener('pointermove', (e) => {
    if (startY === null) return;
    el.style.transform = `translateY(${Math.max(0, e.clientY - startY)}px)`;
  });
  const endSwipe = (e) => {
    if (startY === null) return;
    const dy = e.clientY - startY;
    startY = null;
    el.style.transform = '';
    if (dy > SWIPE_CLOSE_PX) close();
  };
  header.addEventListener('pointerup', endSwipe);
  header.addEventListener('pointercancel', endSwipe);

  function close({ silent = false } = {}) {
    if (current?.el !== el) return;
    current = null;
    // Gone for assistive tech and input at once; only the exit animation remains.
    el.inert = true;
    el.setAttribute('aria-hidden', 'true');
    // A sheet swapped in place has its entry animation switched off inline; that would also switch off the exit.
    el.style.animation = '';
    el.classList.add('is-leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
    setTimeout(() => el.remove(), 300);
    document.body.classList.remove('has-sheet');
    if (!silent) onClose?.();
  }

  if (replaced) el.style.animation = 'none';
  root().append(el);
  if (replaced) bodyEl.scrollTop = replaced.scrollTop();
  document.body.classList.add('has-sheet');
  if (focus) requestAnimationFrame(() => el.querySelector(focus)?.focus({ preventScroll: true }));
  current = {
    key,
    el,
    close,
    setBody: (next) => bodyEl.replaceChildren(...[next].flat()),
    setTitle: (t) => { titleEl.textContent = t; },
    scrollTop: () => bodyEl.scrollTop
  };
  return current;
}

/** Closes the open sheet, if any. */
export function closeSheet(opts) {
  current?.close(opts);
}

/** The open sheet's key, or null. */
export function openSheetKey() {
  return current?.key ?? null;
}

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && current && !e.defaultPrevented) {
    e.preventDefault();
    closeSheet();
  }
});
