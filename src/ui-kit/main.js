/// <reference path="../css-modules.d.ts" />
// The editing UI's components on one page, without the map: the real modules from src/ui and
// src/editor, fed with sample blocks and comments kept in memory. Nothing is saved.
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import '../styles.css';
import './kit.css';
import * as THREE from 'three';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { segmented, switchRow, stepper, group, barButton } from '../ui/controls.js';
import { toast } from '../ui/toast.js';
import { LANGUAGE, text } from '../ui/strings.js';
import { createInspector } from '../editor/inspector.js';
import { createCatalogue } from '../editor/catalogue.js';
import { createComments } from '../editor/comments.js';

const entries = new Map([
  { id: 'sample-desk-1', kind: 'desk', label: text('kitDeskByWindow'), pos: [2.4, 0, -1.2], rot: 90, w: 1.6, d: 0.8 },
  { id: 'sample-desk-2', kind: 'desk', label: text('kitDeskAcross'), pos: [2.4, 0, 0.4], rot: 90 },
  { id: 'sample-chair-1', kind: 'chair', label: text('kitChair'), pos: [1.8, 0, -1.2], rot: -90 }
].map((e) => [e.id, e]));

const inspector = createInspector({
  entryOf: (id) => entries.get(id) ?? null,
  update: (id, set) => { entries.set(id, { ...entries.get(id), ...set }); inspector.refresh([id], []); },
  commit: (ops) => { for (const { id, set } of ops) entries.set(id, { ...entries.get(id), ...set }); inspector.refresh(ops.map((o) => o.id), []); },
  duplicate: () => toast(text('kitDuplicated')),
  remove: () => toast(text('kitDeleted'), { action: { label: text('undo'), run: () => toast(text('kitRestored')) } }),
  zoneOf: () => text('kitRoom')
});

// The catalogue renders its pictures with a WebGL renderer; here one that never reaches the page.
const catalogue = createCatalogue(new THREE.WebGLRenderer({ alpha: true }), (kind) => toast(text('kitChosen').replace('{kind}', kind)));

let comments = [
  { id: 'c1', text: text('kitComment1'), author: 'Team 1', status: 'open', createdAt: new Date(Date.now() - 36e5).toISOString(), pos: [0, 0, 0], replies: [{ role: 'assistant', author: 'assistant', text: text('kitReply1'), createdAt: new Date(Date.now() - 18e5).toISOString() }] },
  { id: 'c2', text: text('kitComment2'), author: 'Team 1', status: 'resolved', createdAt: new Date(Date.now() - 864e5).toISOString(), pos: [0, 0, 0], replies: [] }
];
const fakeApi = {
  getComments: async () => structuredClone(comments),
  reply: async (id, reply) => { comments.find((c) => c.id === id).replies.push({ ...reply, createdAt: new Date().toISOString() }); },
  patchComment: async (id, { status }) => { comments.find((c) => c.id === id).status = status; },
  deleteComment: async (id) => { comments = comments.filter((c) => c.id !== id); },
  addComment: async (c) => { comments.push({ id: `c${comments.length + 1}`, status: 'open', createdAt: new Date().toISOString(), replies: [], ...c }); }
};
const stillViewer = { events: new EventTarget(), toScreen: () => ({ x: 0, y: 0, visible: false }) };
const commentsUi = createComments(stillViewer, /** @type {any} */ (fakeApi), { onYourTurn: () => {}, labelOf: () => null });
commentsUi.reload();

const section = (title, note, ...children) => h('section', { class: 'kit-section' },
  h('h2', {}, title), note ? h('p', { class: 'kit-note' }, note) : null, children);
const button = (label, onClick, extra = '') => h('button', { class: `btn ${extra}`.trim(), type: 'button', onClick }, label);

// Bars as on the map: the top bar floats over the page; the bottom bar sits in its section.
const saveState = h('div', { class: 'save-state', role: 'status', title: text('saveSaved'), dataset: { state: 'saved' } },
  h('span', { class: 'save-state-icon' }, icon('cloudCheck', 18)), h('span', { class: 'visually-hidden' }, text('saveSaved')));
document.getElementById('ui-root').append(h('header', { class: 'top-bar' },
  h('button', { class: 'round-btn', type: 'button', 'aria-label': text('view'), onClick: () => toast(text('kitDisplayPanel')) }, icon('layers')),
  h('div', { class: 'pill' },
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': text('undo'), onClick: () => toast(text('kitUndone')) }, icon('undo')),
    h('button', { class: 'icon-btn', type: 'button', 'aria-label': text('redo'), disabled: true }, icon('redo')),
    saveState)));

// As on the map, the round side button shows only when nothing is selected.
function dock(content, sideIcon, sideLabel) {
  const side = sideIcon && h('button', { class: 'round-btn dock-side', type: 'button', 'aria-label': sideLabel, onClick: () => toast(sideLabel) }, icon(sideIcon, 20));
  const bar = h('nav', { class: `bottom-bar${side ? ' has-side' : ''}`, 'aria-label': text('modeBar') }, content, side);
  return h('div', { class: 'kit-dock' }, bar);
}
function modeBar(selected) {
  const tabs = [['eye', 'modeView'], ['pencil', 'modeEdit'], ['comment', 'modeComments']].map(([i, key]) => {
    const tab = barButton(i, text(key), () => {});
    tab.classList.toggle('is-selected', key === selected);
    tab.setAttribute('aria-pressed', String(key === selected));
    return tab;
  });
  if (selected !== 'modeComments') tabs[2].setDot(true, text('kitReplyWaiting'));
  return h('div', { class: 'bar-row' }, tabs);
}
const selectionBar = h('div', { class: 'bar-stack' },
  h('div', { class: 'selection-chip' }, h('span', { class: 'selection-name' }, text('kitDeskByWindow')),
    h('button', { class: 'icon-btn small', type: 'button', 'aria-label': text('deselect') }, icon('close', 16))),
  h('div', { class: 'bar-row' },
    barButton('rotateLeft', text('rotateLeft'), () => {}), barButton('rotateRight', text('rotateRight'), () => {}),
    barButton('duplicate', text('duplicate'), () => {}), barButton('sliders', text('properties'), () => inspector.open('sample-desk-1')),
    barButton('trash', text('remove'), () => {})));

document.title = text('kitTitle');
document.getElementById('kit-root').append(
  h('header', { class: 'kit-head' },
    h('h1', {}, text('kitTitle')),
    h('p', {}, text('kitIntro'))),
  section(text('kitBottomBar'), text('kitBottomBarNote'), dock(modeBar('modeEdit'), 'plus', text('add'))),
  section(text('kitSelectionBar'), null, dock(selectionBar)),
  section(text('kitCommentsBar'), null, dock(h('div', { class: 'bar-stack' }, h('div', { class: 'hint' }, text('kitCommentsHint')), modeBar('modeComments')), 'list', text('commentList'))),
  section(text('kitControls'), null, h('div', { class: 'kit-panel' },
    group(text('kitChoice'), segmented(text('light'), [['day', text('day')], ['night', text('night')]], 'day', () => {})),
    group(text('kitSwitch'), switchRow(text('tourTrail'), true, () => {})),
    group(text('kitNumber'), h('div', { class: 'rows' },
      stepper(text('kitWidth'), 1.6, { step: 0.05, min: 0.4, max: 4, unit: 'm' }, () => {}),
      stepper(text('kitRotation'), 90, { step: 15, min: -360, max: 360, unit: '°' }, () => {}))))),
  section(text('kitListItems'), text('kitListNote'), h('div', { class: 'rows' },
    ...['mara.rossi@example.com', 'a.very.long.local.part.for.testing.overflow@subdomain.example.com'].map((email, i) => h('div', { class: 'row list-item' },
      h('span', { class: 'list-row-main' }, h('span', { class: 'list-row-text ellipsis', title: email }, email), h('span', { class: 'list-row-meta tabular ellipsis' }, new Date(Date.UTC(2026, 11, 14, 10 + i, 30)).toLocaleString(LANGUAGE, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }))),
      h('div', { class: 'row-actions' }, h('button', { class: 'btn is-small', type: 'button' }, text('kitApprove')), h('button', { class: 'btn is-small', type: 'button' }, text('kitReject'))))))),
  section(text('kitSheets'), text('kitSheetsNote'), h('div', { class: 'kit-actions' },
    button(text('kitPropertiesOne'), () => inspector.open('sample-desk-1')),
    button(text('kitPropertiesMany'), () => inspector.open(['sample-desk-1', 'sample-desk-2'])),
    button(text('add'), () => catalogue.open()),
    button(text('modeComments'), () => commentsUi.openList()))),
  section(text('kitNotices'), null, h('div', { class: 'kit-actions' },
    button(text('kitNotice'), () => toast(text('saveSaved'))),
    button(text('kitNoticeWithAction'), () => toast(text('kitDeleted'), { action: { label: text('undo'), run: () => toast(text('kitRestored')) } })))),
  section(text('kitButtons'), null, h('div', { class: 'kit-actions' },
    h('button', { class: 'btn', type: 'button' }, icon('duplicate', 16), text('duplicate')),
    h('button', { class: 'btn is-danger', type: 'button' }, icon('trash', 16), text('remove')),
    h('button', { class: 'round-btn', type: 'button', 'aria-label': text('view') }, icon('layers'))))
);
