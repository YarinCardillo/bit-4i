// The "Properties" sheet. One block: name, position, height, rotation and the parameters of its
// kind, every change one update operation. Several blocks: their values side by side, one row
// each, and a value to add to all of them at once (one operation list, so one undo step).
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet, openSheetKey } from '../ui/sheet.js';
import { stepper, switchRow, segmented, group } from '../ui/controls.js';
import { FURNITURE } from '../shared/furniture.js';
import { officeFurniture } from '../shared/office.js';
import { KINDS } from '../shared/kinds-schema.js';
import { shown, text } from '../ui/strings.js';
import { SNAP_STEP } from './pointer.js';

const decimalsOf = (step) => Math.max(0, -Math.floor(Math.log10(step)));
const round = (v, step) => Number((Math.round(v / step) * step).toFixed(decimalsOf(step)));
const round4 = (v) => Math.round(v * 10000) / 10000;
const wrapDeg = (d) => {
  const r = ((d % 360) + 540) % 360 - 180;
  return Object.is(r, -0) ? 0 : round4(r);
};

const NO_MODEL = ''; // cleared in the map as null
/** The furniture models a block of this kind can name, as a choice; null for a kind with none. */
function modelField(kind) {
  const names = Object.entries(FURNITURE).filter(([, furniture]) => furniture.kind === kind).map(([model, { name }]) => [model, name]);
  if (kind === 'custom') names.push(...officeFurniture().map(model => [model, model]));
  return names.length ? { type: 'choice', label: text('propModel'), value: NO_MODEL, options: { [NO_MODEL]: text('propNone'), ...Object.fromEntries(names) } } : null;
}

/** A position axis as a column of the group sheet. i is the index in pos. */
const axis = (key, label, i, min, max) => ({
  key, label, head: key, step: SNAP_STEP, round: 0.01, unit: 'm',
  get: (e) => e.pos[i],
  fit: (v) => round4(Math.min(max, Math.max(min, v))),
  set: (e, v) => ({ pos: e.pos.map((p, j) => (j === i ? v : p)) })
});
const rotation = () => ({ key: 'rot', label: text('propRotation'), head: text('propRotationShort'), step: 15, round: 1, unit: '°', get: (e) => e.rot ?? 0, fit: wrapDeg, set: (e, v) => ({ rot: v }) });

/** The columns of the group sheet: position, rotation, then the number fields every selected kind has. */
function columnsFor(entries) {
  /** @type {any[]} */
  const columns = [axis('x', text('propEastWest'), 0, -150, 150), axis('z', text('propNorthSouth'), 2, -150, 150), axis('y', text('propHeight'), 1, -2, 10), rotation()];
  for (const [key, field] of Object.entries(KINDS[entries[0].kind].fields)) {
    if (!entries.every((e) => KINDS[e.kind].fields[key]?.type === 'number')) continue;
    const label = shown(field.label);
    columns.push({
      key, label, head: label, step: field.step, round: field.step, unit: 'm',
      get: (e) => e[key] ?? KINDS[e.kind].fields[key].value,
      fit: (v) => round(Math.min(field.max, Math.max(field.min, v)), field.step),
      set: (e, v) => ({ [key]: v })
    });
  }
  return columns;
}

/**
 * @param {object} deps
 * @param {(id: string) => any} deps.entryOf
 * @param {(id: string, set: any) => void} deps.update
 * @param {(ops: any[]) => void} deps.commit
 * @param {() => void} deps.duplicate
 * @param {() => void} deps.remove
 * @param {(id: string) => string} deps.zoneOf
 */
export function createInspector({ entryOf, update, commit, duplicate, remove, zoneOf }) {
  let shownIds = [];
  let cells = []; // the group sheet's value inputs: { input, id, column }
  let activeSheet = null;

  function fieldControl(entry, key, field) {
    const value = entry[key] ?? field.value;
    const label = shown(field.label);
    const set = (v) => update(entry.id, { [key]: v === NO_MODEL ? null : v });
    if (field.type === 'number') return stepper(label, value, { step: field.step, min: field.min, max: field.max, unit: 'm' }, set);
    if (field.type === 'boolean') return switchRow(label, value, set);
    if (field.type === 'color') {
      const input = h('input', { type: 'color', class: 'color-input', value, 'aria-label': label });
      input.defaultValue = input.value;
      input.addEventListener('change', () => {
        input.defaultValue = input.value;
        set(input.value);
      });
      return h('label', { class: 'row' }, h('span', { class: 'row-label' }, label), input);
    }
    const options = Object.entries(field.options).map(([v, name]) => [v, shown(name)]);
    if (options.length <= 4) return h('div', { class: 'row-stack' }, h('span', { class: 'row-label' }, label), segmented(label, options, value, set));
    const select = h('select', { class: 'select', 'aria-label': label }, options.map(([v, label]) => h('option', { value: v, selected: v === value }, label)));
    select.addEventListener('change', () => set(select.value));
    return h('label', { class: 'row' }, h('span', { class: 'row-label' }, label), select);
  }

  function build(entry) {
    const kind = KINDS[entry.kind];
    const nameInput = h('input', { class: 'text-input', type: 'text', value: entry.label, 'aria-label': text('propName'), maxlength: 160, enterkeyhint: 'done' });
    nameInput.defaultValue = nameInput.value;
    nameInput.addEventListener('change', () => {
      const label = nameInput.value.trim();
      nameInput.value = nameInput.defaultValue = label || nameInput.defaultValue;
      if (label && label !== entryOf(entry.id)?.label) update(entry.id, { label });
    });
    nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') nameInput.blur(); });

    const [x, y, z] = entry.pos;
    const setPos = (i) => (v) => {
      const pos = [...(entryOf(entry.id)?.pos ?? entry.pos)];
      pos[i] = v;
      update(entry.id, { pos });
    };
    const model = modelField(entry.kind);
    const fields = [...(model ? [['model', model]] : []), ...(entry.kind === 'custom' ? [] : Object.entries(kind.fields))].map(([key, field]) => fieldControl(entry, key, field));

    return [
      group(text('propName'), nameInput, h('div', { class: 'meta-line' }, text('propKindZone').replace('{kind}', shown(kind.name)).replace('{zone}', zoneOf(entry.id))), h('code', { class: 'id-chip', title: text('propIdHint') }, entry.id)),
      group(text('propPosition'),
        h('div', { class: 'rows' },
          stepper(text('propEastWest'), round(x, SNAP_STEP / 5), { step: 0.01, min: -150, max: 150, unit: 'm' }, setPos(0)),
          stepper(text('propNorthSouth'), round(z, SNAP_STEP / 5), { step: 0.01, min: -150, max: 150, unit: 'm' }, setPos(2)),
          stepper(text('propHeight'), round(y, 0.01), { step: 0.01, min: -2, max: 10, unit: 'm' }, setPos(1)),
          stepper(text('propRotation'), round(entry.rot ?? 0, 1), { step: 1, min: -360, max: 360, unit: '°' }, (v) => update(entry.id, { rot: v })))),
      fields.length ? group(text('propShape'), h('div', { class: 'rows' }, fields)) : null,
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onClick: duplicate }, icon('duplicate', 16), text('duplicate')),
        h('button', { class: 'btn is-danger', type: 'button', onClick: remove }, icon('trash', 16), text('remove')))
    ];
  }

  const showValue = (input, column, value) => {
    input.value = input.defaultValue = value.toFixed(decimalsOf(column.round));
  };

  function cellInput(entry, column) {
    const input = h('input', {
      class: 'cell-input', type: 'text', inputmode: 'decimal', enterkeyhint: 'done',
      'aria-label': `${column.label}, ${entry.label}`, dataset: { id: entry.id, key: column.key }
    });
    showValue(input, column, column.get(entry));
    input.addEventListener('change', () => {
      const current = entryOf(entry.id);
      if (!current) return;
      const typed = parseFloat(input.value.replace(',', '.').replace('−', '-'));
      if (Number.isFinite(typed)) {
        const next = column.fit(typed);
        if (next !== column.get(current)) update(entry.id, column.set(current, next));
        showValue(input, column, next);
      } else showValue(input, column, column.get(current));
    });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
    cells.push({ input, id: entry.id, column });
    return input;
  }

  function addToAll(column, delta) {
    const ops = shownIds.map(entryOf).filter(Boolean).map((e) => ({ op: 'update', id: e.id, set: column.set(e, column.fit(column.get(e) + delta)) }));
    if (ops.length) commit(ops);
  }

  function buildGroup(entries) {
    const columns = columnsFor(entries);
    cells = [];
    const offsets = columns.map((column) => {
      const el = stepper(column.label, 0, { step: column.step, round: column.round, unit: column.unit, name: text('propAll').replace('{name}', column.label) }, (delta) => {
        el.set(0);
        addToAll(column, delta);
      });
      return el;
    });
    const grid = h('table', { class: 'value-grid' },
      h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, text('propObject')), columns.map((c) => h('th', { scope: 'col', title: c.label }, c.head)))),
      h('tbody', {}, entries.map((entry) => h('tr', {},
        h('th', { scope: 'row', class: 'cell-name', title: entry.label }, h('span', {}, entry.label)),
        columns.map((c) => h('td', {}, cellInput(entry, c)))))));
    return [
      group(text('propChangeAll'), h('div', { class: 'rows' }, offsets)),
      group(text('propOneByOne'), h('div', { class: 'grid-scroll' }, grid)),
      h('div', { class: 'sheet-actions' },
        h('button', { class: 'btn', type: 'button', onClick: duplicate }, icon('duplicate', 16), text('duplicate')),
        h('button', { class: 'btn is-danger', type: 'button', onClick: remove }, icon('trash', 16), text('remove')))
    ];
  }

  /** Opens the sheet for these blocks: one block's own sheet, or the group sheet. */
  function show(ids) {
    const entries = [].concat(ids).map(entryOf).filter(Boolean);
    if (!entries.length) return;
    shownIds = entries.map((e) => e.id);
    const single = entries.length === 1;
    if (single) cells = [];
    const sheet = openSheet({
      key: 'inspector',
      title: single ? entries[0].label : text('manyObjects').replace('{count}', entries.length),
      body: single ? build(entries[0]) : buildGroup(entries),
      onClose: () => { shownIds = []; cells = []; activeSheet = null; }
    });
    activeSheet = sheet.el;
    sheet.el.dataset.entry = shownIds.join(' ');
  }

  return {
    open: show,
    get hasUnsavedChanges() {
      return Array.from(activeSheet?.querySelectorAll('input[type="text"], input[type="color"]') ?? [])
        .some(input => input.value !== input.defaultValue);
    },
    /** Brings the sheet up to date after blocks changed (or closes it if its one block is gone). */
    refresh(changedIds, removedIds) {
      if (!shownIds.length || openSheetKey() !== 'inspector') return;
      if (shownIds.length > 1) {
        // The group sheet updates its values in place, never under the field being typed in.
        for (const { input, id, column } of cells) {
          const entry = entryOf(id);
          if (entry && changedIds.includes(id) && input !== document.activeElement) showValue(input, column, column.get(entry));
        }
        return;
      }
      const [shownId] = shownIds;
      if (removedIds.includes(shownId) && !entryOf(shownId)) {
        /** @type {HTMLElement|null} */ (document.querySelector('[data-sheet="inspector"] .icon-btn'))?.click();
        return;
      }
      // Do not rebuild under the user's fingers while they type.
      if (changedIds.includes(shownId) && !document.activeElement?.closest('[data-sheet="inspector"]')) show(shownId);
    }
  };
}
