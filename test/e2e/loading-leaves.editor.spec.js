// The loading screen must leave the map, in every view. It once stayed over it for good.
import { test, expect } from '@playwright/test';
import { joinWithInvite, startGameServer } from '../support/game-server.js';

// Headless drawing on the test server warms up its GPU path for about 50 s before the first map frame.
// 90 s covers that with a margin and still fails fast on a screen that never leaves.
const LEAVE_TIMEOUT_MS = 90_000;
const TEST_TIMEOUT_MS = 180_000;

const expectLoadingGone = page => expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: LEAVE_TIMEOUT_MS });

test('LoadingScreen_EditorView_LeavesTheMap', async ({ page }) => {
  test.setTimeout(TEST_TIMEOUT_MS);
  await page.goto('/');
  await expectLoadingGone(page);
  await expect(page.getByRole('button', { name: 'Modifica', exact: true })).toBeVisible();
});

test.describe('without the administrator token', () => {
  test.use({ extraHTTPHeaders: { authorization: '' } });

  test('LoadingScreen_ViewerWithoutAGame_LeavesTheMap', async ({ page }) => {
    test.setTimeout(TEST_TIMEOUT_MS);
    await page.goto('/');
    await expectLoadingGone(page);
    await expect(page.getByRole('button', { name: 'Modifica', exact: true })).toHaveCount(0);
  });

  test.describe('joined in English', () => {
    test.use({ locale: 'en-US' });

    test('LoadingScreen_GameView_LeavesTheMap', async ({ page }) => {
      test.setTimeout(TEST_TIMEOUT_MS);
      const server = await startGameServer();
      try {
        await joinWithInvite(page, await server.createInviteLink(), 'Mara Rossi', 'mara@firm.test');
        await page.goto(server.base + '/');
        await expectLoadingGone(page);
        await expect(page.getByRole('button', { name: 'Feed', exact: true })).toBeVisible();
      } finally {
        await server.stop();
      }
    });
  });
});
