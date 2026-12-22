import { test, expect } from '@playwright/test';
import { earn } from '../../server/buzz-ledger.js';

const day = '2026-12-15';
const at = Date.parse(day + 'T09:00Z');
const actor = { kind: 'checkIn', agentId: 'p' };
const ledger = { turns: [], ledger: [] };
const [{ delta }] = earn(ledger, day, at, actor);
const checkIn = { day, buzz: delta };
const nextDay = '2026-12-16';
const tomorrow = Date.parse(nextDay + 'T09:00Z');
const [nextCredit] = earn(ledger, nextDay, tomorrow, actor);

test.use({ extraHTTPHeaders: { authorization: '' }, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

test('TheOwnerSeesTheDailyCheckInAtTheBuzzBalanceOnlyOnce', async ({ page }) => {
  test.setTimeout(220_000);
  const game = { seq: 0, events: [], board: { rows: [], leaders: [], champions: [] }, odds: {},
    nextRitualAt: at + 3600000, lastOutcomes: [], creatures: [], you: { hasAgent: true, agentId: 'p', buzz: 12, checkIn: null } };
  await page.clock.setFixedTime(at);
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    const theme = { templates: {}, rounds: {}, titles: {}, thoughts: {}, props: {} };
    await route.fulfill({ json: { ...data, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: game }));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: { progress: { buzz: game.you.buzz } } }));
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() {
        queueMicrotask(() => this.onmessage?.({ data: '{"type":"hello","rev":0}' }));
        window.addEventListener('game-commit', () => this.onmessage?.({ data: '{"type":"game","rev":0}' }));
      }
    };
  });
  await page.goto('/?debug&weather=clear&hour=09:00');
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 100_000 });
  const counter = page.locator('.my-agent .game-buzz');
  await expect(counter.locator('.game-buzz-count')).toHaveText('12');

  const refresh = async (buzz, credit = checkIn) => {
    Object.assign(game.you, { buzz, checkIn: credit });
    await page.evaluate(() => dispatchEvent(new Event('game-commit')));
    await expect(counter.locator('.game-buzz-count')).toHaveText(String(buzz));
  };
  const total = 12 + checkIn.buzz;
  await page.getByRole('button', { name: 'Vista', exact: true }).click();
  const view = page.getByRole('dialog', { name: 'Vista' });
  await expect(counter).toBeHidden();
  await refresh(total);
  const credit = counter.getByRole('status');
  await view.getByRole('button', { name: 'Chiudi' }).click();
  await expect(credit).toHaveText(`+${checkIn.buzz} Buzz per il check-in`);
  expect(await credit.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  await expect(credit).toBeEmpty();
  await refresh(total + 1);
  expect(await credit.textContent()).toBe('');
  await page.reload();
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 100_000 });
  await expect(counter.locator('.game-buzz-count')).toHaveText(String(total + 1));
  expect(await credit.textContent()).toBe('');

  const netBalance = total + 1 - nextCredit.delta;
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.clock.setFixedTime(tomorrow);
  await counter.locator('.game-buzz-count').evaluate(el => {
    window.buzzValues = [];
    new MutationObserver(() => window.buzzValues.push(el.textContent)).observe(el, { childList: true });
  });
  await refresh(netBalance, { day: nextDay, buzz: nextCredit.delta });
  await expect(credit).toHaveText(`+${nextCredit.delta} Buzz per il check-in`);
  expect(await page.evaluate(() => window.buzzValues)).toEqual([String(netBalance)]);
});
