// The office screen signs in with a short code: one field, focused on open, Enter sends it, no scrolling on a TV.
import { test, expect } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startGameServer } from '../support/game-server.js';

const SHOTS = process.env.BIT4I_TVCODE_SHOTS ?? join(tmpdir(), 'tv-code-shots');
const SCREENS = { '720p': { width: 1280, height: 720 }, '1080p': { width: 1920, height: 1080 } };

test.use({ locale: 'en-US', extraHTTPHeaders: { authorization: '' } });

let server;
test.beforeAll(async () => { server = await startGameServer(); mkdirSync(SHOTS, { recursive: true }); });
test.afterAll(async () => { await server.stop(); });

async function newCode() {
  const res = await fetch(server.admin + '/admin/invites', { method: 'POST', redirect: 'manual', headers: { origin: server.admin, cookie: await server.adminSession() }, body: new URLSearchParams({ tv: '1' }) });
  return (await res.json()).code;
}

for (const [name, size] of Object.entries(SCREENS)) {
  test(`TvCodePage_${name}_ShowsOneFocusedFieldWithoutScrolling`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.goto(server.base + '/tv');
    const field = page.getByLabel('TV code');
    await expect(field).toBeFocused();
    await expect(page.locator('input:not([type="hidden"])')).toHaveCount(1);
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
    await page.screenshot({ path: join(SHOTS, `tv-signed-out-${name}.png`) });
  });
}

test('TvCodePage_WrongThenGoodCodeTypedInLowerCase_ShowsOneErrorThenSignsIn', async ({ page }) => {
  await page.goto(server.base + '/tv');
  await page.keyboard.type('zzzzzzzz');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('alert')).toHaveCount(1);
  await expect(page.getByRole('alert')).not.toBeEmpty();
  await expect(page.getByLabel('TV code')).toBeFocused();
  await page.keyboard.type((await newCode()).replace('-', '').toLowerCase());
  await page.keyboard.press('Enter');
  await page.waitForURL(url => url.pathname === '/' && url.search.includes('tv=1'));
});
