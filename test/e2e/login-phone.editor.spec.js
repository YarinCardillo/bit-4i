// The sign-in pages draw their first frame in Geist, also when the font arrives late.
import { test, expect } from '@playwright/test';
import { startGameServer } from '../support/game-server.js';

test.use({ locale: 'en-US', viewport: { width: 390, height: 844 }, extraHTTPHeaders: { authorization: '' } });

let server;
test.beforeAll(async () => { server = await startGameServer(); });
test.afterAll(async () => { await server.stop(); });

test('SignIn_SlowFont_FirstTextIsAlreadyInGeist', async ({ page }) => {
  // A slow network (a train) delivers the font late: the page must not show its text in the fallback and then swap.
  await page.route(/geist-latin-(400|500)-normal.*\.woff2/, async (route) => { await new Promise((r) => setTimeout(r, 800)); await route.continue(); });
  await page.addInitScript(() => {
    window.firstTextFont = undefined;
    new MutationObserver((_, observer) => {
      if (!document.querySelector('.login-label')) return;
      window.firstTextFont = document.fonts.check('500 14px Geist') && document.fonts.check('400 14px Geist');
      observer.disconnect();
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(server.base + '/');
  await expect(page.locator('.login-label').first()).toBeVisible();
  expect(await page.evaluate(() => window.firstTextFont)).toBe(true);
});
