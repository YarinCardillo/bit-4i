import { test, expect } from '@playwright/test';

const at = Date.parse('2026-12-15T09:00Z');
const card = { agentName: 'Pixel', agentId: 'p', isPresent: false, today: [],
  odds: { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5, rarityChances: {} },
  progress: { titleKey: 'garage', buzz: 13, silentCount: 1, lifetimeRounds: 0, collectionSize: 8, ownedByRarity: {}, catalogByRarity: {}, equippedBySlot: {} },
  streak: { days: 4, length: 7, nextAt: 7, nextBuzz: 5 } };
const silent = { seq: 2, at: at - 3600000, day: '2026-12-14', kind: 'silent', agents: ['p'], data: { silentCount: 2 } };
const game = { seq: 2, events: [silent], board: { week: '2026-12-14', rows: [], leaders: [], champions: [] },
  odds: card.odds, nextRitualAt: at + 3600000, lastOutcomes: [], creatures: [], you: { hasAgent: true, agentId: 'p' } };

test.use({ extraHTTPHeaders: { authorization: '' }, viewport: { width: 390, height: 844 } });

async function openAway(page) {
  await page.clock.setFixedTime(at);
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    const theme = { templates: { silent: { it: 'Il santuario tace ({silentCount}/5).' } }, rounds: {}, titles: {}, thoughts: {}, props: {} };
    await route.fulfill({ json: { ...data, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: game }));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: card }));
  await page.addInitScript(() => {
    window.EventSource = class { constructor() { queueMicrotask(() => this.onmessage?.({ data: '{"type":"hello","rev":0}' })); } };
    localStorage.setItem('bit-4i.away', JSON.stringify({ agentId: 'p', day: '2026-12-14', seq: 1, buzz: 10 }));
  });
  await page.goto('/?debug&weather=clear&hour=09:00');
  // Software GL takes most of a minute to prepare the map; the sheet waits for it.
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 100_000 });
  return page.getByRole('dialog', { name: 'Mentre eri via' });
}

test('APlayerWhoComesBackReadsWhatHappenedAndTheStreak', async ({ page }) => {
  const sheet = await openAway(page);
  await expect(sheet).toContainText('Il santuario tace (2/5).');
  await expect(sheet).toContainText('+3');
  await expect(sheet.locator('.game-days i.is-on')).toHaveCount(4);
  await expect(sheet).toContainText('Al giorno 7: +5 Buzz');
});

test('TheAwayPanelOnADesktopFitsItsContentInsteadOfFillingTheSide', async ({ page }) => {
  await page.setViewportSize({ width: 1126, height: 844 });
  const sheet = await openAway(page);
  await expect(sheet).toContainText('Al giorno 7: +5 Buzz');
  const { panel, content } = await sheet.evaluate(el => ({
    panel: el.getBoundingClientRect().height,
    content: el.querySelector('.sheet-header').offsetHeight + el.querySelector('.sheet-body').scrollHeight,
  }));
  expect(panel).toBeLessThanOrEqual(content + 1);
});
