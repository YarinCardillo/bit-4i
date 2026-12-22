import { test, expect } from '@playwright/test';

const at = Date.parse('2026-12-15T09:00Z');
const card = { agentName: 'Pixel', agentId: 'p', isPresent: false, today: [],
  odds: { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5, rarityChances: {} },
  progress: { titleKey: 'garage', buzz: 13, silentCount: 1, lifetimeRounds: 0, collectionSize: 8, ownedByRarity: {}, catalogByRarity: {}, equippedBySlot: {} },
  streak: { days: 4, length: 7, nextAt: 7, nextBuzz: 5 } };
const blue = { label: 'Blue', rank: 1, score: 2, activeCount: 3 }, red = { label: 'Red', rank: 2, score: 1, activeCount: 3 };
const lastWeek = { week: '2026-12-07', winners: [blue], rows: [blue, red], mine: red };
const game = { seq: 2, events: [], board: { week: '2026-12-14', rows: [], leaders: [], champions: [] },
  odds: card.odds, nextRitualAt: at + 3600000, lastOutcomes: [], creatures: [], lastWeek, you: { hasAgent: true, agentId: 'p' } };

test.use({ extraHTTPHeaders: { authorization: '' }, viewport: { width: 390, height: 844 } });

async function open(page) {
  await page.clock.setFixedTime(at);
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    const theme = { templates: {}, rounds: {}, titles: {}, thoughts: {}, props: {} };
    await route.fulfill({ json: { ...data, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: game }));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: card }));
  await page.addInitScript(() => {
    window.EventSource = class { constructor() { queueMicrotask(() => this.onmessage?.({ data: '{"type":"hello","rev":0}' })); } };
  });
  await page.goto('/?debug&weather=clear&hour=09:00');
  // Software GL takes most of a minute to prepare the map; the sheet waits for it.
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 100_000 });
  return page.getByRole('dialog', { name: 'La settimana è chiusa' });
}

test('AClosedWeekShowsTheWinnerAndTheOwnPlaceOnceThenStaysInTheBoard', async ({ page }) => {
  const sheet = await open(page);
  await expect(sheet).toContainText('Blue');
  await expect(sheet).toContainText('Red: posto 2 su 2');
  await sheet.getByRole('button', { name: 'Chiudi' }).click();
  await page.reload();
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 100_000 });
  await expect(page.getByRole('dialog', { name: 'La settimana è chiusa' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Classifica' }).click();
  await expect(page.getByRole('dialog')).toContainText('Red: posto 2 su 2');
});
