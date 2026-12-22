// A small element builder: h('button', { class, onClick }, 'text', child). Text children
// become text nodes, never HTML, so data from the server is always shown as text.

import { text } from './strings.js';

/**
 * @param {string} tag
 * @param {Record<string, any>} [props] class, dataset, on<Event> handlers, attributes
 * @param {...(Node|string|number|false|null|undefined|Array)} children
 * @returns {any} an element; callers attach extras such as el.set
 */
export function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props ?? {})) {
    if (value === false || value === null || value === undefined) continue;
    if (key === 'class') el.className = value;
    else if (key === 'dataset') Object.assign(el.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function') el.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key === 'value') /** @type {HTMLInputElement} */ (el).value = value;
    else if (value === true) el.setAttribute(key, '');
    else el.setAttribute(key, value);
  }
  el.append(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false).map((c) => (typeof c === 'number' ? String(c) : c)));
  return el;
}

/** Replaces all children of el. */
export function setChildren(el, ...children) {
  el.replaceChildren(...children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false));
}

/** "3 min fa" or "3 min ago", "12/12 14:05": short relative time in the shown language. */
export function timeAgo(iso, now = Date.now()) {
  const seconds = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return text('justNow');
  if (seconds < 3600) return `${Math.floor(seconds / 60)} ${text('minutesAgo')}`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} ${text('hoursAgo')}`;
  const d = new Date(iso);
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}/${pad(d.getMonth() + 1)} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
