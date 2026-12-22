// The MCP card on its own page: the test posts the host's messages, as the card is its own parent there.
import { test, expect } from '@playwright/test';
import { widgetResource } from '../../server/mcp-widget.js';

const at = Date.parse('2026-12-13T17:00Z');
const view = {
  name: 'Pixel', status: 'work', isSeated: true, route: [{ x: -3, z: 0 }, { x: 2, z: 0 }], buzz: 120, figure: [],
  drop: { itemId: 'stripedBeanie', rarity: 'rare', round: 'rare', figure: [] },
  rows: [{ at, kind: 'title', title: 'seriesA' }, { at, kind: 'visit', name: 'Ada', minutes: 3 }, { at, kind: 'visited', name: 'Ada', minutes: 1 }]
};

const post = (page, method, params) => page.evaluate(message => window.postMessage(message, '*'), { jsonrpc: '2.0', method, params });
const show = (page, next) => post(page, 'ui/notifications/tool-result', { content: [], _meta: { 'bit4i/view': next } });
const opacity = locator => locator.evaluate(el => Number(getComputedStyle(el).opacity));

test.use({ locale: 'en-GB', viewport: { width: 390, height: 900 } });

test.beforeEach(async ({ page }) => {
  await page.setContent(widgetResource({ instance: { theme: {} } }).text);
  await show(page, view);
});

test('Card_WordsItsNewsLikeTheGame', async ({ page }) => {
  await expect(page.locator('#rows span')).toHaveText(['New title: Series A', 'You spent 3 minutes at Ada’s desk', 'Ada stopped by for 1 minute']);
});

test('Card_TappingTheSealedDrop_RevealsTheItemWithItsLore', async ({ page }) => {
  await expect.poll(() => opacity(page.locator('#prize'))).toBe(0);
  await page.locator('#drop').click();
  expect(await page.locator('#drop').evaluate(el => el.getAnimations({ subtree: true }).length)).toBeGreaterThan(2);
  await expect(page.locator('#drop-title')).toHaveText('Striped beanie');
  await expect(page.locator('#drop-lore')).toHaveText('Worn indoors, on principle.');
  await expect.poll(() => opacity(page.locator('#prize'))).toBe(1);
  await expect.poll(() => opacity(page.locator('#lid'))).toBe(0);
});

test('Card_ReducedMotion_ShowsTheItemWithoutMotion', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('#drop').click();
  expect(await page.locator('#drop').evaluate(el => el.getAnimations({ subtree: true }).filter(a => a.effect.target !== el).length)).toBe(0);
  expect(await opacity(page.locator('#prize'))).toBe(1);
  expect(await opacity(page.locator('#lid'))).toBe(0);
});

test('Card_HostContextChange_DoesNotReplayTheWalk', async ({ page }) => {
  await expect(page.locator('#thought')).toBeVisible();
  await post(page, 'ui/notifications/host-context-changed', { timeZone: 'Europe/Paris' });
  await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(await page.locator('#thought').isVisible()).toBe(true);
});

test('Card_ResultWithNoRoute_DropsTheOldThought', async ({ page }) => {
  await expect(page.locator('#thought')).toBeVisible();
  await show(page, { ...view, status: null, route: [], drop: undefined });
  await expect(page.locator('#thought')).toBeHidden();
});
