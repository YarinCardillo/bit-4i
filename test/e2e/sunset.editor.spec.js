import { test, expect } from '@playwright/test';
import { join } from 'node:path';
import { routeOffice } from '../support/office.js';

for (const [time, lower, upper] of [
  ['16:55', 0, 5], ['17:25', -3, 0], ['17:40', -6, -3], ['18:05', -12, -6], ['07:25', -6, -3]
]) {
  test(`clear December light at ${time}`, async ({ page }, testInfo) => {
    // Use the bundled map so edits made by other tests cannot affect the captures.
    await routeOffice(page);
    await page.route('**/api/map', (route) => route.fulfill({ status: 404 }));
    await page.goto(`/?debug&clock=2026-12-14T${time}&weather=clear`);
    await page.waitForFunction(() => window.__dbg?.viewer.clockState);
    const { elevation, warmth, sunWarmth, officeDarkMinutes } = await page.evaluate(() => {
      const { scene, viewer } = window.__dbg;
      const { color } = scene.getObjectByProperty('isHemisphereLight', true);
      const sun = scene.getObjectByProperty('isDirectionalLight', true).color;
      return { elevation: viewer.clockState.sunElevation, warmth: color.r - color.b, sunWarmth: sun.r - sun.b,
        officeDarkMinutes: viewer.clockState.officeDarkMinutes };
    });
    expect(elevation).toBeGreaterThan(lower);
    expect(elevation).toBeLessThan(upper);
    // Golden hour: an orange sun under a cool sky light (as in t3ssel8r's frames).
    if (lower === 0) { expect(sunWarmth).toBeGreaterThan(0); expect(warmth).toBeLessThan(0); }
    if (upper <= -3) expect(warmth).toBeLessThan(0);
    if (lower === 0) expect(officeDarkMinutes).toBe(0);
    if (upper <= 0) expect(officeDarkMinutes).toBeGreaterThan(0);
    await page.addStyleTag({ path: 'test/support/canvas-only.css' });
    const name = `sunset-${time.replace(':', '')}.png`;
    const path = join(testInfo.project.outputDir, 'warm-sunset', name);
    await page.locator('#canvas-container canvas').screenshot({ path });
    await testInfo.attach(name, { path, contentType: 'image/png' });
  });
}
