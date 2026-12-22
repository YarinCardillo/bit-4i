import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSummary, coarsePlatform, createPerfReporter } from '../../src/viewer/perf-summary.js';

test('user agent details collapse to device, OS and browser families', () => {
  for (const [userAgent, touches, device, os, browser] of [
    ['iPhone; CPU iPhone OS 17 Mobile Safari/605.1', 5, 'phone', 'iOS', 'Safari'],
    ['Macintosh; Intel Mac OS X Version/17.6 Safari/605.1', 5, 'tablet', 'iOS', 'Safari'],
    ['Linux; Android 14 Chrome/125 Mobile Safari/537', 5, 'phone', 'Android', 'Chrome'],
    ['Linux; Android 13 Firefox/126 Tablet', 5, 'tablet', 'Android', 'Firefox'],
    ['Windows NT 10.0 Chrome/120 Safari/537 Edg/120', 0, 'desktop', 'Windows', 'Edge'],
    ['Macintosh; Intel Mac OS X Chrome/125 Safari/537', 0, 'desktop', 'macOS', 'Chrome'],
    ['Linux x86_64 Firefox/130', 0, 'desktop', 'Linux', 'Firefox'],
    ['unrecognized', 0, 'desktop', 'Other', 'Other']
  ]) assert.deepEqual(coarsePlatform({ userAgent, maxTouchPoints: touches }), { device, os, browser });
});

const stats = {
  seconds: 12, avgFps: 60, lowFps: 40, minFps: 36, drawCalls: 400, maxDrawCalls: 500,
  stalls: [{ ms: 73, cause: 'compile', atSeconds: 0.4 }],
  stallCounts: { compile: 1, load: 0, model: 0, other: 0 }
};

function environment(extension) {
  const gl = { RENDERER: 1, getExtension: () => extension, getParameter: key => key === 2 ? 'GPU model' : 'Masked GPU' };
  return {
    navigator: { userAgent: 'iPad Mobile Safari/605.1', maxTouchPoints: 5 },
    screen: { width: 900, height: 1200 }, dpr: 2, look: 'default', gl
  };
}

test('the summary contains only the specified measurements and bounded GPU description', () => {
  const env = environment({ UNMASKED_RENDERER_WEBGL: 2 });
  assert.deepEqual(buildSummary(stats, env), {
    v: 2, device: 'tablet', os: 'iOS', browser: 'Safari', screen: [900, 1200], dpr: 2,
    look: 'default', gpu: 'GPU model', seconds: 12, avgFps: 60, lowFps: 40, minFps: 36, drawCalls: 400,
    stalls: stats.stalls, stallCounts: stats.stallCounts
  });
  assert.equal(buildSummary(stats, environment(null)).gpu, 'Masked GPU');
  env.gl.getParameter = () => 'x'.repeat(160);
  assert.equal(buildSummary(stats, env).gpu.length, 120);
});

test('only an eligible real session queues a JSON beacon, once across hide events', async () => {
  const env = environment(null);
  const sent = [];
  env.navigator.sendBeacon = (url, blob) => { sent.push({ url, blob }); return true; };
  let seconds = 9.99;
  const report = createPerfReporter(() => ({ ...stats, seconds }), env);
  report();
  assert.equal(sent.length, 0);
  seconds = 10;
  env.navigator.webdriver = true;
  report();
  assert.equal(sent.length, 0);
  env.navigator.webdriver = false;
  report();
  report();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, '/api/perf');
  assert.equal(sent[0].blob.type, 'application/json');
  assert.deepEqual(JSON.parse(await sent[0].blob.text()), buildSummary({ ...stats, seconds }, env));
});
