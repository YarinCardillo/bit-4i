// A touch swipe must scroll an invite page and the admin page on a phone when their content is taller
// than the screen. The wheel does not scroll a touch-emulated page, so the swipe goes through CDP.
import { test, expect } from '@playwright/test';
import { startGameServer } from '../support/game-server.js';

const PHONE_WIDTH = 390;
// Short on purpose: every one of these pages is taller than this.
const PHONE_HEIGHT = 160;
const SWIPE_FROM_Y = 140;
const SWIPE_TO_Y = 30;
const SWIPE_STEPS = 10;

test.use({ locale: 'en-US', extraHTTPHeaders: { authorization: '' }, viewport: { width: PHONE_WIDTH, height: PHONE_HEIGHT },
  isMobile: true, hasTouch: true, deviceScaleFactor: 3 });

let server;
test.beforeAll(async () => { server = await startGameServer(); });
test.afterAll(async () => { await server.stop(); });

async function swipeUp(page) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: PHONE_WIDTH / 2, y }] });
  await touch('touchStart', SWIPE_FROM_Y);
  for (let step = 1; step <= SWIPE_STEPS; step++) {
    await touch('touchMove', SWIPE_FROM_Y - ((SWIPE_FROM_Y - SWIPE_TO_Y) * step) / SWIPE_STEPS);
    await page.waitForTimeout(16);
  }
  await touch('touchEnd');
}

async function expectSwipeScrolls(page) {
  expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight), 'the content is taller than the screen').toBe(true);
  await swipeUp(page);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
}

test('InvitePage_TouchSwipeOnAPhone_ScrollsThePage', async ({ page }) => {
  await page.goto(await server.createInviteLink());
  await expectSwipeScrolls(page);
});

test('AdminPage_TouchSwipeOnAPhone_ScrollsThePage', async ({ page }) => {
  await page.goto(server.admin + '/admin');
  await page.getByLabel('Administration token').fill(server.adminToken);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Administration' })).toBeVisible();
  await expectSwipeScrolls(page);
});
