// A short client page starts on the line of the log in page and fits a phone screen; a long one starts at the top and scrolls.
import { test, expect } from '@playwright/test';
import { startGameServer } from '../support/game-server.js';

const PHONE_WIDTH = 390;
// Every sign-in page starts its text on the same line: 28% of the screen under the page's padding.
const PAGE_PADDING = 24;
const BLOCK_START = 0.28;
const TOLERANCE = 4;

test.use({ locale: 'en-US', extraHTTPHeaders: { authorization: '' } });

let server;
test.beforeAll(async () => { server = await startGameServer(); });
test.afterAll(async () => { await server.stop(); });

test('MessagePage_ShorterThanAPhoneScreen_StartsOnTheLogInLineAndFits', async ({ page }) => {
  await page.setViewportSize({ width: PHONE_WIDTH, height: 844 });
  await page.goto(server.base + '/nobody-serves-this');
  await expect(page.getByRole('link')).toBeVisible();
  const box = await page.locator('.login-block').boundingBox();
  expect(Math.abs(box.y - (PAGE_PADDING + BLOCK_START * 844))).toBeLessThanOrEqual(TOLERANCE);
  expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
});

test('JoinPage_TallerThanAPhoneScreen_StartsAtTheTopAndScrolls', async ({ page }) => {
  await page.setViewportSize({ width: PHONE_WIDTH, height: 400 });
  await page.goto(server.base + '/entra');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect((await page.locator('.login').boundingBox()).y).toBe(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight > innerHeight)).toBe(true);
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
});
