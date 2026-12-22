import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reloadForBuild, watchVersion } from '../../src/ui/version-check.js';

test('the version watcher checks while visible and reports a new build once', async t => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  const browser = new EventTarget();
  globalThis.document = page;
  globalThis.window = browser;
  t.after(() => {
    delete globalThis.document;
    delete globalThis.window;
  });
  let interval;
  t.mock.method(globalThis, 'setInterval', (check, ms) => {
    assert.equal(ms, 60_000);
    interval = check;
  });
  let version = 'installed';
  const fetchVersion = t.mock.method(globalThis, 'fetch', async () => {
    if (version === null) throw new Error('offline');
    return Response.json({ id: version });
  });
  const update = t.mock.fn();
  const show = persisted => browser.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));

  watchVersion('installed', update);
  await setImmediate();
  assert.equal(fetchVersion.mock.callCount(), 1);
  const [path, opts] = fetchVersion.mock.calls[0].arguments;
  assert.equal(path, '/version.json');
  assert.equal(opts.cache, 'no-store');
  assert.equal(update.mock.callCount(), 0);

  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  interval();
  show(true);
  assert.equal(fetchVersion.mock.callCount(), 1);

  page.hidden = false;
  show(false);
  assert.equal(fetchVersion.mock.callCount(), 1);
  version = null;
  page.dispatchEvent(new Event('visibilitychange'));
  await setImmediate();
  assert.equal(fetchVersion.mock.callCount(), 2);
  assert.equal(update.mock.callCount(), 0);

  version = '';
  interval();
  await setImmediate();
  assert.equal(fetchVersion.mock.callCount(), 3);
  assert.equal(update.mock.callCount(), 0);

  version = 'published';
  show(true);
  interval(); // A simultaneous check shares the pending request.
  await setImmediate();
  assert.equal(fetchVersion.mock.callCount(), 4);
  assert.equal(update.mock.callCount(), 1);
  interval();
  await setImmediate();
  assert.equal(fetchVersion.mock.callCount(), 5);
  assert.equal(update.mock.callCount(), 1);
});

test('a reload for the same build waits five minutes, another build does not wait', t => {
  t.mock.timers.enable({ apis: ['Date'] });
  const items = new Map();
  const storage = { getItem: key => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
  const reload = t.mock.fn();
  const ask = id => reloadForBuild(id, { storage, reload });

  assert.equal(ask('next'), true);
  t.mock.timers.tick(5 * 60_000 - 1);
  assert.equal(ask('next'), false);
  assert.equal(reload.mock.callCount(), 1);
  t.mock.timers.tick(1);
  assert.equal(ask('next'), true);
  assert.equal(ask('later'), true);
  assert.equal(reload.mock.callCount(), 3);
});
