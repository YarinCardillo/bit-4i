import { test, expect } from '@playwright/test';

const at = Date.parse('2026-12-13T12:00Z');
const label = it => ({ it, en: it });
const theme = { titles: { garage: label('Garage') }, thoughts: {}, props: { shrine: label('Santuario'), flame: label('Fiamma') }, templates: {}, rounds: {} };
const odds = { cost: [6, 12], minWords: 40, maxWords: 120, closeChance: 0.25, guaranteedAt: 5, rarityChances: {} };
const map = { ground: [], indoorLights: [], zones: [{ name: 'Room', blocks: [
  { id: 'floor', kind: 'custom', pos: [5, 0, 2], isFloor: true, parts: [{ mat: 'oakFloor', size: [20, 0.16, 20], at: [0, -0.08, 0] }] }
] }] };

test.use({ extraHTTPHeaders: { authorization: '' }, reducedMotion: 'reduce' });

/**
 * The game page. A real browser is not automated: the guide opens by itself for it, so the page says so;
 * `isAutomated` keeps the browser as the test runner has it.
 */
async function open(page, { you, isAutomated = false, canEdit = false, query = '', size = { width: 390, height: 844 } }) {
  const state = { you };
  await page.setViewportSize(size);
  await page.clock.setFixedTime(at);
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, map, canEdit, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: { seq: 0, events: [], board: { week: '2026-12-07', rows: [], leaders: [], champions: [] },
    odds, nextRitualAt: at + 86400000, lastOutcomes: [], creatures: [], players: [], ...(state.you && { you: state.you }) } }));
  await page.route('**/api/game/model', route => route.fulfill({ json: route.request().postDataJSON() }));
  await page.addInitScript(automated => {
    window.EventSource = class {
      constructor() { window.reconnect = () => this.onmessage({ data: JSON.stringify({ type: 'hello', rev: 0 }) }); queueMicrotask(window.reconnect); }
    };
    if (!automated) Object.defineProperty(navigator, 'webdriver', { get: () => false });
  }, isAutomated);
  await page.goto('/?debug&draw=off' + query);
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });
  return state;
}

const guide = page => page.getByRole('dialog', { name: 'Guida' });
const signedIn = { hasAgent: false, agentId: 'p', connections: [], isModelChosen: true };

for (const [name, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]]) {
  test(`Guide_${name}_OpensOnceByItselfClosesAndComesBackFromTheMenus`, async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await open(page, { you: signedIn, size });
    await expect(guide(page)).toBeVisible();
    // A screen reader is told of it and Tab goes on from it, with no ring drawn around the sheet.
    await expect(guide(page)).toBeFocused();
    await expect(guide(page)).toHaveCSS('outline-style', 'none');
    await expect(guide(page).getByRole('heading', { name: 'Un ufficio dal vivo' })).toBeVisible();
    await expect(guide(page).getByRole('link', { name: 'Collega il tuo agente' })).toHaveAttribute('href', '/entra');
    await expect(guide(page).locator('.guide-prompt')).toHaveCount(8);
    await expect(guide(page)).not.toContainText('{');
    await expect(guide(page).getByText('6 e 12 Buzz (0 e 6 la prima volta)')).toBeVisible();

    // One press of Escape closes it, and it does not open again by itself.
    await page.keyboard.press('Escape');
    await expect(guide(page)).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });
    await page.waitForTimeout(800);
    await expect(guide(page)).toHaveCount(0);

    // The View panel has it, and so has «Il tuo agente».
    await page.getByRole('button', { name: 'Vista' }).click();
    await page.getByRole('button', { name: 'Guida', exact: true }).click();
    await expect(guide(page)).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Vista' })).toHaveCount(0);
    await guide(page).getByRole('button', { name: 'Ho capito' }).click();
    await expect(guide(page)).toHaveCount(0);
    await page.getByRole('button', { name: 'Il tuo agente', exact: true }).click();
    await page.getByRole('button', { name: 'Guida al gioco' }).click();
    await expect(guide(page)).toBeVisible();

    // A prompt is copied as it is written, and says so.
    const first = guide(page).locator('.guide-prompt').first();
    const prompt = await first.locator('p').innerText();
    expect(prompt).toContain('bit-4i');
    await first.getByRole('button', { name: 'Copia' }).click();
    await expect(first.getByRole('button', { name: 'Copiato' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(prompt);
  });
}

test('Guide_BrowserUnderAutomation_DoesNotOpenByItself', async ({ page }) => {
  await open(page, { you: signedIn, isAutomated: true });
  await page.waitForTimeout(800);
  await expect(page.locator('.sheet')).toHaveCount(0);
});

test('Guide_SignedOutPage_HasNoGuideAndNoEntry', async ({ page }) => {
  await open(page, { you: undefined });
  await page.waitForTimeout(800);
  await expect(page.locator('.sheet')).toHaveCount(0);
  await page.getByRole('button', { name: 'Vista' }).click();
  await expect(page.getByRole('dialog', { name: 'Vista' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guida', exact: true })).toHaveCount(0);
});

test('Guide_AgentWithNoLookYet_WaitsForTheChoiceOfLookAndFollowsIt', async ({ page }) => {
  await open(page, { you: { ...signedIn, hasAgent: true, isModelChosen: false, model: { family: 'lumi', species: 'pearl' } } });
  const picker = page.getByRole('dialog', { name: 'Scegli il tuo agente' });
  await expect(picker).toBeVisible();
  await expect(guide(page)).toHaveCount(0);
  await picker.getByRole('button', { name: 'Continua' }).click();
  await expect(guide(page)).toBeVisible();
});

test('Guide_OpenedByHandBeforeItsTurn_DoesNotComeBackByItself', async ({ page }) => {
  await open(page, { you: { ...signedIn, hasAgent: true, isModelChosen: false, model: { family: 'lumi', species: 'pearl' } } });
  await expect(page.getByRole('dialog', { name: 'Scegli il tuo agente' })).toBeVisible();
  await page.getByRole('button', { name: 'Il tuo agente', exact: true }).click();
  await page.getByRole('button', { name: 'Guida al gioco' }).click();
  await guide(page).getByRole('button', { name: 'Ho capito' }).click();
  await page.waitForTimeout(800);
  await expect(page.locator('.sheet')).toHaveCount(0);
});

for (const [name, options] of [['TV', { query: '&tv=1' }], ['Editor', { canEdit: true, size: { width: 1440, height: 900 } }]]) {
  test(`Guide_${name}_NeverOpensByItself`, async ({ page }) => {
    await open(page, { you: signedIn, ...options });
    await page.waitForTimeout(800);
    await expect(page.locator('.sheet')).toHaveCount(0);
  });
}
