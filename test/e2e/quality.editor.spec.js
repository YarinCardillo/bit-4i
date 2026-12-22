import { test, expect } from '@playwright/test';

test.use({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 });

test('an old graphics link leaves the default rendering and View panel in place', async ({ page }) => {
  await page.goto('/?debug&draw=off&quality=light');
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 90_000 });
  const graphics = await page.evaluate(() => {
    const { renderer } = window.__dbg;
    return { pixelRatio: renderer.getPixelRatio(), shadows: renderer.shadowMap.enabled };
  });
  expect(graphics).toEqual({ pixelRatio: 2, shadows: true });

  await page.getByRole('button', { name: 'Vista', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Vista' });
  await expect(panel.getByRole('radiogroup', { name: 'Luce' })).toBeVisible();
  await expect(panel.getByRole('radiogroup', { name: 'Grafica' })).toHaveCount(0);
});
