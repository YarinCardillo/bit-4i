import { test, expect } from '@playwright/test';

const at = Date.parse('2026-12-13T17:00Z');
const SHOTS = process.env.BIT4I_SHOTS;
const point = { x: 4, z: 1 };
const label = it => ({ it, en: it });
const theme = {
  titles: { garage: label('Garage') }, thoughts: { work: label('Una slide.') },
  props: { shrine: label('Santuario'), offering: label('Pitch'), flame: label('Fiamma') },
  templates: { ritual: label('Rituale') },
  rounds: Object.fromEntries(['common', 'rare', 'epic', 'legendary'].map(key => [key, { label: label(key), color: '#b29bd4' }]))
};
const map = { ground: [], indoorLights: [], zones: [{ name: 'Room', blocks: [
  { id: 'floor', kind: 'custom', pos: [5, 0, 2], isFloor: true, parts: [{ mat: 'oakFloor', size: [10, .16, 10], at: [0, -.08, 0] }] },
  { id: 'seat', role: 'seat', kind: 'chair', pos: [4, 0, .4] }
] }] };
const agent = (agentId, agentName) => ({ agentName, agentId, titleKey: 'garage', crowned: false, equippedBySlot: {},
  script: { agentId, kind: 'work', route: [{ x: agentId === 'p' ? 4 : 6, z: 1 }], startedAt: at - 1000, expiresAt: at + 3600000 } });
const speech = [['announce', ['p'], { text: 'Free donuts in the kitchen' }], ['line', ['q', 'p'], { text: 'Nice hat' }]]
  .map(([kind, agents, data], i) => ({ kind, agents, data, at: at - 1000 + i, day: '2026-12-13', week: '2026-12-07', place: { role: 'seat', point }, seq: i + 1 }));
const row = { rank: 1, label: 'Cloud', domain: 'cloud', score: 2, roundsSum: 4, divisor: 2, activeCount: 2 };
const game = { seq: 2, events: speech, board: { week: '2026-12-07', rows: [row], leaders: [row], champions: [] },
  odds: { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5, rarityChances: {} },
  nextRitualAt: at + 86400000, lastOutcomes: [], creatures: [agent('p', 'Pixel'), agent('q', 'Quill')] };

test.use({ extraHTTPHeaders: { authorization: '' } });

for (const [name, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1440, height: 900 }]]) {
  test(`AnnounceBubbleAndFeedLine_${name}_ShowTheText`, async ({ page }) => {
    await page.setViewportSize(size);
    await page.clock.setFixedTime(at);
    await page.route('**/api/map', async route => {
      const data = await (await route.fetch()).json();
      await route.fulfill({ json: { ...data, map, game: { theme, zone: 'UTC' } } });
    });
    await page.route('**/api/game', route => route.fulfill({ json: game }));
    await page.addInitScript(() => {
      window.EventSource = class { constructor() { queueMicrotask(() => this.onmessage({ data: JSON.stringify({ type: 'hello', rev: 0 }) })); } };
    });
    await page.goto('/?debug&weather=clear&hour=23:30');
    const bubble = page.locator('.game-bubble').first();
    await expect(bubble).toHaveText('Free donuts in the kitchen');
    await expect(bubble).toBeInViewport({ ratio: 1 });
    const covers = await page.evaluate(() => [...document.querySelectorAll('.game-bubble')].some(bubble => {
      const b = bubble.getBoundingClientRect();
      return [...document.querySelectorAll('.game-agent')].some(agent => {
        const r = agent.getBoundingClientRect();
        return b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top;
      });
    }));
    expect(covers).toBe(false);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/bubble-${name}.png` });
    await page.getByRole('button', { name: 'Feed', exact: true }).click();
    await expect(page.locator('.sheet [data-seq]')).toHaveCount(2);
    await expect(page.locator('.sheet')).toContainText('Quill a Pixel: “Nice hat”');
    await expect(page.locator('.sheet')).toContainText('Pixel annuncia “Free donuts in the kitchen”');
    await expect(page.locator('.sheet [data-seq]').first()).toBeInViewport({ ratio: 1 });
    await page.waitForTimeout(500);
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/feed-${name}.png` });
  });
}
