import { test, expect } from '@playwright/test';
import { installFakeFrames } from '../support/page-hooks.js';
import { aim, pixelsOf, readFrame } from '../support/art-frame.js';
import { office, routeOffice } from '../support/office.js';

// Night lights: how a lamp pool falls off, that its ordered dither sits on the world's art pixels, the pergola's lights.
// Window rays: they exist at the right hours and their dither stays on the world when the camera pans.
const LAMP_AT = [5, 2];
const LAMP_MAP = { ground: [{ name: 'Path', color: '#334155', size: [40, 0.2, 40], at: [5, -0.22, 2] }], indoorLights: [],
  zones: [{ name: 'Lamp', blocks: [{ id: 'lamp', kind: 'custom', pos: [LAMP_AT[0], 0, LAMP_AT[1]], parts: [{ mat: 'lampWarm', size: [0.2, 0.2, 0.2], at: [0, 3, 0] }] }] }] };
const GROUND_Y = -0.12;
const LAMP_DENSITY = 12;
const RAY_DENSITY = 24;
const WHOLE_PAN = 8; // art pixels: one full period of the 8x8 dither
const ODD_PAN = 3;
const SAME = 2; // luma levels under which two pixels count as equal

test.use({ viewport: { width: 940, height: 600 }, timezoneId: 'Europe/Paris', reducedMotion: 'reduce' });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(installFakeFrames);
});

const clockUrl = (time, weather = 'clear') => `/?debug&screen=on&clock=2026-12-14T${time}&weather=${weather}`;

async function open(page, url, map) {
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill(map ? { json: { map, office, canEdit: false } } : { status: 404 }));
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });
}

const mean = values => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Mean luma of the 3x3 art pixels round (col, row). */
function window3(frame, [col, row]) {
  const values = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) values.push(frame.luma[(row + dy) * frame.width + col + dx]);
  return mean(values);
}

/** Share of the pixels of `mask` (indices into home) that show the same luma in `moved`, a frame panned `pan` art pixels to the right. */
function sameAfterPan(home, moved, pan, mask) {
  let same = 0, total = 0;
  for (const i of mask) {
    if (i % home.width < pan) continue;
    total++;
    if (Math.abs(home.luma[i] - moved.luma[i - pan]) <= SAME) same++;
  }
  return { share: same / total, total };
}

async function lampFrames(page, pans) {
  await open(page, clockUrl('21:00'), LAMP_MAP);
  const frames = [];
  for (const panArt of pans) {
    await page.evaluate(aim, { x: LAMP_AT[0], y: GROUND_Y, z: LAMP_AT[1], density: LAMP_DENSITY, panArt });
    frames.push(await page.evaluate(readFrame));
  }
  return frames;
}

test('a street lamp pool at 21:00 fades out over metres: no step between neighbours is a hard edge', async ({ page }) => {
  const [frame] = await lampFrames(page, [0]);
  const distances = Array.from({ length: 56 }, (_, i) => i * 0.25);
  const points = await page.evaluate(pixelsOf, distances.map(d => [LAMP_AT[0] + d, GROUND_Y, LAMP_AT[1]]));
  const profile = points.map(point => window3(frame, point));
  const centre = mean(profile.slice(0, 4)), far = mean(profile.slice(-6));
  const range = centre - far;
  const steps = profile.slice(1).map((value, i) => Math.abs(value - profile[i]));
  const tail = profile.filter(value => value > far + 0.2 * range && value < far + 0.8 * range).length * 0.25;
  const info = { centre, far, range, maxStep: Math.max(...steps), tailMetres: tail, profile: profile.map(v => Math.round(v)) };
  console.log('LAMP ' + JSON.stringify(info));
  await test.info().attach('lamp profile', { body: JSON.stringify(info), contentType: 'application/json' });
  expect(range, JSON.stringify(info)).toBeGreaterThan(20);
  expect(Math.max(...steps) / range, JSON.stringify(info)).toBeLessThan(0.2);
  expect(tail, JSON.stringify(info)).toBeGreaterThan(3);
});

test('the lamp pool dither stays on the world when the camera pans by whole art pixels', async ({ page }) => {
  const [home, whole, odd] = await lampFrames(page, [0, WHOLE_PAN, ODD_PAN]);
  // The pool: pixels clearly above the far floor, away from the frame edge.
  const far = mean(home.luma.slice(0, home.width));
  const mask = [];
  home.luma.forEach((value, i) => { if (value > far + 6 && i % home.width >= WHOLE_PAN) mask.push(i); });
  const anchored = { whole: sameAfterPan(home, whole, WHOLE_PAN, mask), odd: sameAfterPan(home, odd, ODD_PAN, mask) };
  const unshifted = sameAfterPan(home, odd, 0, mask);
  const info = { far, anchored, unshifted };
  console.log('DITHER ' + JSON.stringify(info));
  expect(mask.length, JSON.stringify(info)).toBeGreaterThan(2000);
  expect(anchored.whole.share, JSON.stringify(info)).toBeGreaterThan(0.97);
  expect(anchored.odd.share, JSON.stringify(info)).toBeGreaterThan(0.97);
  // The pattern is really there: without the pan compensation the frames differ.
  expect(unshifted.share, JSON.stringify(info)).toBeLessThan(0.9);
});

/** World positions of the pergola's bulbs and their material colour, in the page. */
function pergolaBulbs() {
  const bulbs = window.__dbg.scene.getObjectByName('pergola-bulbs');
  const m = new bulbs.matrix.constructor(), at = new bulbs.position.constructor();
  const world = [];
  for (let i = 0; i < bulbs.count; i++) { bulbs.getMatrixAt(i, m); at.setFromMatrixPosition(m).applyMatrix4(bulbs.matrixWorld); world.push(at.toArray()); }
  return { hex: bulbs.material.color.getHex(), world };
}

test('the pergola bulbs are lit at 21:00 and dull at noon', async ({ page }) => {
  const read = async time => {
    await open(page, clockUrl(time));
    await page.waitForFunction(() => window.__dbg.scene.getObjectByName('pergola-bulbs'));
    const { world } = await page.evaluate(pergolaBulbs);
    const centre = [0, 1, 2].map(k => mean(world.map(p => p[k])));
    await page.evaluate(aim, { x: centre[0], y: centre[1], z: centre[2], density: RAY_DENSITY });
    const { hex } = await page.evaluate(pergolaBulbs);
    const frame = await page.evaluate(readFrame);
    const points = await page.evaluate(pixelsOf, world);
    const near = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]];
    const lumas = points.filter(([c, r]) => c > 1 && r > 1 && c < frame.width - 2 && r < frame.height - 2)
      .map(([c, r]) => Math.max(...near.map(([dx, dy]) => frame.luma[(r + dy) * frame.width + c + dx])));
    return { hex, count: world.length, seen: lumas.length, peak: Math.max(...lumas) };
  };
  const night = await read('21:00');
  const noon = await read('12:00');
  const info = JSON.stringify({ night, noon });
  console.log('PERGOLA ' + info);
  expect(night.count).toBeGreaterThan(0);
  expect(night.seen, info).toBeGreaterThan(0);
  expect(night.hex).toBe(0xffffff);
  expect(noon.hex).not.toBe(0xffffff);
  expect(night.peak, info).toBeGreaterThan(noon.peak + 20);
});

const beamState = () => {
  const mesh = window.__dbg.scene.getObjectByName('sunbeams');
  return { visible: mesh.visible, quads: mesh.geometry.instanceCount };
};

async function beamsAt(page, time, weather) {
  await open(page, clockUrl(time, weather));
  await page.evaluate(() => { for (let i = 0; i < 15; i++) window.__step(1, 100); });
  return page.evaluate(beamState);
}

for (const time of ['10:00', '12:00', '15:00']) {
  test(`window shafts shine at ${time} on a clear day`, async ({ page }) => {
    const state = await beamsAt(page, time, 'clear');
    expect(state.visible).toBe(true);
    expect(state.quads).toBeGreaterThan(0);
  });
}

for (const [time, weather] of [['12:00', 'rain'], ['12:00', 'cloudy'], ['17:25', 'clear']]) {
  test(`no window shafts at ${time} with ${weather} weather`, async ({ page }) => {
    const state = await beamsAt(page, time, weather);
    expect(state).toEqual({ visible: false, quads: 0 });
  });
}

/** The centre of the first full floor patch of the shafts, in the page. */
function firstFloorPatch() {
  const { geometry } = window.__dbg.scene.getObjectByName('sunbeams');
  const read = (name, i, n) => Array.from({ length: n }, (_, k) => geometry.getAttribute(name).array[i * n + k]);
  for (let i = 0; i < geometry.instanceCount; i++) {
    if (read('aFloor', i, 1)[0] !== 1 || read('aTint', i, 1)[0] !== 0) continue;
    const [o, u, v] = [read('aOrigin', i, 3), read('aU', i, 3), read('aV', i, 3)];
    return o.map((value, k) => value + 0.5 * u[k] + 0.5 * v[k]);
  }
  return null;
}

test('the window shaft dither stays on the world when the camera pans by whole art pixels', async ({ page }) => {
  await open(page, clockUrl('12:00'));
  await page.evaluate(() => { for (let i = 0; i < 15; i++) window.__step(1, 100); });
  const patch = await page.evaluate(firstFloorPatch);
  expect(patch).not.toBeNull();
  // The rays alone: the frame with the shafts minus the frame without them.
  const rays = async panArt => {
    const aimAt = { x: patch[0], y: patch[1], z: patch[2], density: RAY_DENSITY, panArt };
    await page.evaluate(aim, aimAt);
    const lit = await page.evaluate(readFrame);
    await page.evaluate(() => { window.__dbg.scene.getObjectByName('sunbeams').material.visible = false; });
    await page.evaluate(aim, aimAt);
    const bare = await page.evaluate(readFrame);
    await page.evaluate(() => { window.__dbg.scene.getObjectByName('sunbeams').material.visible = true; });
    return { ...lit, luma: lit.luma.map((value, i) => value - bare.luma[i]) };
  };
  const home = await rays(0), whole = await rays(WHOLE_PAN), odd = await rays(ODD_PAN);
  const mask = [];
  home.luma.forEach((value, i) => { if (value > 3 && i % home.width >= WHOLE_PAN) mask.push(i); });
  const anchored = { whole: sameAfterPan(home, whole, WHOLE_PAN, mask), odd: sameAfterPan(home, odd, ODD_PAN, mask) };
  const unshifted = sameAfterPan(home, odd, 0, mask);
  const info = JSON.stringify({ anchored, unshifted });
  console.log('RAYS ' + info);
  expect(mask.length, info).toBeGreaterThan(500);
  expect(anchored.whole.share, info).toBeGreaterThan(0.97);
  expect(anchored.odd.share, info).toBeGreaterThan(0.97);
  expect(unshifted.share, info).toBeLessThan(0.9);
});
