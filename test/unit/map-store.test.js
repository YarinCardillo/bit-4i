// The editor's save queue: what it does when the server refuses with 401 (the admin session ended).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMapStore } from '../../src/editor/map-store.js';

test('map edits stay unsaved until all queued writes are acknowledged', async () => {
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const responses = [first, second];
  const saved = Promise.withResolvers();
  let writes = 0;
  const store = createMapStore({
    api: { postOps: () => responses[writes++].promise },
    onChange() {},
    onStatus({ state }) {
      if (state === 'saved' && writes === 2) saved.resolve();
    }
  });
  store.init({ zones: [{ name: 'Test', blocks: [{ id: 'desk', kind: 'desk', label: 'Desk', pos: [0, 0, 0] }] }] }, 0);
  assert.equal(store.hasUnsavedChanges, false, 'a newly loaded map is clean');

  store.commit([{ op: 'update', id: 'desk', set: { label: 'First edit' } }]);
  assert.equal(store.hasUnsavedChanges, true, 'the first write is in flight');
  store.commit([{ op: 'update', id: 'desk', set: { label: 'Second edit' } }]);
  assert.equal(writes, 1, 'the second write is queued');
  assert.equal(store.hasUnsavedChanges, true);

  first.resolve({ rev: 1 });
  await first.promise;
  assert.equal(writes, 2);
  assert.equal(store.hasUnsavedChanges, true, 'the second write is still in flight');
  second.resolve({ rev: 2 });
  await saved.promise;
  assert.equal(store.hasUnsavedChanges, false);
  assert.equal(store.canUndo, true, 'saved history does not count as unsaved changes');
});

const MAP = { zones: [{ blocks: [{ id: 'b1', pos: [0, 0, 0] }] }] };
const OPS = [{ op: 'update', id: 'b1', set: { pos: [1, 0, 1] } }];

test('Save_Unauthorized_ReportsSignInAndKeepsTheEditQueued', async () => {
  const states = [];
  let signedIn = false;
  const api = { async postOps() {
    if (!signedIn) throw Object.assign(new Error('administrator token required'), { status: 401 });
    return { rev: 1 };
  } };
  const store = createMapStore({ api, onChange() {}, onStatus: s => states.push(s.state) });
  store.init(structuredClone(MAP), 0);
  store.commit(OPS);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(states.includes('signin'), 'a 401 is its own state, not offline');
  assert.ok(!states.includes('offline'));
  assert.equal(store.hasUnsavedChanges, true, 'the edit stays queued');
  signedIn = true; // signed in again from another tab: the retry saves it
  await new Promise(resolve => { const timer = setInterval(() => { if (!store.hasUnsavedChanges) { clearInterval(timer); resolve(); } }, 50); });
  assert.equal(states.at(-1), 'saved');
});
