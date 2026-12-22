// The sign-in pages: the mark behind, the block, its action.
import { h } from '../ui/dom.js';
import { mountBands } from '../brand/bands.js';
import { text } from '../ui/strings.js';

/** How far past the block, in CSS px, the bands stay quiet before they come back to full light. */
const CALM_MARGIN = 180;

const measure = document.createElement('canvas').getContext('2d');
/** A visible field, or an element with text of its own (not only through its children). */
const isText = (element) => element.matches('input:not([type="hidden"])') ? element.offsetWidth > 1
  : element.checkVisibility() && [...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
/** Where an element's text ends on screen: a field by its value or placeholder, the rest by its text. */
function textRight(element) {
  const box = element.getBoundingClientRect();
  if (element instanceof HTMLInputElement) {
    measure.font = getComputedStyle(element).font;
    return Math.min(box.right, box.left + measure.measureText(element.value || element.placeholder).width);
  }
  const range = document.createRange();
  return Math.max(...[...element.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => {
    range.selectNodeContents(node);
    return range.getBoundingClientRect().right;
  }));
}

export const login = (...body) => {
  const field = h('div', { class: 'mark-field', role: 'img', 'aria-label': text('officeName') });
  document.body.append(field);
  mountBands(field);
  const main = h('main', { class: 'login' }, body);
  // The bands keep their full light at the edges and go quiet behind the block's text, where the page is read. The block
  // runs to the page's right edge, so the quiet area follows the text inside it, measured again as the fields fill.
  const calm = () => {
    const block = main.querySelector('.login-block');
    if (!block) return;
    const box = block.getBoundingClientRect();
    const right = Math.max(box.left, ...[...block.querySelectorAll('*')].filter(isText).map(textRight));
    field.style.setProperty('--calm-x', `${(box.left + right) / 2}px`);
    field.style.setProperty('--calm-y', `${box.top + scrollY + box.height / 2}px`);
    field.style.setProperty('--calm-w', `${(right - box.left) / 2 + CALM_MARGIN}px`);
    field.style.setProperty('--calm-h', `${box.height / 2 + CALM_MARGIN}px`);
  };
  new ResizeObserver(calm).observe(main);
  // A page that swaps its block (the sent state) or opens a disclosure moves its text without resizing the page.
  new MutationObserver(calm).observe(main, { childList: true, subtree: true, characterData: true });
  main.addEventListener('input', calm);
  main.addEventListener('toggle', calm, true);
  return main;
};
export const actions = (...buttons) => h('div', { class: 'login-actions' }, buttons);
/** Two arrows in one clipped cell: on hover the first slides out to the right and the second slides in after it. */
export const arrow = () => h('span', { class: 'btn-arrow', 'aria-hidden': 'true' }, h('span', {}, '→'), h('span', {}, '→'));
