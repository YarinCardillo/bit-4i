// Form controls shared by the panels: segmented choice, switch row, stepper, labelled group.
import { h } from './dom.js';
import { icon } from './icons.js';
import { text as t } from './strings.js';

/**
 * A segmented control. options: [[value, label]]. Returns the element; el.set(value) updates it.
 * @param {string} label accessible name of the group
 */
export function segmented(label, options, value, onChange) {
  const buttons = options.map(([v, text]) => h('button', {
    class: 'seg-btn', type: 'button', role: 'radio', 'aria-checked': String(v === value),
    onClick: () => { el.set(v); onChange(v); }
  }, text));
  const el = h('div', { class: 'segmented', role: 'radiogroup', 'aria-label': label }, buttons);
  el.set = (v) => buttons.forEach((b, i) => b.setAttribute('aria-checked', String(options[i][0] === v)));
  return el;
}

/** A row with a label and an on/off switch. el.set(on) updates it. */
export function switchRow(label, on, onChange) {
  const input = h('input', { type: 'checkbox', role: 'switch', class: 'switch' });
  input.checked = on;
  input.addEventListener('change', () => onChange(input.checked));
  const el = h('label', { class: 'row switch-row' }, h('span', {}, label), input);
  el.set = (v) => { input.checked = v; };
  return el;
}

const HALF_HOURS = 48;
const toHour = (step) => `${String(Math.floor(step / 2)).padStart(2, '0')}:${step % 2 ? '30' : '00'}`;

/** A slider over the day in half hours ('HH:MM'). el.set(hour) moves it without calling onChange. */
export function hourSlider(label, hour, onChange) {
  const input = h('input', { type: 'range', class: 'hour-range', min: '0', max: String(HALF_HOURS - 1), step: '1', 'aria-label': label });
  const value = h('span', { class: 'row-value tabular' });
  const set = (v) => {
    const [hh, mm] = v.split(':').map(Number);
    input.value = String(hh * 2 + (mm >= 30 ? 1 : 0));
    value.textContent = toHour(Number(input.value));
  };
  input.addEventListener('input', () => { value.textContent = toHour(Number(input.value)); onChange(toHour(Number(input.value))); });
  set(hour);
  const el = h('div', { class: 'row-stack' }, h('div', { class: 'row-line' }, h('span', { class: 'row-label' }, label), value), input);
  el.set = set;
  return el;
}

const MAX_EXTRA_SATURATION = 100;

/** A slider for extra saturation, 0 to 100 percent. el.set(percent) moves it without calling onChange. */
export function saturationSlider(label, percent, onChange) {
  const input = h('input', { type: 'range', class: 'hour-range', min: '0', max: String(MAX_EXTRA_SATURATION), step: '1', 'aria-label': label });
  const value = h('span', { class: 'row-value tabular' });
  const set = (v) => { input.value = String(v); value.textContent = `${input.value}%`; };
  input.addEventListener('input', () => { value.textContent = `${input.value}%`; onChange(Number(input.value)); });
  set(percent);
  const el = h('div', { class: 'row-stack' }, h('div', { class: 'row-line' }, h('span', { class: 'row-label' }, label), value), input);
  el.set = set;
  return el;
}

/** A labelled group of controls inside a panel. */
export function group(label, ...children) {
  return h('div', { class: 'group' }, label ? h('div', { class: 'group-label' }, label) : null, children);
}

const decimalsOf = (step) => Math.max(0, -Math.floor(Math.log10(step)));

/**
 * A number field with minus and plus buttons. onChange(value) fires on each committed change.
 * The buttons move by `step`; a typed value is rounded to `round`. `name` is the accessible
 * name when it should say more than the visible label. el.set(value) updates the shown value.
 */
export function stepper(label, value, { step = 0.05, round = step, min = -Infinity, max = Infinity, unit = '', name = label }, onChange) {
  const decimals = decimalsOf(round);
  const clamp = (v) => Math.min(max, Math.max(min, v));
  const input = h('input', { class: 'num-input', type: 'text', inputmode: 'decimal', 'aria-label': name, enterkeyhint: 'done' });
  let current = value;
  const show = (v) => { input.value = input.defaultValue = Number(v).toFixed(decimals); };
  const commit = (v) => {
    const next = Number(clamp(Math.round(v / round) * round).toFixed(decimals));
    if (!Number.isFinite(next)) { show(current); return; }
    show(next);
    if (next !== current) { current = next; onChange(next); }
  };
  input.addEventListener('change', () => commit(parseFloat(input.value.replace(',', '.'))));
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  show(value);
  const minus = h('button', { class: 'step-btn', type: 'button', 'aria-label': `${name} ${t('less')}`, onClick: () => commit(current - step) }, '−');
  const plus = h('button', { class: 'step-btn', type: 'button', 'aria-label': `${name} ${t('more')}`, onClick: () => commit(current + step) }, '+');
  const el = h('div', { class: 'row stepper-row' },
    h('span', { class: 'row-label' }, label),
    h('div', { class: 'stepper' }, minus, input, unit ? h('span', { class: 'unit' }, unit) : null, plus));
  el.set = (v) => { current = v; show(v); };
  return el;
}

/** A round icon button with a visible label under it (bottom bars). */
export function barButton(iconName, label, onClick, { primary = false } = {}) {
  const dotEl = h('span', { class: 'turn-dot', hidden: true });
  const el = h('button', { class: `bar-btn${primary ? ' is-primary' : ''}`, type: 'button', onClick },
    h('span', { class: 'bar-btn-icon' }, icon(iconName, 20), dotEl),
    h('span', { class: 'bar-btn-label' }, label));
  /** A still dot on the icon: something here waits for the user. `note` is read out with the label. */
  el.setDot = (isOn, note = '') => {
    dotEl.hidden = !isOn;
    if (isOn && note) el.setAttribute('aria-label', `${label}, ${note}`);
    else el.removeAttribute('aria-label');
  };
  return el;
}
