// The View panel on a minimal stand-in for the DOM: what it shows, and that using it stays in the browser.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

function fakeElement(tag) {
  return {
    tag, children: [], dataset: {}, style: {}, attrs: {}, listeners: {}, className: '',
    classList: { add() {}, remove() {}, toggle() {} },
    setAttribute(key, value) { this.attrs[key] = value; },
    removeAttribute(key) { delete this.attrs[key]; },
    addEventListener(type, listener) { this.listeners[type] = listener; },
    append(...nodes) { this.children.push(...nodes); },
    replaceChildren(...nodes) { this.children = nodes; },
    remove() {}, closest: () => null, querySelector: () => null
  };
}
const all = (node) => (typeof node === 'string' ? [] : [node, ...node.children.flatMap(all)]);
const textOf = (node) => (typeof node === 'string' ? node : node.children.map(textOf).join(' '));

const roots = new Map();
const calls = [];
const sent = [];
let createViewPanel;

before(async () => {
  globalThis.window = { addEventListener() {} };
  globalThis.document = {
    createElement: fakeElement, body: fakeElement('body'),
    getElementById: (id) => roots.get(id) ?? roots.set(id, fakeElement('div')).get(id)
  };
  const record = (name) => function () { sent.push(name); return Promise.resolve(); };
  globalThis.fetch = record('fetch');
  globalThis.XMLHttpRequest = record('xhr');
  globalThis.WebSocket = record('websocket');
  Object.defineProperty(globalThis.navigator, 'sendBeacon', { value: record('beacon'), configurable: true });
  ({ createViewPanel } = await import('../../src/ui/view-panel.js'));
});

function openPanel(options) {
  const call = (name) => (...args) => calls.push([name, ...args]);
  const stop = { ts: '00:00', title: 'Reading corner', desc: '', pinPos: {} };
  const viewer = {
    tour: { stops: [stop], index: -1, isActive: false, focusStop: call('focusStop'), focusOverview: call('focusOverview'), clearFocus: call('clearFocus'), startAutoTour: call('startAutoTour'), stopAutoTour: call('stopAutoTour') },
    rig: { pixelArt: {}, zoom: call('zoom') },
    events: new EventTarget(), lightMode: 'auto', saturation: 0, isTrailVisible: false, pinsVisible: false, hasTour: options?.hasTour ?? true,
    setLightMode: call('setLightMode'), setSaturation: call('setSaturation'), setTrailVisible: call('setTrailVisible'), setPinsVisible: call('setPinsVisible')
  };
  roots.set('sheet-root', fakeElement('div'));
  calls.length = sent.length = 0;
  createViewPanel(viewer, options).open();
  return roots.get('sheet-root');
}

test('ViewPanel_EveryControl_SendsNothingToTheServer', () => {
  const sheet = openPanel();
  for (const el of all(sheet)) {
    // The language switch reloads the page and the close button closes it: neither is a view setting.
    if (el.attrs['aria-label'] === 'Close' || ['IT', 'EN'].includes(textOf(el))) continue;
    if (el.tag === 'input') Object.assign(el, { value: '20', checked: true });
    for (const type of ['click', 'change', 'input']) el.listeners[type]?.({ target: el });
  }
  const used = new Set(calls.map(([name]) => name));
  for (const name of ['zoom', 'setLightMode', 'setSaturation', 'setTrailVisible', 'setPinsVisible', 'focusOverview']) {
    assert.ok(used.has(name), `${name} was driven`);
  }
  assert.deepEqual(sent, []);
});

const groupNamed = (sheet, name) => all(sheet).find(el => el.className === 'group' && textOf(el.children[0]) === name);

test('ViewPanel_Zoom_TwoButtonsInOneRowWithNoSharedBackground', () => {
  const zoom = groupNamed(openPanel(), 'Zoom').children[1];
  assert.equal(zoom.className, 'sheet-actions');
  assert.deepEqual(zoom.children.map(textOf), ['Zoom out', 'Zoom in']);
});

test('ViewPanel_Groups_HaveNoTour', () => {
  const sheet = openPanel();
  assert.equal(groupNamed(sheet, 'Tour'), undefined);
  assert.doesNotMatch(textOf(sheet), /Start the tour|Reading corner/);
});

test('ViewPanel_OldGraphicsChoice_DoesNotShowGraphicsSettings', () => {
  const sheet = openPanel({ quality: { choice: 'light', setChoice() {} } });
  assert.equal(groupNamed(sheet, 'Graphics'), undefined);
});

test('ViewPanel_TourHidden_HasNoShowGroupAndNoPins', () => {
  roots.set('overlay-root', fakeElement('div'));
  const sheet = openPanel({ hasTour: false });
  assert.equal(groupNamed(sheet, 'Show'), undefined);
  assert.equal(all(roots.get('overlay-root')).some(el => el.className === 'tour-pin'), false);
});
