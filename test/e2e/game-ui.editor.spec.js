import { test, expect } from '@playwright/test';
import { routeOffice } from '../support/office.js';

const at = Date.parse('2026-12-13T17:00Z');
const label = it => ({ it, en: it });
const theme = {
  titles: {}, thoughts: {},
  props: { shrine: label('Santuario'), offering: label('Pitch'), flame: label('Fiamma') },
  templates: { ritual: label('Rituale'), arrival: label('{agent}') },
  rounds: Object.fromEntries(['common', 'rare', 'epic', 'legendary'].map(key => [key, { label: label(key), color: '#b29bd4' }]))
};
const empty = { seq: 0, events: [], board: { week: '2026-12-07', rows: [], leaders: [], champions: [] },
  odds: { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5,
    rarityChances: { common: .55, rare: .3, epic: .12, legendary: .03 } },
  nextRitualAt: at + 86400000, lastOutcomes: [], creatures: [], players: [] };

test.use({ extraHTTPHeaders: { authorization: '' }, locale: 'en-US' });

/** The game page of a signed-in player; state.you is what the server says about their agent. */
async function open(page, request, size, query = '') {
  const state = { you: { hasAgent: false, connections: [] }, published: null };
  const { id } = await (await request.get('/version.json')).json();
  await page.setViewportSize(size);
  await page.clock.setFixedTime(at);
  await page.route('**/version.json', route => route.fulfill({ json: { id: state.published ?? id } }));
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, canEdit: false, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: { ...empty, you: state.you } }));
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() {
        window.reconnect = () => this.onmessage({ data: JSON.stringify({ type: 'hello', rev: 0 }) });
        queueMicrotask(window.reconnect);
      }
    };
  });
  await page.goto('/?debug&draw=off' + query);
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });
  state.publish = async () => {
    state.published = id + '-published';
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  };
  return state;
}

const tab = (page, name) => page.getByRole('button', { name, exact: true });
const connect = page => page.getByRole('link', { name: 'Connect your agent' });
const toast = page => page.locator('.toast.is-persistent');
/** The box once nothing on it is moving. */
async function restingBox(locator) {
  await locator.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
  return locator.boundingBox();
}
const centre = box => box.x + box.width / 2;

for (const [name, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]]) {
  test(`UpdateToastAndConnect_${name}_ShareOnePlaceAndDoNotMove`, async ({ page, request }) => {
    const state = await open(page, request, size);
    await expect(connect(page)).toBeVisible();
    const before = await restingBox(connect(page));
    await state.publish();
    await expect(toast(page)).toBeVisible();
    const button = await restingBox(connect(page)), notice = await restingBox(toast(page));
    expect(button.y).toBeCloseTo(before.y, 0);
    expect(Math.abs(centre(button) - centre(notice))).toBeLessThan(1);
    expect(button.y - (notice.y + notice.height)).toBeCloseTo(8, 0);
    expect(button.height).toBeCloseTo(notice.height, 0);
    await connect(page).hover();
    await page.mouse.down();
    expect(centre(await restingBox(connect(page)))).toBeCloseTo(centre(button), 0);
    await page.mouse.move(0, 0);
    await page.mouse.up();
    await tab(page, 'Feed').click();
    await expect(tab(page, 'Feed')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.sheet')).toContainText('No events yet.');
    if (name === 'desktop') expect(centre(await restingBox(toast(page)))).toBeCloseTo(centre(notice), 0);
    else await expect(connect(page)).toBeHidden();
  });

  test(`UpdateToastAndMyAgent_${name}_NeverOverlap`, async ({ page, request }) => {
    const state = await open(page, request, size);
    state.you = { hasAgent: true, agentId: 'p', connections: [] };
    await page.evaluate(() => window.reconnect());
    const bar = page.locator('.my-agent');
    await expect(bar).toBeVisible();
    await expect(connect(page)).toBeHidden();
    await state.publish();
    await expect(toast(page)).toBeVisible();
    const own = await restingBox(bar), notice = await restingBox(toast(page));
    expect(own.y - (notice.y + notice.height)).toBeCloseTo(8, 0);
    expect(Math.abs(centre(own) - centre(notice))).toBeLessThan(1);
  });

  test(`YourAgent_${name}_KeepsTheGuideAfterTheButtonLeaves`, async ({ page, request, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const state = await open(page, request, size);
    await expect(connect(page)).toBeVisible();
    // The agent makes its first call: the server pushes, the page reads again, without a reload.
    state.you = { hasAgent: true, connections: [{ client: 'Claude', since: at }] };
    await page.evaluate(() => window.reconnect());
    await expect(connect(page)).toBeHidden();
    await tab(page, 'Your agent').click();
    const drawer = page.getByRole('dialog', { name: 'Your agent' });
    await expect(drawer).toContainText('Claude');
    await expect(drawer).toContainText('Connected since');
    // Once connected the setup sits folded under one head: opening it reaches the address and the prompt.
    await drawer.locator('details.game-fold > summary').click();
    const address = new URL('/mcp', page.url()).href;
    await expect(drawer.locator('code')).toHaveText(address);
    await drawer.getByRole('button', { name: 'Copy address' }).click();
    await expect(drawer.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(address);
    await drawer.getByRole('button', { name: 'Copy prompt' }).click();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('set_intent');
    await expect(drawer.getByRole('link', { name: 'Full setup guide' })).toHaveAttribute('href', '/entra');
    const box = await restingBox(drawer);
    // Where the other tabs' panels are: the bottom of a phone, the right side of a wide screen.
    expect(box.x + box.width).toBeCloseTo(size.width - (size.width < 900 ? 0 : 12), 0);
    expect(box.x).toBeGreaterThanOrEqual(size.width < 900 ? 0 : size.width / 2);
    await tab(page, 'Your agent').click();
    await expect(drawer).toBeHidden();
    await expect(tab(page, 'Your agent')).toHaveAttribute('aria-pressed', 'false');
  });
}

test('TopMenu_HoverChangesOnlyTheLabel_SelectedTabKeepsAFilledPill', async ({ page, request }) => {
  await open(page, request, { width: 1280, height: 800 });
  const fill = locator => locator.evaluate(el => getComputedStyle(el).backgroundColor);
  await tab(page, 'Feed').hover();
  expect(await fill(tab(page, 'Feed'))).toBe('rgba(0, 0, 0, 0)');
  await tab(page, 'Feed').click();
  await page.mouse.move(5, 400);
  const pill = page.locator('.game-nav-pill');
  expect(await fill(tab(page, 'Feed'))).toBe('rgba(0, 0, 0, 0)');
  await expect.poll(async () => (await restingBox(pill)).x).toBeCloseTo((await tab(page, 'Feed').boundingBox()).x + 2, 0);
  await tab(page, 'Offerings').click();
  // The pill slides to the new tab: a running animation or transition on the pill, then it rests on the tab.
  expect(await pill.evaluate(el => el.getAnimations().length)).toBeGreaterThan(0);
  await expect.poll(async () => (await restingBox(pill)).x).toBeCloseTo((await tab(page, 'Offerings').boundingBox()).x + 2, 0);
});

test('TopMenu_ReducedMotion_PillMovesAtOnce', async ({ page, request }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, request, { width: 1280, height: 800 });
  await tab(page, 'Feed').click();
  await tab(page, 'Offerings').click();
  expect(await page.locator('.game-nav-pill').evaluate(el => el.getAnimations().length)).toBe(0);
});

for (const [name, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 800 }]]) {
  test(`View_${name}_PreviousPanelLeavesWithAnAnimationEvenAfterAnInPlaceSwap`, async ({ page, request }) => {
    await open(page, request, size);
    await tab(page, 'Feed').click();
    // Leaderboard replaces the Feed sheet in place (its entry animation is switched off); it must still animate out.
    await tab(page, 'Leaderboard').click();
    await expect(page.locator('.sheet')).toHaveCount(1);
    await tab(page, 'Display').click();
    const leaving = page.locator('.sheet.is-leaving');
    await expect(leaving).toHaveCount(1);
    expect(await leaving.evaluate(el => getComputedStyle(el).animationName)).not.toBe('none');
  });
}

for (const width of [390, 360, 320]) {
  test(`TopMenu_${width}_EveryItemOnOneLineAndOnScreen`, async ({ page, request }) => {
    await open(page, request, { width, height: 780 });
    for (const name of ['Feed', 'Leaderboard', 'Offerings', 'Your agent', 'Display']) {
      await expect(tab(page, name)).toBeInViewport({ ratio: 1 });
      const box = await tab(page, name).boundingBox();
      expect(box.height).toBe(44);
      expect(box.width).toBeGreaterThanOrEqual(44);
    }
  });
}

test('Tv_ShowsNoConnectButton', async ({ page, request }) => {
  await open(page, request, { width: 1440, height: 900 }, '&tv=1');
  await expect(connect(page)).toBeHidden();
});

test('FailedPanel_DrawsItselfAgainOnTheRetry', async ({ page, request }) => {
  await open(page, request, { width: 390, height: 844 });
  let fail = true;
  await page.route('**/api/game/offerings', route => fail ? route.fulfill({ status: 500 }) : route.fulfill({ json: { items: [], next: null } }));
  await tab(page, 'Offerings').click();
  await expect(page.locator('.sheet')).toContainText('Data unavailable. Trying again.');
  fail = false;
  await expect(page.locator('.sheet')).toContainText('No offerings yet', { timeout: 15_000 });
});

test('MapThatCannotOpen_OffersReload', async ({ page }) => {
  // No WebGL and no server map, as loading.spec.js does it.
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind.includes('webgl') ? null : getContext.call(this, kind, ...args);
    };
  });
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
  await page.goto('/?organico=0');
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible({ timeout: 90_000 });
});

test('AgentTab_Connected_LeadsWithTheConnectionAndFoldsTheSetup', async ({ page, request }) => {
  const state = await open(page, request, { width: 390, height: 844 });
  state.you = { hasAgent: true, agentId: 'p', connections: [{ client: 'Claude', since: at - 86400000 }] };
  await page.evaluate(() => window.reconnect());
  await tab(page, 'Your agent').click();
  const sheet = page.locator('.sheet');
  await expect(sheet.locator('.sheet-body > :first-child')).toContainText(/Claude[\s\S]*Connected since/);
  const setup = sheet.locator('details.game-fold');
  await expect(setup).not.toHaveAttribute('open');
  await expect(sheet.getByRole('button', { name: 'Copy prompt' })).toBeHidden();
  await setup.locator('summary').click();
  await expect(sheet.getByRole('button', { name: 'Copy prompt' })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Copy address' })).toBeVisible();
  expect((await setup.locator('summary').boundingBox()).height).toBeGreaterThanOrEqual(44);
});

test('Leaderboard_Empty_ShowsPlaceholderRowsUnderTheReason', async ({ page, request }) => {
  await open(page, request, { width: 390, height: 844 });
  await tab(page, 'Leaderboard').click();
  const sheet = page.locator('.sheet');
  await expect(sheet).toContainText('Teams need two owners');
  const rows = sheet.locator('.game-rank.is-placeholder');
  await expect(rows).toHaveText(['1', '2', '3']);
  await expect(rows.locator('.game-bar')).toHaveCount(3);
});

test('Offerings_Empty_ShowsATitleAndWhatAnOfferingIs', async ({ page, request }) => {
  await open(page, request, { width: 390, height: 844 });
  await page.route('**/api/game/offerings', route => route.fulfill({ json: { items: [], next: null } }));
  await tab(page, 'Offerings').click();
  await expect(page.locator('.sheet').getByRole('heading', { name: 'No offerings yet', exact: true })).toBeVisible();
  await expect(page.locator('.sheet')).toContainText('before the daily ritual');
});
