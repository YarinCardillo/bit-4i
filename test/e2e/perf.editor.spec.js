import { test, expect } from '@playwright/test';
import { installFakeFrames } from '../support/page-hooks.js';

test('the performance counter accepts perf=1 and the legacy debug and fps flags', async ({ page }) => {
  await page.addInitScript(installFakeFrames);
  for (const query of ['', 'fps', 'debug', 'perf=0', 'perf=1', 'debug&fps']) {
    await page.goto('/?' + query);
    await page.locator('.top-bar').waitFor();
    const panel = page.getByRole('region', { name: 'Prestazioni' });
    if (query !== 'perf=1' && query !== 'debug&fps') {
      await expect(panel).toHaveCount(0);
      continue;
    }
    await page.evaluate(() => window.__step(7, 500));
    await expect(panel).toBeVisible();
    if (query === 'perf=1') {
      await expect(panel.getByText('Picco 2 s (ms)')).toBeVisible();
      expect(await page.evaluate(() => window.__dbg)).toBeUndefined();
      continue;
    }
    const metrics = await page.evaluate(() => window.__dbg.perf);
    for (const key of ['fps', 'avgFps', 'lowFps', 'minFps']) expect(metrics[key]).toBe(2);
    expect(metrics.frameMs).toBe(500);
    expect(metrics.drawCalls).toBeGreaterThan(1);
    expect(await panel.textContent()).toContain(metrics.drawCalls.toLocaleString('it'));
  }
});

test('webdriver sends no performance request after ten sampled seconds', async ({ page }) => {
  const requests = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname === '/api/perf') requests.push(request.method());
  });
  await page.addInitScript(installFakeFrames);
  await page.goto('/?debug&fps');
  await page.locator('.top-bar').waitFor();
  expect(await page.evaluate(() => {
    window.__step(12, 1000);
    return { automated: navigator.webdriver, seconds: window.__dbg.perf.seconds };
  })).toEqual({ automated: true, seconds: 10 });
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true });
    document.dispatchEvent(new Event('visibilitychange'));
    window.dispatchEvent(new Event('pagehide'));
  });
  await page.reload();
  await page.locator('.top-bar').waitFor();
  expect(requests).toEqual([]);
});
