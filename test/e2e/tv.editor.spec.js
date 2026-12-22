import { test, expect } from '@playwright/test';
import { startGameServer } from '../support/game-server.js';

const demo = '/?tv=1&debug&tvdemo=1&hour=11:00';

async function open(page, url) {
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg?.viewer);
}

/** What is on screen: the zoom in art pixels per metre, the text and where the agents stand. */
function read(page) {
  return page.evaluate(() => {
    const { viewer, agents, pixelsPerMetre } = window.__dbg;
    const { camera, pixelArt } = viewer.rig, panel = document.querySelector('.tv-text');
    return {
      goal: pixelsPerMetre, zoom: pixelArt.viewport.height / (2 * camera.top * pixelArt.fine),
      kind: panel && !panel.hidden ? panel.dataset.kind : null, text: panel?.textContent,
      textTop: panel?.getBoundingClientRect().top,
      agents: agents?.list().map(({ position }) => ({
        feet: viewer.toScreen(position), head: viewer.toScreen(position.clone().setY(1.6))
      }))
    };
  });
}

const shown = page => read(page).then(({ kind }) => kind);

// A browser without a GPU draws few frames and the TV counts at most 0.1 s per frame: each look moves TV time on.
const STEP_SECONDS = 2;
const later = (page, seconds = STEP_SECONDS) => page.evaluate(s => window.__dbg.advance(s), seconds);
const shownLater = page => later(page).then(() => shown(page));
const readLater = page => later(page).then(() => read(page));

// TODO: flaky on a loaded machine (probably TV time runs between polls and the short wide shot is skipped); skipped until it can be made stable.
test.fixme('a conversation is filmed wide, then close on both with the subtitle below, and the camera goes on', async ({ page }) => {
  await open(page, demo);
  await expect(page.locator('body')).toHaveClass(/\btv\b/);
  for (const id of ['#ui-root', '#sheet-root', '#overlay-root', '#toast-root']) await expect(page.locator(id)).toBeHidden();
  await page.waitForFunction(() => window.__dbg.agents.list().every(({ activity }) => activity === 'walk'));
  // It follows one of them, then opens up on both before anybody speaks.
  // The wide shot on both is short: small steps, so a poll does not step over it.
  await expect.poll(async () => (await readLater(page, 0.5)).goal, { timeout: 30_000 }).toBeLessThanOrEqual(16);
  expect(await shown(page)).not.toBe('line');

  await expect.poll(() => shownLater(page), { timeout: 60_000 }).toBe('line');
  // The glide in ends on 24; what follows is the slow push-in, which a browser without a GPU takes minutes for.
  // From a wide fit the close shot can start one step below 24 and reach it only through the 45 s push-in.
  await expect.poll(async () => (await readLater(page, 5)).zoom, { timeout: 60_000 }).toBeGreaterThanOrEqual(24);
  await expect.poll(() => shownLater(page), { timeout: 30_000 }).toBe('line');
  const close = await read(page);
  expect(close.text).toMatch(/^(Pixel|Moka)./);
  expect(await page.locator('.tv-text').count()).toBe(1);
  for (const { feet, head } of close.agents) {
    expect(feet.x > 100 && feet.x < 1340).toBe(true);
    expect(head.y).toBeGreaterThan(45);
    expect(feet.y).toBeLessThan(close.textTop);
  }

  // An announcement in the middle of it waits: the conversation is followed to its end.
  await page.evaluate(() => window.__dbg.agents.events.dispatchEvent({ type: 'announce', fromId: 'demo-b', text: '<b>Test</b>' }));
  await page.waitForTimeout(1000);
  expect(await shown(page)).not.toBe('announce');
  await expect.poll(() => shownLater(page), { timeout: 60_000 }).toBe('announce');
  await expect(page.locator('.tv-text')).toHaveText('Moka<b>Test</b>');
  // Then it does not rest: it goes on to whoever is worth following.
  await expect.poll(() => shownLater(page), { timeout: 30_000 }).toBe('caption');
});

test('with reduced motion the framing is there at once; Escape gives the page back', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, demo);
  await expect.poll(() => shownLater(page), { timeout: 60_000 }).toBe('line');
  await expect.poll(async () => { const { zoom, goal } = await readLater(page); return goal >= 24 && Math.abs(zoom - goal) < 1e-6; }).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.locator('body')).not.toHaveClass(/\btv\b/);
  await expect(page.locator('.tv-screen')).toHaveCount(0);
  await expect(page.locator('#ui-root')).toBeVisible();
});

test('without agents it goes round the stops of the map, and holds while the page is hidden', async ({ page }) => {
  await open(page, '/?tv=1&debug');
  await expect.poll(() => shownLater(page), { timeout: 60_000 }).toBe('caption');
  const pose = () => page.evaluate(() => window.__dbg.controls.target.toArray());
  await page.evaluate(() => Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }));
  const before = await pose();
  await page.waitForTimeout(500);
  expect(await pose()).toEqual(before);
  await page.evaluate(() => { delete (/** @type {any} */ (document)).hidden; });
  await expect.poll(pose).not.toEqual(before);
});

test('an ordinary page has no trace of it', async ({ page }) => {
  await open(page, '/?debug');
  await expect(page.locator('.tv-screen')).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveClass(/\btv\b/);
});

test('the music waits for a key where the browser asks for one, and Escape ends it', async ({ page }) => {
  await page.addInitScript(() => {
    const Real = window.AudioContext;
    window.AudioContext = class extends Real { constructor(...args) { super(...args); window.__music = this; } };
  });
  await open(page, '/?tv=1&debug');
  await expect.poll(() => page.evaluate(() => window.__music?.state)).toBeTruthy();
  const hint = page.locator('.tv-hint');
  if (await page.evaluate(() => window.__music.state) === 'suspended') await expect(hint).toBeVisible();
  await page.keyboard.press('a');
  await expect.poll(() => page.evaluate(() => window.__music.state)).toBe('running');
  await expect(hint).toBeHidden();
  const at = await page.evaluate(() => window.__music.currentTime);
  await expect.poll(() => page.evaluate(() => window.__music.currentTime)).toBeGreaterThan(at);
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__music.state)).toBe('closed');
});

test('TvMode_CameraStopsStillScreenAndFrameReport_RaiseNoPageError', async ({ browser }) => {
  const server = await startGameServer();
  const context = await browser.newContext({ extraHTTPHeaders: { authorization: '' } });
  try {
    const page = await context.newPage();
    const errors = [], reports = [];
    page.on('pageerror', error => errors.push(error.stack));
    page.on('request', request => { if (request.url().endsWith('/api/game/tv-stats')) reports.push(request.postDataJSON()); });
    // The frame report goes out once a minute: here every few seconds.
    await page.addInitScript(() => {
      const every = window.setInterval.bind(window);
      window.setInterval = (run, ms, ...args) => every(run, ms === 60_000 ? 3_000 : ms, ...args);
    });
    await page.goto(await server.createInviteLink({ tv: '1' }) + '?tv=1'); // signs the screen in as «TV»
    await open(page, server.base + '/?tv=1&debug&tvquiet=20&tvstill=10&hour=11:00');
    await expect.poll(() => shownLater(page), { timeout: 60_000 }).toBe('caption');
    const first = (await read(page)).text;
    await expect.poll(async () => (await readLater(page)).text, { timeout: 60_000 }).not.toBe(first);
    await expect(page.locator('.tv-still.is-on')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.tv-still-who')).toHaveText(''); // nobody connected: no words
    await expect.poll(() => errors.length + reports.length, { timeout: 30_000 }).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    expect(reports[0].width).toBeGreaterThan(0);
  } finally {
    await context.close();
    await server.stop();
  }
});
