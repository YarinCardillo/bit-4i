import { test, expect } from '@playwright/test';

const at = Date.parse('2026-12-13T12:00Z');
const label = it => ({ it, en: it });
const theme = { titles: { garage: label('Garage') }, thoughts: { work: label('Una slide.') },
  props: { shrine: label('Santuario'), flame: label('Fiamma') }, templates: {}, rounds: {} };
const map = { ground: [], indoorLights: [], zones: [{ name: 'Room', blocks: [
  { id: 'floor', kind: 'custom', pos: [5, 0, 2], isFloor: true, parts: [{ mat: 'oakFloor', size: [20, .16, 20], at: [0, -.08, 0] }] }
] }] };
// A new walk has a new start time: the game keeps the old figure's walk for an unchanged one.
const creatureAt = (x, z, startedAt = at - 1000) => ({ agentName: 'Pixel', agentId: 'p', titleKey: 'garage', equippedBySlot: {},
  script: { agentId: 'p', kind: 'work', route: [{ x, z }], startedAt, expiresAt: at + 3600000 } });
const snapshot = (creature, you) => ({ seq: 0, events: [], board: { week: '2026-12-07', rows: [], leaders: [], champions: [] },
  odds: {}, nextRitualAt: at + 86400000, lastOutcomes: [], creatures: [creature], ...(you && { you }) });
const me = { hasAgent: true, agentId: 'p' };

test.use({ extraHTTPHeaders: { authorization: '' } });

/** Opens the game with a snapshot the test can swap (state.game) and re-read (window.reconnect). */
async function open(page, game, query = '') {
  const state = { game };
  await page.clock.setFixedTime(at);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, map, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: state.game }));
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() {
        window.reconnect = () => this.onmessage({ data: JSON.stringify({ type: 'hello', rev: 0 }) });
        queueMicrotask(window.reconnect);
      }
    };
  });
  // Already welcomed: the bubble naming the agent has its own spec (first-agent-arrival).
  await page.addInitScript(() => localStorage.setItem('bit-4i.met', '["p"]'));
  await page.goto('/?debug&weather=clear&hour=12:00' + query);
  await page.waitForSelector('.game-agent', { state: 'attached' });
  return state;
}

/** Metres on the floor between the view centre and a point. */
const offCentre = (page, x, z) => page.evaluate(([x, z]) => {
  const { target } = window.__dbg.controls;
  return Math.hypot(target.x - x, target.z - z);
}, [x, z]);

test('My agent centres the camera on the agent', async ({ page }) => {
  await open(page, snapshot(creatureAt(9, 6), me));
  expect(await offCentre(page, 9, 6)).toBeGreaterThan(1);
  await page.getByRole('button', { name: 'Il mio agente' }).click();
  await expect.poll(() => offCentre(page, 9, 6)).toBeLessThan(.1);
  await expect(page.getByRole('button', { name: 'Segui' })).toHaveAttribute('aria-pressed', 'false');
});

test('Follow keeps the agent centred as it moves, until the map is dragged', async ({ page }) => {
  const state = await open(page, snapshot(creatureAt(9, 6), me));
  const follow = page.getByRole('button', { name: 'Segui' });
  await follow.click();
  await expect(follow).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => offCentre(page, 9, 6)).toBeLessThan(.1);
  state.game = snapshot(creatureAt(2, 1, at - 500), me);
  await page.evaluate(() => window.reconnect());
  await expect.poll(() => offCentre(page, 2, 1)).toBeLessThan(.1);
  await page.mouse.move(500, 450);
  await page.mouse.down();
  await page.mouse.move(700, 500, { steps: 5 });
  await page.mouse.up();
  await expect(follow).toHaveAttribute('aria-pressed', 'false');
  expect(await offCentre(page, 2, 1)).toBeGreaterThan(1);
});

test('The see on the map link opens centred on the agent with Follow on', async ({ page }) => {
  await open(page, snapshot(creatureAt(9, 6), me), '&follow=me');
  await expect(page.getByRole('button', { name: 'Segui' })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => offCentre(page, 9, 6)).toBeLessThan(.1);
});

test('A player without an agent sees neither control', async ({ page }) => {
  await open(page, snapshot(creatureAt(9, 6), { hasAgent: false, agentId: 'x' }), '&follow=me');
  await expect(page.getByRole('link', { name: 'Collega il tuo agente' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Il mio agente' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Segui' })).toBeHidden();
});
