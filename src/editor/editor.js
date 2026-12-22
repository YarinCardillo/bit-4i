// The editor: the bars over the map, the operations on the selection (move, rotate,
// duplicate, delete, add, edit), saving through the map store, and comments.
import * as THREE from 'three';
import { h, setChildren } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { closeSheet, openSheetKey } from '../ui/sheet.js';
import { barButton } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { text } from '../ui/strings.js';
import { FURNITURE } from '../shared/furniture.js';
import { KINDS } from '../shared/kinds-schema.js';
import { copyId, locate, newId } from '../shared/map-ops.js';
import { AUTHOR } from './api.js';
import { createMapStore } from './map-store.js';
import { createSelection } from './selection.js';
import { attachPointer, SNAP_STEP } from './pointer.js';
import { createCatalogue } from './catalogue.js';
import { createInspector } from './inspector.js';
import { createComments } from './comments.js';

const NUDGE_FINE = SNAP_STEP;
const NUDGE_COARSE = 0.5;
const ROTATE_STEP = 90;
const ROTATE_FINE = 15;
const STATUS_ICONS = { saved: 'cloudCheck', saving: 'cloudUpload', offline: 'cloudOff', error: 'cloudAlert', signin: 'cloudAlert' };
const objectCount = (n) => (n === 1 ? text('oneObject') : text('manyObjects').replace('{count}', n));
const round4 = (n) => Math.round(n * 10000) / 10000;
const normDeg = (d) => {
  const r = ((d % 360) + 540) % 360 - 180;
  return Object.is(r, -0) ? 0 : round4(r);
};

/**
 * @param {any} viewer
 * @param {object} opts
 * @param {ReturnType<typeof import('./api.js').createApi>} opts.api
 * @param {any} opts.map the map the viewer was built from
 * @param {number} opts.rev its revision on the server
 * @param {boolean} [opts.adminLink] show a link back to /admin (opened from the admin listener)
 * @param {(map: object) => void} [opts.onMapChange]
 * @param {{ open: () => void }} opts.viewPanel
 */
export function installEditor(viewer, { api, map, rev, viewPanel, adminLink, onMapChange }) {
  const { registry, rig } = viewer;
  // The bottom bar picks the mode. The map opens in Guarda ('view'): a drag moves the camera,
  // never a block. Each mode's own action sits in the round button beside the bar.
  /** @type {"view"|"edit"|"comment"} */
  let mode = 'view'; // 'view' | 'edit' | 'comment'
  /** @type {"view"|"edit"|"comment"} */
  let modeBeforeComment = 'view';
  let floorsPickable = false;

  // ---- bars ----
  // The save state: a small icon at the end of the undo pill, its words for screen readers.
  const statusText = h('span', { class: 'visually-hidden' }, text('saveSaved'));
  const statusIcon = h('span', { class: 'save-state-icon' }, icon('cloudCheck', 18));
  const statusEl = h('div', { class: 'save-state', role: 'status', 'aria-live': 'polite', title: text('saveSaved'), dataset: { state: 'saved' } }, statusIcon, statusText);
  const undoBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': text('undo'), disabled: true, onClick: () => store.undo() && afterHistory() }, icon('undo'));
  const redoBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': text('redo'), disabled: true, onClick: () => store.redo() && afterHistory() }, icon('redo'));
  const topBar = h('header', { class: 'top-bar' },
    h('button', { class: 'round-btn', type: 'button', 'aria-label': text('view'), onClick: () => viewPanel.open() }, icon('layers')),
    h('div', { class: 'pill' }, undoBtn, redoBtn, statusEl));

  const modeTabs = {
    view: barButton('eye', text('modeView'), () => setMode('view')),
    edit: barButton('pencil', text('modeEdit'), () => setMode('edit')),
    comment: barButton('comment', text('modeComments'), () => setMode('comment'))
  };
  const commentsTab = modeTabs.comment;
  const modeBar = h('div', { class: 'bar-row' }, ...Object.values(modeTabs));
  const sideActions = {
    edit: { icon: 'plus', label: text('add'), run: () => catalogue.open() },
    comment: { icon: 'list', label: text('commentList'), run: () => comments.openList() }
  };
  const sideBtn = h('button', { class: 'round-btn dock-side', type: 'button', onClick: () => sideActions[mode]?.run() });

  const selectionName = h('span', { class: 'selection-name' });
  const selectionChip = h('div', { class: 'selection-chip' },
    selectionName,
    h('button', { class: 'icon-btn small', type: 'button', 'aria-label': text('deselect'), onClick: () => selection.clear() }, icon('close', 16)));
  const propsBtn = barButton('sliders', text('properties'), () => inspector.open(selection.ids));
  const selectionBar = h('div', { class: 'bar-stack' },
    selectionChip,
    h('div', { class: 'bar-row' },
      barButton('rotateLeft', text('rotateLeft'), () => rotateSelection(ROTATE_STEP)),
      barButton('rotateRight', text('rotateRight'), () => rotateSelection(-ROTATE_STEP)),
      barButton('duplicate', text('duplicate'), () => duplicateSelection()),
      propsBtn,
      barButton('trash', text('remove'), () => deleteSelection())));

  const commentHint = h('div', { class: 'hint' }, text('commentHint'));
  const commentBar = h('div', { class: 'bar-stack' }, commentHint);

  const bottomBar = h('nav', { class: 'bottom-bar', 'aria-label': text('modeBar') });
  document.getElementById('ui-root').append(topBar, bottomBar);

  function renderBottom() {
    for (const [key, tab] of Object.entries(modeTabs)) {
      tab.classList.toggle('is-selected', key === mode);
      tab.setAttribute('aria-pressed', String(key === mode));
    }
    const side = selection.size ? null : sideActions[mode];
    if (side) {
      setChildren(sideBtn, icon(side.icon, 20));
      sideBtn.setAttribute('aria-label', side.label);
    }
    bottomBar.classList.toggle('has-side', Boolean(side));
    if (selection.size) setChildren(bottomBar, selectionBar, sideBtn);
    else if (mode === 'comment') {
      setChildren(commentBar, commentHint, modeBar);
      setChildren(bottomBar, commentBar, sideBtn);
    } else setChildren(bottomBar, modeBar, sideBtn);
  }

  function setMode(next) {
    if (next === 'comment' && mode !== 'comment') modeBeforeComment = mode;
    if (next !== 'edit') {
      selection.clear();
      if (['inspector', 'catalogue'].includes(openSheetKey())) closeSheet();
    }
    mode = next;
    viewer.rig.isPlainDragPanning = mode !== 'edit';
    document.body.classList.toggle('is-editing', mode === 'edit');
    document.body.classList.toggle('is-commenting', mode === 'comment');
    renderBottom();
  }

  // ---- data ----
  const zoneOf = (id) => locate(store.map, id)?.zone.name ?? '';

  function rebuild(ids, removed) {
    for (const id of removed) registry.remove(id);
    for (const id of ids) {
      registry.remove(id);
      const entry = store.entry(id);
      if (entry) registry.add(entry, zoneOf(id));
    }
    viewer.setWallMode(viewer.wallMode);
    selection.refresh();
  }

  const store = createMapStore({
    api,
    onChange({ changed, removed, remote, author }) {
      rebuild(changed, removed);
      onMapChange?.(store.map);
      inspector.refresh(changed, removed);
      undoBtn.disabled = !store.canUndo;
      redoBtn.disabled = !store.canRedo;
      if (remote) {
        const n = changed.length + removed.length;
        const who = { claude: 'changedByAssistant', [AUTHOR]: 'changedByYou' }[author] ?? 'changedByOther';
        toast(text(who).replace('{objects}', objectCount(n)));
      }
    },
    onStatus({ state, pending, message }) {
      const label = {
        saved: text('saveSaved'),
        saving: text('saveSaving'),
        offline: pending ? text('saveOfflinePending').replace('{count}', pending) : text('saveOffline'),
        error: text('saveError'),
        signin: text('saveSignedOut')
      }[state];
      statusEl.dataset.state = state;
      statusEl.title = label;
      statusText.textContent = label;
      // Signed out: the icon opens the login in a new tab, so the queued edits stay in this one.
      const statusGlyph = icon(STATUS_ICONS[state], 18);
      setChildren(statusIcon, state === 'signin' && adminLink ? h('a', { href: '/admin', target: '_blank', rel: 'noopener', 'aria-label': label }, statusGlyph) : statusGlyph);
      if (message) toast(message);
    }
  });
  store.init(map, rev);

  function commit(ops) {
    try {
      store.commit(ops);
      return true;
    } catch (error) {
      toast(text('invalidChange').replace('{error}', error.message));
      return false;
    }
  }

  function afterHistory() {
    undoBtn.disabled = !store.canUndo;
    redoBtn.disabled = !store.canRedo;
  }

  // ---- selection and operations ----
  const selection = createSelection(viewer.scene, registry, (ids) => {
    selectionName.textContent = ids.length === 1 ? registry.byId.get(ids[0])?.userData.label ?? '' : objectCount(ids.length);
    propsBtn.disabled = !ids.length;
    renderBottom();
    // An open Properties sheet follows the selection: a tap on another block shows that block.
    if (openSheetKey() === 'inspector') {
      if (ids.length) inspector.open(ids);
      else closeSheet();
    }
  });

  function moveSelection(dx, dz) {
    const ops = selection.movable.map((b) => ({ op: 'update', id: b.userData.id, set: { pos: [round4(b.position.x + dx), round4(b.position.y), round4(b.position.z + dz)] } }));
    if (ops.length) commit(ops);
  }

  function rotateSelection(deg) {
    const list = selection.movable;
    if (!list.length) return;
    const pivot = selection.pivot();
    const quarter = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (deg * Math.PI) / 180);
    const ops = list.map((b) => {
      const entry = store.entry(b.userData.id);
      const pos = list.length > 1 ? b.position.clone().sub(pivot).applyQuaternion(quarter).add(pivot) : b.position;
      return { op: 'update', id: entry.id, set: { pos: [round4(pos.x), round4(pos.y), round4(pos.z)], rot: normDeg((entry.rot ?? 0) + deg) } };
    });
    commit(ops);
  }

  function duplicateSelection() {
    const ids = [];
    const ops = selection.blocks.map((b) => {
      const found = locate(store.map, b.userData.id);
      const copy = structuredClone(found.entry);
      do copy.id = copyId(store.map, found.entry.id); while (ids.includes(copy.id));
      copy.pos = [round4(copy.pos[0] + 0.5), copy.pos[1], round4(copy.pos[2] + 0.5)];
      copy.label = `${found.entry.label} (${text('copySuffix')})`;
      ids.push(copy.id);
      return { op: 'add', zone: found.zone.name, index: found.index + 1, entry: copy };
    });
    if (ops.length && commit(ops)) {
      selection.set(ids);
      toast(ids.length === 1 ? text('copyMade') : text('copiesMade').replace('{count}', ids.length));
    }
  }

  function deleteSelection() {
    const ids = selection.ids;
    if (!ids.length) return;
    const names = ids.length === 1 ? registry.byId.get(ids[0])?.userData.label : objectCount(ids.length);
    if (commit(ids.map((id) => ({ op: 'remove', id })))) {
      selection.clear();
      toast(text('deleted').replace('{names}', names), { action: { label: text('undo'), run: () => store.undo() && afterHistory() } });
    }
  }

  /** The zone of the block nearest to a point: new blocks join it. */
  function nearestZone(x, z) {
    let best = null;
    let bestD = Infinity;
    for (const zone of store.map.zones) {
      for (const b of zone.blocks) {
        const d = (b.pos[0] - x) ** 2 + (b.pos[2] - z) ** 2;
        if (d < bestD && !b.isFloor) { bestD = d; best = zone.name; }
      }
    }
    return best ?? store.map.zones[0].name;
  }

  function addBlock(kind, model, { name, starts }) {
    closeSheet();
    const rect = rig.renderer.domElement.getBoundingClientRect();
    const spot = pointer.floorPoint(rect.left + rect.width / 2, rect.top + rect.height / 2, 0) ?? new THREE.Vector3(rig.controls.target.x, 0, rig.controls.target.z);
    const { y = 0 } = FURNITURE[model] ?? KINDS[kind];
    const same = store.map.zones.flatMap((zn) => zn.blocks).filter((b) => (model ? b.model === model : b.kind === kind)).length;
    const entry = { id: newId(store.map, (model ?? kind).replaceAll('_', '-')), kind, ...(model && { model }), label: `${name} ${same + 1}`, pos: [round4(Math.round(spot.x / SNAP_STEP) * SNAP_STEP), y, round4(Math.round(spot.z / SNAP_STEP) * SNAP_STEP)], rot: 0 };
    for (const [key, field] of Object.entries(KINDS[kind].fields)) entry[key] = field.value;
    if (model) Object.assign(entry, structuredClone(starts));
    if (commit([{ op: 'add', zone: nearestZone(entry.pos[0], entry.pos[2]), entry }])) {
      selection.set([entry.id]);
      toast(text('blockAdded').replace('{name}', name));
    }
  }

  const catalogue = createCatalogue(rig.renderer, addBlock);
  const inspector = createInspector({
    entryOf: (id) => store.entry(id),
    update: (id, set) => commit([{ op: 'update', id, set }]),
    commit,
    duplicate: () => duplicateSelection(),
    remove: () => { closeSheet(); deleteSelection(); },
    zoneOf
  });
  const comments = createComments(viewer, api, {
    onYourTurn: (isYourTurn) => commentsTab.setDot(isYourTurn, text('assistantReplied')),
    labelOf: (id) => store.entry(id)?.label ?? null
  });

  const pointer = attachPointer(viewer, selection, {
    mode: () => mode,
    canPickFloors: () => floorsPickable,
    onMoveEnd: (moves) => commit(moves.map(({ id, pos }) => ({ op: 'update', id, set: { pos: pos.map(round4) } }))),
    onCommentTap: (point, block) => comments.startDraft(point, block),
    onDragState: (moving) => document.body.classList.toggle('is-dragging', moving)
  });

  // ---- keyboard (desktop) ----
  const isTyping = (e) => e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
  window.addEventListener('keydown', (e) => {
    if (isTyping(e)) return;
    const mod = e.ctrlKey || e.metaKey;
    const consume = () => { e.preventDefault(); e.stopPropagation(); };
    if (mod && e.code === 'KeyZ') { consume(); (e.shiftKey ? store.redo() : store.undo()) && afterHistory(); return; }
    if (mod && e.code === 'KeyY') { consume(); store.redo() && afterHistory(); return; }
    if (mod && e.code === 'KeyD' && mode === 'edit') { consume(); duplicateSelection(); return; }
    if (mod || e.altKey) return;
    if (e.code === 'Escape' && !openSheetKey()) {
      if (mode === 'comment') setMode(modeBeforeComment);
      else selection.clear();
      return;
    }
    if (e.code === 'KeyC' && !selection.size) { consume(); setMode(mode === 'comment' ? modeBeforeComment : 'comment'); return; }
    if (mode !== 'edit' || !selection.size) return;
    const step = e.shiftKey ? NUDGE_COARSE : NUDGE_FINE;
    const nudges = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    if (nudges[e.code]) { consume(); moveSelection(...nudges[e.code]); return; }
    if (e.code === 'KeyR') { consume(); rotateSelection(e.shiftKey ? -ROTATE_STEP : ROTATE_STEP); return; }
    if (e.code === 'BracketLeft' || e.code === 'BracketRight') { consume(); rotateSelection(e.code === 'BracketLeft' ? ROTATE_FINE : -ROTATE_FINE); return; }
    if (e.code === 'Delete' || e.code === 'Backspace') { consume(); deleteSelection(); return; }
    if (e.code === 'Enter' && selection.size) { consume(); inspector.open(selection.ids); }
  }, { capture: true });

  // ---- server events ----
  api.subscribe((event) => {
    // 'hello' comes on every (re)connection: catch up on what changed while away.
    if (event.type === 'map' || event.type === 'hello') store.remoteChanged(event);
    if (event.type === 'comments' || event.type === 'hello') comments.reload();
  });
  comments.reload();
  renderBottom();

  return {
    store,
    selection,
    /** Local edits or drafts that a reload could interrupt. */
    get hasUnsavedChanges() {
      return store.hasUnsavedChanges || pointer.hasUnsavedChanges || inspector.hasUnsavedChanges || comments.hasUnsavedChanges;
    },
    /** The block under a screen point, as a tap would pick it (tests use it). */
    pick: (x, y) => pointer.pick(x, y)?.block.userData.id ?? null,
    /** Whether floor slabs can be selected (off by default, so a tap on the floor deselects). */
    setFloorsPickable(v) { floorsPickable = v; },
    get floorsPickable() { return floorsPickable; }
  };
}
