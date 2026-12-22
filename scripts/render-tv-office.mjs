// Build time, after `vite build`: renders the static office for TV mode (src/viewer/tv-office.js) into dist/tv-office/.
// Per lighting state (an office hour, open or closed) and zoom step: the scene without what moves, through the
// viewer's own pixel-art pipeline, as colour (every room lit, and every room dark with the room of each texel in its alpha),
// normals and two depths at the art-pixel grid, tile by tile. A tile whose two colours are the same stores one.
//   node scripts/render-tv-office.mjs [--out=dist/tv-office] [--steps=16,20,24,32] [--hours=9,10,...]
// BIT4I_TV_MAP is the file of the map to draw, when the server's differs from the office folder's: the TV uses the pictures
// only for the very map they were made from. BIT4I_CHROMIUM selects a Chromium executable. The Mac's own GPU draws it, as the TV's does.
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { preview } from 'vite';
import png from 'upng-js';
import { nameModels } from '../server/map-models.js';
import { findChromium } from '../test/support/chromium.js';
import { office, routeOffice } from '../test/support/office.js';
import { installFakeFrames } from '../test/support/page-hooks.js';
import { clockPins, solarPosition } from '../src/viewer/map-clock.js';
import { OFFICE_LOCATION } from '../src/shared/office-location.js';
import { drawOptions } from './draws.mjs';
import { unlitTile } from './tv-tiles.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const args = Object.fromEntries(process.argv.slice(2).map(a => { const [k, v = 'true'] = a.replace(/^--/, '').split('='); return [k, v]; }));
const list = (value, fallback) => (value ?? fallback).split(',').filter(Boolean).map(Number);
const OUT = args.out ?? fileURLToPath(new URL('../dist/tv-office/', import.meta.url));
const STEPS = list(args.steps, '16,20,24,32,48');
const MAP = process.env.BIT4I_TV_MAP ? { json: { map: nameModels(JSON.parse(await readFile(process.env.BIT4I_TV_MAP, 'utf8'))), office } } : { status: 404 };
const TILE = 1024; // texels a side: the TV keeps only the tiles in view on its graphics card
// Every hour (the sun moves: an hour's difference is a visible jump of the shadows), and all the dark hours are one set.
// Who is in the office is not a state: the pictures hold every room lit and dark, the TV picks per room.
const HOURS = list(args.hours, '0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23');
const DARK_BELOW_DEGREES = -8; // the light no longer changes (daylight is zero below -6)
const VIEWPORT = { width: 1280, height: 720 }; // the TV's: art pixels depend on it (see tv-office.js)
const MARGIN_METRES = 4;
const LOAD_TIMEOUT = 120_000;
const DEPTH_MAX = 65_535; // 16 bits, 65535 is empty

const dayOf = (offset) => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10);
const weekday = (date) => { const d = new Date(date + 'T12:00Z'); while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
const BUILT_ON = dayOf(0);
const isDark = hour => solarPosition(clockPins(new URLSearchParams(`debug&clock=${weekday(BUILT_ON)}T${String(hour).padStart(2, '0')}:00`)).time, OFFICE_LOCATION).sunElevation < DARK_BELOW_DEGREES;

// Nearly all the time goes into encoding PNGs, one core each: a full run is shared among a few processes of this script.
const PROCESSES = 4;
if (!args.hours) {
  await renderInParts();
  process.exit();
}

async function renderInParts() {
  const parts = Array.from({ length: PROCESSES }, () => []);
  const darkPart = parts[0]; // the dark hours are one set of pictures
  let next = 1;
  for (const hour of HOURS) (isDark(hour) ? darkPart : parts[next++ % PROCESSES]).push(hour);
  await rm(OUT, { recursive: true, force: true });
  const folders = parts.map((_, i) => `${OUT}/part-${i}`);
  await Promise.all(parts.map((hours, i) => new Promise((resolve, reject) => {
    const own = [`--out=${folders[i]}`, `--steps=${STEPS}`, `--hours=${hours.length ? hours : ','}`];
    spawn(process.execPath, [fileURLToPath(import.meta.url), ...own], { stdio: ['ignore', 'inherit', 'inherit'] })
      .on('error', reject).on('exit', code => code ? reject(new Error(`Part ${i} failed with ${code}`)) : resolve());
  })));
  const manifests = await Promise.all(folders.map(async folder => JSON.parse(await readFile(`${folder}/manifest.json`, 'utf8'))));
  const [first] = manifests, common = m => JSON.stringify([m.builtOn, m.mapKey, m.steps, m.quaternion, m.fine, m.parity]);
  if (manifests.some(m => common(m) !== common(first))) throw new Error('The parts do not match');
  for (const folder of folders) {
    for (const entry of await readdir(folder, { withFileTypes: true })) if (entry.isDirectory()) await rename(`${folder}/${entry.name}`, `${OUT}/${entry.name}`);
    await rm(folder, { recursive: true });
  }
  await writeFile(`${OUT}/manifest.json`, JSON.stringify({ ...first, states: manifests.flatMap(m => m.states), aliases: Object.assign({}, ...manifests.map(m => m.aliases)), plain: Object.assign({}, ...manifests.map(m => m.plain)) }));
}

const { launch } = drawOptions(process.env);
const { httpServer, resolvedUrls } = await preview({ root: ROOT, configFile: false, logLevel: 'error', preview: { host: '127.0.0.1', port: 0 } });
const browser = await chromium.launch({ ...launch, executablePath: launch.executablePath ?? findChromium() });
const origin = new URL(resolvedUrls.local[0]).origin;
// plain: per stored state, the tiles ("step-column-row") that have no unlit picture of their own. Its presence tells the TV the pictures have an unlit version.
const manifest = { id: Date.now().toString(36), builtOn: BUILT_ON, states: [], aliases: {}, steps: {}, plain: {} };
const seen = new Map(); // fingerprint of a state's pictures -> the state that has them

async function openState(hour) {
  const date = weekday(BUILT_ON);
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce', serviceWorkers: 'block' });
  const failures = [];
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/api/map') return route.fulfill(MAP);
    return route.continue();
  });
  await routeOffice(page);
  page.on('pageerror', error => failures.push(error.message));
  page.on('console', message => { if (/models not loaded|THREE.WebGLProgram|Render warm-up unavailable/.test(message.text())) failures.push(message.text()); });
  await page.addInitScript(installFakeFrames);
  await page.goto(`${resolvedUrls.local[0]}?debug&warmup=${LOAD_TIMEOUT}&clock=${date}T${String(hour).padStart(2, '0')}:00&weather=clear&rooms=lit`, { timeout: LOAD_TIMEOUT });
  await page.locator('.loading-screen').waitFor({ state: 'hidden', timeout: LOAD_TIMEOUT });
  if (failures.length) throw new Error(failures.join('\n'));
  return page;
}

/** Everything the page knows that the pictures depend on, with what moves hidden. */
function prepare(page) {
  return page.evaluate(() => {
    const { viewer, scene, tvOffice } = globalThis.__dbg;
    const px = viewer.rig.pixelArt, cam = viewer.rig.camera;
    if (!px || viewer.isLight) throw new Error('Expected the full pixel-art game');
    viewer.setTrailVisible(false);
    globalThis.__step(3);
    tvOffice.hideLive(scene);
    return { quaternion: cam.quaternion.toArray(), fine: px.fine, width: px.target.width, height: px.target.height, mapKey: tvOffice.mapKey,
      bounds: tvOffice.projectedBounds(scene, cam.quaternion) };
  });
}

/** One tile: the camera at (xr, yr) art pixels along its right and up axes, on the ground plane. */
function captureTile(page, { xr, yr, step, look }) {
  return page.evaluate(({ xr, yr, step, look }) => {
    const { viewer, renderer, scene, tvOffice } = globalThis.__dbg;
    const { rig, lighting, registry, localLights } = viewer, px = rig.pixelArt, cam = rig.camera, Vector = cam.position.constructor;
    if (px.pixelsPerMetre !== step) px.setDensity(step, false);
    // Every room lit with the monitors on, or every indoor room dark with them off (room 0 is outdoors: always 1).
    const isDark = look === 'unlit';
    localLights.roomLevel.fill(isDark ? 0 : 1);
    localLights.roomLevel[0] = 1;
    registry.setScreensOn(!isDark, isDark ? new Set() : undefined);
    const q = cam.quaternion;
    const right = new Vector(1, 0, 0).applyQuaternion(q), up = new Vector(0, 1, 0).applyQuaternion(q), forward = new Vector(0, 0, -1).applyQuaternion(q);
    const base = globalThis.__base ??= { target: rig.controls.target.clone(), offset: cam.position.clone().sub(rig.controls.target) };
    const a = xr / step - right.dot(base.offset) - right.y * base.target.y, b = yr / step - up.dot(base.offset) - up.y * base.target.y;
    const det = right.x * up.z - right.z * up.x;
    rig.controls.target.set((a * up.z - right.z * b) / det, base.target.y, (right.x * b - up.x * a) / det);
    cam.position.copy(rig.controls.target).add(base.offset);
    // The viewer's frame without its camera constraint (a tile may need the camera past the TV's own limits).
    cam.updateMatrixWorld();
    rig.updateDepth();
    registry.batches.flush();
    lighting.fitShadow(cam, rig.controls.target, px.artPerMetre);
    px.outlineUniforms.lightDirView.value.copy(lighting.sunAxis).transformDirection(cam.matrixWorldInverse);
    px.outlineUniforms.lightColor.value.copy(lighting.sun.color);
    px.render(scene);
    const view = px.snapView();
    const x = right.dot(view.position) * px.displayedArtPerMetre, y = up.dot(view.position) * px.displayedArtPerMetre;
    if (Math.abs(x - xr) > 0.01 || Math.abs(y - yr) > 0.01) throw new Error(`Camera off its cell: ${x} ${y} for ${xr} ${yr}`);
    globalThis.__reader ??= tvOffice.createTileReader(renderer, px, localLights.roomUniforms);
    if (!globalThis.__reader.warm) { globalThis.__reader.warm = true; px.render(scene); }
    const data = globalThis.__reader.read(isDark ? view : null);
    const b64 = typed => { const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength); let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
    return { colour: b64(data.colour), rooms: data.rooms && b64(data.rooms), normals: b64(data.normals), depth: b64(data.depth), normalsDepth: b64(data.normalsDepth),
      near: view.near, far: view.far, forwardAt: forward.dot(view.position) };
  }, { xr, yr, step, look });
}

const bytesOf = (b64, Type) => { const buf = Buffer.from(b64, 'base64'); return new Type(buf.buffer, buf.byteOffset, buf.byteLength / Type.BYTES_PER_ELEMENT); };

async function renderStep(page, info, step, dir) {
  const { width: W, height: H } = info;
  const [[r0, r1], [u0, u1], [f0, f1]] = info.bounds;
  const x0 = Math.floor((r0 - MARGIN_METRES) * step), x1 = Math.ceil((r1 + MARGIN_METRES) * step);
  const y0 = Math.floor((u0 - MARGIN_METRES) * step), y1 = Math.ceil((u1 + MARGIN_METRES) * step);
  const imgW = x1 - x0, imgH = y1 - y0;
  const depthFrom = f0 - MARGIN_METRES - 10, depthRange = f1 - f0 + 2 * MARGIN_METRES + 20;
  const colour = new Uint8Array(imgW * imgH * 4), normals = new Uint8Array(imgW * imgH * 4), unlit = new Uint8Array(imgW * imgH * 4);
  const rooms = new Uint8Array(imgW * imgH);
  const depth = new Uint8Array(imgW * imgH * 4); // the colour pass's depth in red and green, the normals pass's in blue and alpha
  const halfW = Math.floor(W / 2), halfH = Math.floor(H / 2);
  // Rounded up: what the pictures hold is never nearer than it is, so what moves on it wins a tie.
  const packed = (d, tile) => d >= 1 ? DEPTH_MAX
    : Math.min(DEPTH_MAX - 1, Math.max(0, Math.ceil((tile.forwardAt + tile.near + d * (tile.far - tile.near) - depthFrom) / depthRange * (DEPTH_MAX - 1))));
  // All the tiles of one look before the other: a look changes every monitor, which rebuilds the batches.
  for (const look of ['lit', 'unlit']) {
    for (let ty = y0; ty < y1; ty += H) {
      for (let tx = x0; tx < x1; tx += W) {
        const tile = await captureTile(page, { xr: tx + halfW, yr: ty + halfH, step, look });
        const c = bytesOf(tile.colour, Uint8Array), n = bytesOf(tile.normals, Uint8Array), d = bytesOf(tile.depth, Float32Array), nd = bytesOf(tile.normalsDepth, Float32Array);
        const r = tile.rooms && bytesOf(tile.rooms, Uint8Array);
        for (let j = 0; j < H; j++) {
          const gy = ty + j - y0;
          if (gy < 0 || gy >= imgH) continue;
          for (let i = 0; i < W; i++) {
            const gx = tx + i - x0;
            if (gx < 0 || gx >= imgW) continue;
            const at = (imgH - 1 - gy) * imgW + gx, to = at * 4, from = (j * W + i) * 4;
            if (look === 'unlit') {
              for (let k = 0; k < 4; k++) unlit[to + k] = c[from + k];
              rooms[at] = r[j * W + i];
              continue;
            }
            for (let k = 0; k < 4; k++) { colour[to + k] = c[from + k]; normals[to + k] = n[from + k]; }
            const colourDepth = packed(d[j * W + i], tile), normalsDepth = packed(nd[j * W + i], tile);
            depth[to] = colourDepth >> 8; depth[to + 1] = colourDepth & 255; depth[to + 2] = normalsDepth >> 8; depth[to + 3] = normalsDepth & 255;
          }
        }
      }
    }
  }
  // The picture goes out in tiles, counted from its top left like the file's rows.
  const cut = (pixels, tx, ty, per) => {
    const w = Math.min(TILE, imgW - tx * TILE), h = Math.min(TILE, imgH - ty * TILE), tile = new Uint8Array(w * h * per);
    for (let row = 0; row < h; row++) tile.set(pixels.subarray(((ty * TILE + row) * imgW + tx * TILE) * per, ((ty * TILE + row) * imgW + tx * TILE + w) * per), row * w * per);
    return { tile, w, h };
  };
  const jobs = [], plain = [];
  const save = (name, tx, ty, { tile, w, h }) => jobs.push(writeFile(`${dir}/${step}-${tx}-${ty}-${name}.png`, Buffer.from(png.encode([tile.buffer], w, h, 0))));
  for (let ty = 0; ty * TILE < imgH; ty++) {
    for (let tx = 0; tx * TILE < imgW; tx++) {
      const lit = cut(colour, tx, ty, 4), stored = unlitTile(lit.tile, cut(unlit, tx, ty, 4).tile, cut(rooms, tx, ty, 1).tile);
      save('colour', tx, ty, lit);
      save('normals', tx, ty, cut(normals, tx, ty, 4));
      save('depth', tx, ty, cut(depth, tx, ty, 4));
      if (stored) save('unlit', tx, ty, { ...lit, tile: stored });
      else plain.push(`${step}-${tx}-${ty}`);
    }
  }
  await Promise.all(jobs);
  return { spec: { size: [imgW, imgH], origin: [x0, y0], tile: TILE, depthFrom, depthRange }, plain };
}

try {
  await rm(OUT, { recursive: true, force: true });
  let dark = null;
  for (const hour of HOURS) {
    const id = String(hour), dir = `${OUT}/${id}`;
    if (isDark(hour)) {
      if (dark) { manifest.states.push(id); manifest.aliases[id] = dark; console.log(`${id} is dark: the same as ${dark}`); continue; }
      dark = id;
    }
    await mkdir(dir, { recursive: true });
    const page = await openState(hour);
    const info = await prepare(page);
    Object.assign(manifest, { mapKey: info.mapKey, quaternion: info.quaternion, fine: info.fine, parity: [info.width % 2, info.height % 2] });
    for (const step of STEPS) {
      const started = Date.now();
      const { spec, plain } = await renderStep(page, info, step, dir);
      (manifest.plain[id] ??= []).push(...plain);
      if (manifest.steps[step] && JSON.stringify(manifest.steps[step]) !== JSON.stringify(spec)) throw new Error(`Step ${step} changed between states`);
      manifest.steps[step] = spec;
      console.log(`${id} step ${step}: ${spec.size.join('x')} in ${Math.round((Date.now() - started) / 1000)} s`);
    }
    manifest.states.push(id);
    await page.close();
    // The night looks the same for hours: a state whose pictures equal an earlier one's is that one.
    const hash = createHash('sha256');
    for (const file of (await readdir(dir)).sort()) hash.update(await readFile(`${dir}/${file}`));
    const fingerprint = hash.digest('hex');
    if (seen.has(fingerprint)) {
      manifest.aliases[id] = seen.get(fingerprint);
      delete manifest.plain[id];
      await rm(dir, { recursive: true });
      console.log(`${id} is the same as ${seen.get(fingerprint)}`);
    } else seen.set(fingerprint, id);
  }
  await writeFile(`${OUT}/manifest.json`, JSON.stringify(manifest));
} finally {
  await browser.close();
  await new Promise(resolve => httpServer.close(resolve));
}
