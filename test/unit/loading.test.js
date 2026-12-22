import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import test from 'node:test';

test('the app has one loading entry', async () => {
  const root = new URL('../../', import.meta.url);
  const html = await readFile(new URL('index.html', root), 'utf8');
  assert.match(html, /class="loading-screen"/);
  assert.match(html, /src="\/src\/loading\/screen\.js"/);
  assert.deepEqual((await readdir(root)).filter(name => /^loading-.*\.html$/.test(name)), []);
});

test('the loading page uses the interface tokens: plain bg, no gradient, ink-2 stage text', async () => {
  const css = await readFile(new URL('../../src/loading/screen.css', import.meta.url), 'utf8');
  assert.match(css, /--bg: #000000;[^}]*--ink: #ededee;[^}]*--ink-2: #c9c9d0;/);
  // The app is dark on every device: a light loading screen flashed white before it.
  assert.doesNotMatch(css, /prefers-color-scheme/);
  assert.doesNotMatch(css, /gradient\(/);
  assert.match(css, /font-size: 15px;\s*line-height: 20px;[^}]*color: var\(--ink-2\)/);
});

test('LoadingScreen_Mark_BuildsOnItsOwnClockNotOnTheStages', async () => {
  const js = await readFile(new URL('../../src/loading/screen.js', import.meta.url), 'utf8');
  assert.match(js, /mountWordmark\(.*buildMs: BUILD_MS/);
  const stages = js.slice(js.indexOf('function showStage'), js.indexOf('function remove'));
  assert.doesNotMatch(stages, /stopMark|mark/i);
});
