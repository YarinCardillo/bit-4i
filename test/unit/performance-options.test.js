import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPerformanceOptions } from '../../src/viewer/performance-options.js';
import { startPerformance } from '../../src/viewer/performance.js';

const read = search => readPerformanceOptions(new URLSearchParams(search));
const defaults = {
  showOverlay: false, hasSunbeams: true,
  isSmooth: true, hasGrass: true, dprCap: undefined
};

test('unknown performance option values leave the default settings in place', () => {
  assert.deepEqual(read(''), defaults);
  assert.deepEqual(read('perf=0&light=no&upscale=no&grass=false&dpr=3'), defaults);
  assert.deepEqual(read('perf&fps&dpr=1.5'), defaults);
});

test('diagnostic switches leave the default render settings in place without perf=1', () => {
  const switches = 'light=0&upscale=0&grass=0&dpr=1';
  assert.deepEqual(read(switches), defaults);
  assert.deepEqual(read(`perf=0&${switches}`), defaults);
  assert.deepEqual(read(`debug&fps&${switches}`), { ...defaults, showOverlay: true });
});

test('each perf=1 switch disables its pass independently and DPR accepts only the supported caps', () => {
  for (const [query, expected] of [
    ['light=0', { hasSunbeams: false }],
    ['upscale=0', { isSmooth: false }],
    ['grass=0', { hasGrass: false }],
    ['dpr=1', { dprCap: 1 }],
    ['dpr=2', { dprCap: 2 }]
  ]) assert.deepEqual(read(`perf=1&${query}`), { ...defaults, showOverlay: true, ...expected });
  assert.deepEqual(read('perf=1&dpr=3'), { ...defaults, showOverlay: true });
});

test('perf=1 and debug fps show the overlay with the default look', () => {
  assert.deepEqual(read('perf=1'), { ...defaults, showOverlay: true });
  assert.deepEqual(read('debug&fps&light=piana&forza=alta&upscale=off'),
    { ...defaults, showOverlay: true });
  assert.deepEqual(read('perf=1&light=piana&forza=alta&upscale=off'),
    { ...defaults, showOverlay: true });
});

test('a session without an overlay reports once per foreground session and resets on both resume events', async t => {
  const start = t.mock.fn();
  const sendBeacon = t.mock.fn(() => true);
  const page = Object.assign(new EventTarget(), { devicePixelRatio: 2, __dbg: {} });
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    getElementById() { throw new Error('a regular session built the overlay'); }
  });
  const gl = { RENDERER: 7937, getExtension: () => null, getParameter: () => 'Test GPU' };
  const info = { programs: [], memory: { textures: 0, geometries: 0 } };
  const viewer = { start, rig: { renderer: { info, getContext: () => gl } } };
  let modelLoads = 0;
  for (const [key, value] of Object.entries({
    document, window: page, screen: { width: 390, height: 844 }, location: { protocol: 'https:' },
    navigator: { userAgent: 'iPhone Safari/1', maxTouchPoints: 1, sendBeacon }
  })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    });
  }
  startPerformance(viewer, { ...read(''), isDebug: true, getModelLoads: () => modelLoads });
  assert.equal(start.mock.callCount(), 1);
  const [onFrame] = start.mock.calls[0].arguments;
  for (let time = 2000; time <= 12000; time += 20) onFrame(time, 73);
  assert.equal(sendBeacon.mock.callCount(), 0);
  document.hidden = true;
  document.dispatchEvent(new Event('visibilitychange'));
  page.dispatchEvent(new Event('pagehide'));
  assert.equal(sendBeacon.mock.callCount(), 1);
  const [url, body] = sendBeacon.mock.calls[0].arguments;
  assert.equal(url, '/api/perf');
  const summary = JSON.parse(await body.text());
  assert.deepEqual([summary.seconds, summary.avgFps, summary.drawCalls, summary.dpr], [10, 50, 73, 2]);

  document.hidden = false;
  document.dispatchEvent(new Event('visibilitychange'));
  onFrame(20000, 50);
  assert.equal(page.__dbg.perf.seconds, 0);
  assert.equal(page.__dbg.perf.frameMs, 0);
  info.memory.textures++;
  onFrame(20020, 51);
  modelLoads++;
  onFrame(20100, 51);
  onFrame(20170, 51);
  assert.deepEqual(page.__dbg.perf.stalls, [
    { ms: 80, cause: 'load', atSeconds: 0.1 },
    { ms: 70, cause: 'model', atSeconds: 0.17 }
  ]);

  page.dispatchEvent(new Event('pageshow'));
  assert.equal(page.__dbg.perf.frameMs, 0);
  assert.deepEqual(page.__dbg.perf.stalls, []);
  for (let time = 40000; time <= 50000; time += 20) onFrame(time, 60);
  page.dispatchEvent(new Event('pagehide'));
  assert.equal(sendBeacon.mock.callCount(), 2);
  const resumed = JSON.parse(await sendBeacon.mock.calls[1].arguments[1].text());
  assert.deepEqual([resumed.seconds, resumed.avgFps, resumed.drawCalls, resumed.stalls], [10, 50, 60, []]);
});
