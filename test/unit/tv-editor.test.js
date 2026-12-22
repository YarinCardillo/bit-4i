import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import '../support/office.js';
import { createMapStore } from '../../src/editor/map-store.js';
import { EMPTY_OFFICE } from '../../src/shared/office.js';

test('the editor can save a map change after using the TV demo, and the TV reloads after a lost graphics context', async t => {
  const map = { zones: [{ name: 'office', blocks: [{ id: 'desk' }] }] };
  const saved = [];
  const demo = { list: () => [] };
  const canvas = new EventTarget();
  let editor, tvAgents, reloads = 0;
  const api = {
    getMap: async () => ({ map, office: EMPTY_OFFICE, rev: 1, canEdit: true }),
    postOps: async ops => { saved.push(ops); return { rev: 2 }; }
  };
  const viewer = {
    applyView() {}, mapChanged() {}, precompileShaders: async () => {}, watchCanvasTextures() {},
    events: new EventTarget(),
    rig: { renderer: { getContext() {}, domElement: canvas } }
  };
  const modules = {
    './viewer/viewer.js': { createViewer: () => viewer, isSoftwareRenderer: () => true },
    './scene/organic.js': { isOrganic: false, loadOrganicAssets() {}, getCompletedModelLoads() {} },
    './viewer/characters.js': { installCharacters() {} },
    './viewer/receptionist.js': { installReceptionist() {} },
    './viewer/colleagues.js': { installColleagues() {} },
    './viewer/office-staff.js': { installOfficeStaff() { return { mapChanged() {} }; } },
    './viewer/office-mugs.js': { installOfficeMugs() {} },
    './viewer/visitors.js': { installVisitors() {} },
    './viewer/doors.js': { installDoors() {} },
    './viewer/agents.js': { installAgents() {} },
    './viewer/map-clock.js': { clockPins: () => ({}), shownTime() {}, startMapClock() {} },
    './viewer/game-panels.js': { installGame() {} },
    './viewer/player-arrival.js': { arriveAsPlayer() {} },
    './viewer/performance.js': { startPerformance() {} },
    './ui/view-panel.js': { createViewPanel() {} },
    './editor/api.js': { createApi: () => api },
    './editor/editor.js': {
      installEditor(_viewer, { onMapChange }) {
        editor = createMapStore({ api, onChange: () => onMapChange(editor.map), onStatus() {} });
        editor.init(map, 1);
        return editor;
      }
    },
    './viewer/tv-demo.js': { createTvDemo: () => demo },
    './viewer/tv.js': { installTv(_viewer, agents) { tvAgents = agents; } },
    // The real one starts a once-a-minute report timer that would keep the test process alive.
    './viewer/tv-stats.js': { installTvStats() {} },
    // These two need a real document.
    './ui/tv-qr.js': { showTvQr() {} },
    './viewer/tv-light.js': { installTvLight() {} },
    './ui/tv-still.js': { createTvStill() {} }
  };
  const entry = new URL('../../src/main.js', import.meta.url);
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (context.parentURL === entry.href && (modules[specifier] || /\.(css|json)$/.test(specifier))) {
        return { url: 'tv-editor-test:' + specifier, shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (!url.startsWith('tv-editor-test:')) return next(url, context);
      const path = url.slice('tv-editor-test:'.length);
      const exports = Object.keys(modules[path] ?? {}).map(name =>
        `export const ${name} = globalThis.tvEditorModules[${JSON.stringify(path)}].${name};`);
      return { format: 'module', source: exports.join('\n') || 'export default null;', shortCircuit: true };
    }
  });
  t.after(() => hook.deregister());
  const globals = {
    tvEditorModules: modules,
    document: Object.assign(new EventTarget(), { getElementById() {} }),
    location: { reload() { reloads++; } },
    window: Object.assign(new EventTarget(), { location: { search: '?tv=1&debug&tvdemo=1' } })
  };
  Object.assign(globalThis, globals);
  t.after(() => { for (const key of Object.keys(globals)) delete globalThis[key]; });

  const { start } = await import(entry.href);
  await start();
  assert.equal(tvAgents, demo);
  assert.equal(globals.window.__dbg.agents, demo);
  const ops = [{ op: 'remove', id: 'desk' }];
  editor.commit(ops);
  assert.deepEqual(saved, [ops]);
  canvas.dispatchEvent(new Event('webglcontextrestored'));
  assert.equal(reloads, 1);
});
