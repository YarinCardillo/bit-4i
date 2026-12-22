// The new mark where the old letters were: the TV's still screen (large, a canvas).
import { test, expect } from '@playwright/test';

const OLD_MARK = 'path[fill="currentColor"][d^="M0 0h2v2"]';

test('TvStillScreen_ShowsTheMovingDotMark', async ({ page }) => {
  await page.goto('/?tv=1&debug&tvquiet=1&tvstill=2&hour=11:00');
  await expect(page.locator('.tv-still.is-on')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.tv-still-mark canvas')).toBeVisible();
  await expect(page.locator(OLD_MARK)).toHaveCount(0);
});
