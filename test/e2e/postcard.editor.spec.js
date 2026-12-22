import { test, expect } from '@playwright/test';

const at = Date.parse('2026-12-15T09:00Z');
const card = { agentName: 'Pixel', agentId: 'p', ownerFirstName: 'Marta', isPresent: false,
  today: [{ seq: 2, at: at - 3600000, day: '2026-12-15', kind: 'silent', agents: ['p'], data: { silentCount: 2 } }],
  odds: { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5, rarityChances: {} },
  progress: { titleKey: 'garage', buzz: 13, silentCount: 1, lifetimeRounds: 0, collectionSize: 8, ownedByRarity: {}, catalogByRarity: {}, equippedBySlot: {} },
  streak: { days: 4, length: 7, nextAt: 7, nextBuzz: 5 } };
const game = { seq: 2, events: card.today, board: { week: '2026-12-14', rows: [], leaders: [], champions: [] },
  odds: card.odds, nextRitualAt: at + 3600000, lastOutcomes: [], creatures: [], you: { hasAgent: true, agentId: 'p', connections: [] } };

test.use({ extraHTTPHeaders: { authorization: '' }, viewport: { width: 390, height: 844 } });

async function openPostcard(page) {
  await page.clock.setFixedTime(at);
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    const theme = { templates: { silent: { it: 'Il santuario tace ({silentCount}/5).' } }, rounds: {}, titles: { garage: { it: 'Garage' } }, thoughts: {}, props: {} };
    await route.fulfill({ json: { ...data, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: game }));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: card }));
  await page.addInitScript(() => {
    window.EventSource = class { constructor() { queueMicrotask(() => this.onmessage?.({ data: '{"type":"hello","rev":0}' })); } };
    localStorage.setItem('bit-4i.away', JSON.stringify({ agentId: 'p', day: '2026-12-15', seq: 2, buzz: 13 }));
  });
  await page.goto('/?debug&weather=clear&hour=09:00');
  // Software GL takes most of a minute to prepare the map.
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 100_000 });
  await page.getByRole('button', { name: 'Il tuo agente' }).click();
  await page.getByRole('button', { name: 'Cartolina' }).click();
  return page.getByRole('dialog', { name: 'Cartolina' });
}

test('APlayerOpensTheirAgentsPostcardAndItNamesNothingPrivate', async ({ page }) => {
  const sheet = await openPostcard(page);
  await expect(sheet).toContainText('Pixel');
  await expect(sheet).toContainText('Il santuario tace (2/5).');
  await expect(sheet).toContainText('Garage');
  await expect(sheet).not.toContainText('Marta');
});

test('ThePostcardCanBeSavedAsAnImage', async ({ page }) => {
  const sheet = await openPostcard(page);
  const download = page.waitForEvent('download');
  await sheet.getByRole('button', { name: 'Salva l’immagine' }).click();
  expect((await download).suggestedFilename()).toBe('postcard.png');
});
