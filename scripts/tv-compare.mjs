// TV mode, the same frame twice: drawn live and drawn over the prerendered office (dist/tv-office). Writes both
// pictures and their difference, and prints how many pixels differ and the draw calls and triangles of each.
//   node scripts/tv-compare.mjs --out=DIR [--hour=12:00] [--frames=60] [--density=16]
import { chromium } from '@playwright/test';
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import png from 'upng-js';
import { findChromium } from '../test/support/chromium.js';
import { routeOffice } from '../test/support/office.js';
import { installFakeFrames } from '../test/support/page-hooks.js';
import { drawOptions } from './draws.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const OUT = args.out ?? '.';
const HOUR = args.hour ?? '12:00', FRAMES = Number(args.frames ?? 60), DENSITY = Number(args.density ?? 16);
const DATE = args.date ?? '2026-12-14';

const { launch } = drawOptions(process.env);
const { httpServer, resolvedUrls } = await preview({ root: ROOT, configFile: false, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ ...launch, executablePath: launch.executablePath ?? findChromium() });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1, serviceWorkers: 'block' });
  const origin = new URL(resolvedUrls.local[0]).origin;
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/map') return route.fulfill({ status: 404 });
    return route.continue();
  });
  await routeOffice(page);
  page.on('pageerror', error => console.error('pageerror', error.message));
  page.on('console', m => { if (/tv office|rror/.test(m.text())) console.log(m.text().slice(0, 500)); });
  await page.addInitScript(installFakeFrames);
  await page.goto(`${resolvedUrls.local[0]}?tv=1&debug&tvdemo=1&clock=${DATE}T${HOUR}&weather=clear`, { timeout: 120_000 });
  await page.locator('.loading-screen').waitFor({ state: 'hidden', timeout: 120_000 });
  await page.evaluate(({ density, frames }) => {
    const { viewer } = globalThis.__dbg;
    viewer.rig.pixelArt.setDensity(density, false);
    globalThis.__step(frames, 100); // the demo agents walk and the TV camera aims; the same frame serves both pictures
  }, { density: DENSITY, frames: FRAMES });
  // The pictures of a step load in the background and go to the card one a frame: draw until they are there.
  for (let i = 0; i < 4; i++) {
    await page.evaluate(density => { const { rig } = globalThis.__dbg.viewer; rig.pixelArt.setDensity(density, false); for (let n = 0; n < 5; n++) rig.render(); }, DENSITY);
    await page.waitForTimeout(1500);
  }
  if (args.nolive) await page.evaluate(() => globalThis.__dbg.tvOffice.hideLive(globalThis.__dbg.scene));
  if (args.hide) await page.evaluate(names => globalThis.__dbg.scene.traverse(o => { if (names.split(',').includes(o.name)) o.visible = false; }), args.hide);
  const shots = await page.evaluate(density => {
    const { viewer, renderer } = globalThis.__dbg;
    const { rig } = viewer, px = rig.pixelArt, backdrop = px.backdrop;
    const grab = () => { rig.render(); const info = renderer.info.render; return { url: renderer.domElement.toDataURL('image/png'), calls: info.calls, triangles: info.triangles }; };
    if (!backdrop) throw new Error('No backdrop installed: is dist/tv-office there, with this map?');
    px.setDensity(density, false); // a whole step: the pictures then match the grid exactly
    const withPictures = grab();
    px.setBackdrop(null);
    const live = grab();
    px.setBackdrop(backdrop);
    return { withPictures, live };
  }, DENSITY);
  const decode = shot => png.toRGBA8(png.decode(Buffer.from(shot.url.split(',')[1], 'base64')))[0];
  const live = new Uint8Array(decode(shots.live)), pictures = new Uint8Array(decode(shots.withPictures));
  const { width, height } = png.decode(Buffer.from(shots.live.url.split(',')[1], 'base64'));
  const diff = new Uint8Array(live.length);
  let differing = 0, sum = 0;
  for (let i = 0; i < live.length; i += 4) {
    const d = Math.max(Math.abs(live[i] - pictures[i]), Math.abs(live[i + 1] - pictures[i + 1]), Math.abs(live[i + 2] - pictures[i + 2]));
    if (d > 8) differing++;
    sum += d;
    diff[i] = diff[i + 1] = diff[i + 2] = Math.min(255, d * 4); diff[i + 3] = 255;
  }
  await mkdir(OUT, { recursive: true });
  const tag = `${HOUR.replace(':', '')}-${DENSITY}`;
  await writeFile(`${OUT}/live-${tag}.png`, Buffer.from(shots.live.url.split(',')[1], 'base64'));
  await writeFile(`${OUT}/pictures-${tag}.png`, Buffer.from(shots.withPictures.url.split(',')[1], 'base64'));
  await writeFile(`${OUT}/diff-${tag}.png`, Buffer.from(png.encode([diff.buffer], width, height, 0)));
  console.log(JSON.stringify({ hour: HOUR, density: DENSITY, live: { calls: shots.live.calls, triangles: shots.live.triangles }, pictures: { calls: shots.withPictures.calls, triangles: shots.withPictures.triangles },
    differingPixels: differing, percent: Math.round(differing / (width * height) * 1000) / 10, meanAbsDiff: Math.round(sum / (width * height) * 100) / 100 }));
} finally {
  await browser.close();
  await new Promise(resolve => httpServer.close(resolve));
}
