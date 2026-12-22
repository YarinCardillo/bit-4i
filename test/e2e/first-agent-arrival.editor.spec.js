import { test, expect } from '@playwright/test';
import '../support/office.js';
import { resolveRole } from '../../server/map-roles.js';
import { doorPoint } from '../../src/shared/elevator.js';
import theme from '../../src/data/startup-theme.json' with { type: 'json' };

const agentId = 'pixel';
const agentName = 'Pixel';
const agent = { agentId, agentName, titleKey: 'garage', equippedBySlot: {} };
const card = { agentName, agentId, isPresent: true, today: [],
  odds: { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5, rarityChances: {} },
  progress: { titleKey: 'garage', buzz: 0, silentCount: 0, lifetimeRounds: 0, collectionSize: 8, ownedByRarity: {}, catalogByRarity: {}, equippedBySlot: {} } };
const game = { seq: 0, events: [], board: { rows: [], leaders: [], champions: [] }, creatures: [],
  you: { hasAgent: false, agentId }, lastOutcomes: [] };

test.use({ extraHTTPHeaders: { authorization: '' }, viewport: { width: 390, height: 844 } });

async function openOffice(page, isConnected = false, { isPresent = false, lastWeek = undefined, url = '/?debug&weather=clear&ora=22:00' } = {}) {
  let snapshot = { ...game, lastWeek, you: { ...game.you, hasAgent: isConnected } }, entry;
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    entry = resolveRole(data.map, 'entry').point;
    await route.fulfill({ json: { ...data, game: { theme, zone: 'Europe/Paris' } } });
    if (!isPresent) return;
    const at = Date.now();
    const script = { agentId, kind: 'work', route: [entry], startedAt: at, expiresAt: at + 600_000 };
    snapshot = { ...snapshot, creatures: [{ ...agent, script, isPresent: true }] };
  });
  await page.route('**/api/game', route => route.fulfill({ json: snapshot }));
  await page.route('**/api/game/cards/pixel', route => route.fulfill({ json: card }));
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() {
        window.refreshGame = () => this.onmessage({ data: '{"type":"game","rev":0}' });
        queueMicrotask(window.refreshGame);
      }
    };
  });

  await page.goto(url);
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 100_000 });
  await expect(isConnected ? page.getByRole('button', { name: /^(Follow|Segui)$/ })
    : page.getByRole('link', { name: /^(Collega il tuo agente|Connect your agent)$/ })).toBeVisible();

  return async (kind, isFirst = false, line = undefined) => {
    const at = Date.now(), seq = snapshot.seq + 1;
    const event = { seq, kind, at, agents: [agentId], place: { role: 'entry', point: entry },
      data: { intent: 'work', ...(isFirst && { first: true }) } };
    const events = [...snapshot.events, event];
    if (line) events.push({ seq: seq + 1, kind: 'line', at, agents: [agentId], data: { text: line } });
    const isPresent = kind === 'arrival';
    const script = isPresent ? { agentId, kind: 'work', route: [entry], startedAt: at, expiresAt: at + 60_000 } : null;
    snapshot = { ...snapshot, seq: events.at(-1).seq, events, creatures: [{ ...agent, script, isPresent }], you: { hasAgent: isPresent, agentId } };
    // Omitting the departure path removes the figure immediately, so the next arrival cannot reuse it.
    if (!isPresent) delete event.place.point;
    await page.evaluate(() => window.refreshGame());
  };
}

test('TheOwnerSeesTheNamedGreetingAsTheirAgentStepsOutOfTheLiftOnce', async ({ page }) => {
  const change = await openOffice(page);
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('.game-arrival')) return;
      window.greetingPosition = window.__dbg.scene.getObjectByName('agent:pixel').position.toArray();
      observer.disconnect();
    });
    observer.observe(document.querySelector('.game-layer'), { childList: true });
  });
  await change('arrival', true);
  const greeting = page.locator('.game-arrival');
  await expect(greeting).toBeVisible({ timeout: 25_000 });
  await expect(greeting).toHaveText('Pixel Buongiorno. Ho portato una slide.');
  const [x, , z] = await page.evaluate(() => window.greetingPosition);
  const door = doorPoint('B1');
  expect(Math.hypot(x - door.x, z - door.z)).toBeLessThan(3);

  await change('departure');
  await expect(page.locator('.game-agent')).toHaveCount(0);
  await change('arrival');
  await expect(page.locator('.game-agent')).toHaveCount(1);
  await expect(greeting).toHaveCount(0);
});

test('ReducedMotionShowsTheAgentsOwnLineBeforeTheEnglishGreetingWhileFollowing', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => localStorage.setItem('bit4i.language', 'en'));
  const change = await openOffice(page, true);
  const follow = page.getByRole('button', { name: 'Follow', exact: true });
  await follow.click();
  const line = 'I found a free desk.';
  await change('arrival', true, line);
  await expect(page.locator('.game-bubble').filter({ hasText: line })).toBeVisible();
  const greeting = page.locator('.game-arrival');
  await expect(greeting).toBeVisible({ timeout: 15_000 });
  await expect(greeting).toHaveText('Pixel Good morning. I brought a slide.');
  await expect(page.locator('.game-layer').getByRole('status')).toHaveText('Pixel Good morning. I brought a slide.');
  expect(await greeting.evaluate(el => el.getAnimations({ subtree: true }).length)).toBe(0);
  expect(await page.evaluate(() => window.__dbg.viewer.elevator.isRiding)).toBe(false);
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
});

const meeting = page => page.locator('.game-meet');

test('ANewPlayersConnectedAgentIsNamedOnce', async ({ page }) => {
  test.setTimeout(300_000); // two loads of the map, each as long as a browser without a GPU takes
  await openOffice(page, true, { isPresent: true });
  await expect(meeting(page)).toHaveText('Questo è Pixel, il tuo agenteTocca per vedere cosa fa', { timeout: 25_000 });
  await page.keyboard.press('Escape');
  await expect(meeting(page)).toHaveCount(0);

  await page.reload();
  await page.locator('.loading-screen').waitFor({ state: 'detached', timeout: 100_000 });
  await expect(page.locator('.game-agent')).toHaveCount(1);
  await expect(meeting(page)).toHaveCount(0);
});

test('AnAgentThatArrivesWhileWatchedIsNamedAfterItsGreetingAndTheBubbleOpensItsCard', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('bit4i.language', 'en'));
  const change = await openOffice(page);
  await change('arrival', true);
  await expect(meeting(page)).toHaveText('This is Pixel, your agentTap to see what it does', { timeout: 60_000 });
  await expect(page.locator('.game-arrival')).toHaveCount(0);
  // The camera is no longer pulled to the agent here, so the bubble can sit under the top bar: tap it without a pointer.
  await meeting(page).dispatchEvent('click');
  await expect(page.getByRole('dialog')).toContainText(/Pixel.*Buzz/s); // its name, and the card once it is read
  await expect(meeting(page)).toHaveCount(0);
});

test('TheBubbleWaitsForTheSheetThatOpensOnTheFirstVisit', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const lastWeek = { week: '2026-12-07', winners: [], rows: [] };
  await openOffice(page, true, { isPresent: true, lastWeek });
  const sheet = page.getByRole('dialog');
  await expect(sheet).toBeVisible();
  // Long enough for the bubble to have shown: it comes with the first frame after the loading screen.
  await page.waitForTimeout(5000);
  await expect(meeting(page)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(meeting(page)).toBeVisible();
});
