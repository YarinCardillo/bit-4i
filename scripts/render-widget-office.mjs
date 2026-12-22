import { chromium } from '@playwright/test';
import { chmod, rename, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import png from 'upng-js';
import { OFFICE_SNAPSHOT, officeInputHash } from '../server/widget-office.js';
import { findChromium } from '../test/support/chromium.js';
import { office as folder, routeOffice } from '../test/support/office.js';
import { installFakeFrames } from '../test/support/page-hooks.js';
import { drawOptions, withBrowserLock } from './draws.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const OFFICE_CLOCK = '2026-12-14T12:00';
const VIEWPORT = { width: 3168, height: 2784 };
const CAMERA_DENSITY = 16;
const PNG_BYTE_BUDGET = 195_000; // Leaves room for the card after base64 encoding.
// The card's picture looks at the office's own point, with the shrine in the same frame so the route can pan between them.
const CAMERA_TARGET = folder.cardCamera;
const RENDER_TIMEOUT = 120_000;

// Software drawing on a Mac too: the GPU adds the grass, and the picture outgrows the card's budget.
const { launch, lock } = drawOptions(process.env, 'linux');
await withBrowserLock(lock, async () => {
  const inputHash = officeInputHash();
  const { httpServer, resolvedUrls } = await preview({
    root: ROOT, configFile: false, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 }
  });
  let browser;
  try {
    browser = await chromium.launch({ ...launch, executablePath: launch.executablePath ?? findChromium() });
    const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce', serviceWorkers: 'block' });
    const base = resolvedUrls.local[0];
    const origin = new URL(base).origin;
    const failures = [];
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.origin !== origin) return route.abort();
      if (url.pathname === '/api/map') return route.fulfill({ status: 404 });
      return route.continue();
    });
    await routeOffice(page);
    page.on('pageerror', error => failures.push(error.message));
    page.on('console', message => {
      if (/models not loaded|THREE.WebGLProgram|Render warm-up unavailable/.test(message.text())) failures.push(message.text());
    });
    await page.addInitScript(installFakeFrames);
    await page.goto(`${base}?debug&warmup=${RENDER_TIMEOUT}&clock=${OFFICE_CLOCK}&weather=clear`, { timeout: RENDER_TIMEOUT });
    await page.locator('.loading-screen').waitFor({ state: 'hidden', timeout: RENDER_TIMEOUT });
    const office = await page.evaluate(({ target, density }) => {
      const { viewer, renderer, characters, scene } = globalThis.__dbg;
      const { rig } = viewer;
      const { pixelArt } = rig;
      if (!pixelArt || viewer.isLight || viewer.clockState.daylight <= 0) throw new Error('Expected the full daytime pixel-art game');
      viewer.setTrailVisible(false);
      rig.setPose(rig.controls.target.clone().fromArray(target));
      pixelArt.setDensity(density / pixelArt.fine, false);
      if (pixelArt.displayedArtPerMetre !== density) throw new Error('Unexpected office capture density');
      characters.cleaner.removeFromParent();
      characters.drone.removeFromParent();
      globalThis.__step(2);
      const { width, height } = pixelArt.viewport;
      const origin = rig.controls.target.clone().set(0, 0, 0).project(rig.camera);
      const canvas = globalThis.document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(renderer.domElement, 0, 0, width, height);
      const hemi = scene.children.find(object => object.isHemisphereLight);
      const phasedColour = (colour, intensity) => colour.toArray().map(channel => channel * intensity / Math.PI);
      const { sun, sunAxis } = viewer.lighting;
      const light = {
        axis: sunAxis.toArray(), sun: phasedColour(sun.color, sun.intensity),
        sky: phasedColour(hemi.color, hemi.intensity), ground: phasedColour(hemi.groundColor, hemi.intensity)
      };
      return {
        width, height, light, density, target: rig.controls.target.toArray(),
        origin: [(origin.x + 1) * width / 2, (1 - origin.y) * height / 2],
        png: canvas.toDataURL('image/png').split(',')[1]
      };
    }, { target: CAMERA_TARGET, density: CAMERA_DENSITY });
    if (failures.length) throw new Error(failures.join('\n'));
    // A PNG palette keeps the original art-pixel grid under the card's HTML size budget.
    const decoded = png.decode(Uint8Array.from(Buffer.from(office.png, 'base64')).buffer);
    const frames = png.toRGBA8(decoded);
    const encode = colours => Buffer.from(png.encode(frames, office.width, office.height, colours));
    const fullPalette = encode(256);
    const packed = fullPalette.length <= PNG_BYTE_BUDGET ? fullPalette : encode(128);
    const pending = new URL('office.json.tmp', OFFICE_SNAPSHOT);
    await writeFile(pending, JSON.stringify({ ...office, png: packed.toString('base64'), inputHash }));
    await chmod(pending, 0o644);
    await rename(pending, OFFICE_SNAPSHOT);
    console.log(`Rendered the MCP office PNG (${office.width} × ${office.height}, ${packed.length} bytes)`);
  } finally {
    try {
      await browser?.close();
    } finally {
      await new Promise((resolve, reject) => httpServer.close(error => error ? reject(error) : resolve()));
    }
  }
});
