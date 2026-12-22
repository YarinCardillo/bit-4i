// TV mode on the Mac under CPU throttling: frame rate, frame time and where a frame goes.
// node scripts/tv-bench.mjs [--seconds=20] [--throttle=6] [--hour=12:00] [--software] [--live] [--parts]
// Needs a built dist/ (npx vite build). BIT4I_CHROMIUM selects a Chromium executable.
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import { findChromium } from '../test/support/chromium.js';
import { routeOffice } from '../test/support/office.js';
import { drawOptions } from './draws.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const SECONDS = Number(args.seconds ?? 20), THROTTLE = Number(args.throttle ?? 6), HOUR = args.hour ?? '12:00';
const VIEWPORT = { width: 1280, height: 720 };
const FIXTURE_DATE = '2026-12-14';

// --software: swiftshader, a stand-in for a weak GPU (the Mac's own GPU hides the TV's limit).
const { launch } = drawOptions(process.env, args.software ? 'linux' : process.platform);
const { httpServer, resolvedUrls } = await preview({ root: ROOT, configFile: false, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ ...launch, executablePath: launch.executablePath ?? findChromium() });
try {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const origin = new URL(resolvedUrls.local[0]).origin;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/map') return route.fulfill({ status: 404 });
    return route.continue();
  });
  await routeOffice(page);
  page.on('pageerror', error => console.error('pageerror', error.message));
  await page.addInitScript(() => {
    // Time the render call and the whole animation frame, whatever the viewer does between them.
    const raf = globalThis.requestAnimationFrame.bind(globalThis);
    globalThis.requestAnimationFrame = cb => raf(time => { const s = performance.now(); cb(time); const log = globalThis.__log; if (log?.pending) { log.total.push(performance.now() - s); log.pending = false; } });
  });
  const client = await page.context().newCDPSession(page);
  await page.goto(`${resolvedUrls.local[0]}?tv=1&debug&tvdemo=1&clock=${FIXTURE_DATE}T${HOUR}&weather=clear`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => globalThis.__dbg?.viewer.clockState, null, { polling: 200, timeout: 120_000 });
  await page.locator('.loading-screen').waitFor({ state: 'hidden', timeout: 120_000 });
  if (THROTTLE > 1) await client.send('Emulation.setCPUThrottlingRate', { rate: THROTTLE });
  await page.evaluate(() => {
    const { viewer, renderer } = globalThis.__dbg;
    const { rig } = viewer;
    const uploads = globalThis.__uploads = [];
    const init = renderer.initTexture.bind(renderer);
    renderer.initTexture = t => { const s = performance.now(); init(t); uploads.push(Math.round(performance.now() - s)); };
    const run = rig.render.bind(rig);
    const log = globalThis.__log = { intervals: [], render: [], total: [], draws: [], triangles: [], last: null, pending: false };
    const px = rig.pixelArt; log.reasons = {}; log.densities = {};
    rig.render = (...a) => { log.pending = true; const s = performance.now(); run(...a); const why = px.backdrop?.misses.reason ?? 'off'; log.reasons[why || 'drawn'] = (log.reasons[why || 'drawn'] ?? 0) + 1; const d = Math.round(px.displayedArtPerMetre); log.densities[d] = (log.densities[d] ?? 0) + 1; log.render.push(performance.now() - s); (log.rows ??= []).push([d, Math.round(performance.now() - s), why || 'drawn']); log.draws.push(renderer.info.render.calls); log.triangles.push(renderer.info.render.triangles); };
    viewer.events.addEventListener('rendered', ({ elapsed }) => {
      if (log.last !== null) log.intervals.push((elapsed - log.last) * 1000);
      log.last = elapsed;
    });
  });
  await page.waitForTimeout(4000); // the prerendered office loads in the background
  if (args.live) await page.evaluate(() => globalThis.__dbg.viewer.rig.pixelArt.setBackdrop(null));
  else if (!(await page.evaluate(() => Boolean(globalThis.__dbg.viewer.rig.pixelArt.backdrop)))) throw new Error('No prerendered office installed (dist/tv-office): pass --live to measure the live scene');
  await page.evaluate(() => { for (const k of Object.keys(globalThis.__log)) if (Array.isArray(globalThis.__log[k])) globalThis.__log[k].length = 0; });
  await page.waitForTimeout(SECONDS * 1000);
  const result = await page.evaluate(() => {
    const log = globalThis.__log;
    const stat = a => { const s = [...a].sort((x, y) => x - y); const n = s.length; return { n, mean: s.reduce((p, c) => p + c, 0) / n, p50: s[Math.floor(n / 2)], p95: s[Math.ceil(n * 0.95) - 1], max: s[n - 1] }; };
    return { rows: log.rows, uploads: globalThis.__uploads, reasons: log.reasons, densities: log.densities, interval: stat(log.intervals), render: stat(log.render), frame: stat(log.total), update: stat(log.total.map((t, i) => t - (log.render[i] ?? 0))), draws: stat(log.draws), triangles: stat(log.triangles) };
  });
  const r = x => Math.round(x * 10) / 10;
  const row = (name, s) => `${name}: mean ${r(s.mean)} p50 ${r(s.p50)} p95 ${r(s.p95)} max ${r(s.max)} (n ${s.n})`;
  console.log(`throttle ${THROTTLE}x, ${VIEWPORT.width}x${VIEWPORT.height}, hour ${HOUR}`);
  if (args.rows) console.log(JSON.stringify(result.rows));
  console.log('texture uploads (ms each):', JSON.stringify(result.uploads));
  console.log('fps', r(1000 / result.interval.mean), JSON.stringify(result.reasons), 'densities', JSON.stringify(result.densities));
  for (const k of ['interval', 'frame', 'update', 'render', 'draws', 'triangles']) console.log(row(k, result[k]));
  if (args.parts) {
    await client.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    console.log(JSON.stringify(await page.evaluate(() => {
      const { viewer, renderer, scene } = globalThis.__dbg;
      const { rig } = viewer;
      const gl = renderer.getContext(), pixel = new Uint8Array(4);
      const measure = () => { const t = []; let draws = 0, tris = 0; for (let i = 0; i < 5; i++) { const s = performance.now(); rig.render(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel); t.push(performance.now() - s); draws = renderer.info.render.calls; tris = renderer.info.render.triangles; } t.sort((a, b) => a - b); return { ms: Math.round(t[2] * 10) / 10, draws, tris }; };
      const out = { all: measure(), children: [] };
      for (const child of scene.children) {
        if (!child.visible) continue;
        child.visible = false;
        const m = measure();
        child.visible = true;
        out.children.push({ name: child.name || child.type, type: child.type, count: child.children.length, saves: { ms: Math.round((out.all.ms - m.ms) * 10) / 10, draws: out.all.draws - m.draws, tris: out.all.tris - m.tris } });
      }
      out.children.sort((a, b) => b.saves.draws - a.saves.draws);
      return out;
    }), null, 1));
  }
} finally {
  await browser.close();
  httpServer.close();
}
