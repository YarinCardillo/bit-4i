// One short message at a time above the bottom bar, with room for a persistent notice.
import { h } from './dom.js';

const DEFAULT_MS = 3200;
let timer = null;

/**
 * @param {string} text
 * @param {{ action?: { label: string, run: () => void }, ms?: number, persistent?: boolean }} [opts]
 */
export function toast(text, { action, ms = DEFAULT_MS, persistent = false } = {}) {
  const root = document.getElementById('toast-root');
  const el = h('div', { class: persistent ? 'toast is-persistent' : 'toast', role: 'status' },
    h('span', {}, text),
    action ? h('button', { class: 'toast-action', type: 'button', onClick: () => {
      action.run();
      if (!persistent) el.remove();
    } }, action.label) : null);
  if (persistent) {
    root.querySelector('.toast.is-persistent')?.remove();
    root.append(el);
    return;
  }
  clearTimeout(timer);
  root.querySelector('.toast:not(.is-persistent)')?.remove();
  root.prepend(el);
  timer = setTimeout(() => {
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 200);
  }, ms);
}
