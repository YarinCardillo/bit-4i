import { test, expect } from '@playwright/test';
import { routeOffice } from '../support/office.js';

// Longer than any startup step; only reached when the models wait for the map.
const GIVE_UP_MS = 5000;

test('the map and the models load together: the models are asked for while the map is still on its way', async ({ page }) => {
  let modelsAsked = false;
  let seen;
  const modelSeen = new Promise(resolve => { seen = resolve; });
  await page.route('**/models/organico/*.glb*', route => { modelsAsked = true; seen(); return route.continue(); });
  let askedBeforeMap;
  await routeOffice(page);
  await page.route('**/api/map', async route => {
    await Promise.race([modelSeen, new Promise(resolve => setTimeout(resolve, GIVE_UP_MS))]);
    askedBeforeMap = modelsAsked;
    await route.fulfill({ status: 404 });
  });
  await page.goto('/?debug');
  await page.waitForFunction(() => window.__dbg?.viewer, null, { timeout: 4 * GIVE_UP_MS });
  expect(askedBeforeMap).toBe(true);
});
