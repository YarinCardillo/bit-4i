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
const NAMES = ['Pixel', 'Quill', 'Mocha', 'Juniper', 'Bolt', 'Sage', 'Nimbus', 'Tofu'];
const CROWD_SPACING = 1.3;
const agent = (agentId, agentName, i) => ({ agentName, agentId, titleKey: 'garage', crowned: false, equippedBySlot: {},
  script: { agentId, kind: 'work', route: [{ x: 3.1 + (i % 4) * CROWD_SPACING, z: 1.4 + Math.floor(i / 4) * CROWD_SPACING }], startedAt: at - 1000, expiresAt: at + 3600000 } });
const speech = [{ kind: 'announce', agents: ['a0'], data: { text: 'Free donuts in the kitchen' }, at: at - 1000,
  day: '2026-12-13', week: '2026-12-07', place: { role: 'seat', point }, seq: 1 }];
const row = { rank: 1, label: 'Cloud', domain: 'cloud', score: 2, roundsSum: 4, divisor: 2, activeCount: 2 };
const game = { seq: 1, events: speech, board: { week: '2026-12-07', rows: [row], leaders: [row], champions: [] },
  odds: { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5, rarityChances: {} },
  nextRitualAt: at + 86400000, lastOutcomes: [], creatures: NAMES.map((name, i) => agent('a' + i, name, i)) };

test.use({ extraHTTPHeaders: { authorization: '' } });

for (const [name, size] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1126, height: 800 }]]) {
  test(`CreatureNames_${name}_AllShownWithoutHoverApartFromEachOtherAndTheBubble`, async ({ page }) => {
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
    await expect(page.locator('.game-bubble')).toHaveText('Free donuts in the kitchen');
    await expect(page.locator('.game-name')).toHaveText(NAMES);
    const shown = await page.evaluate(() => {
      const box = element => element.getBoundingClientRect();
      const tags = [...document.querySelectorAll('.game-name')].filter(el => !el.hidden && el.style.visibility !== 'hidden').map(box);
      const bubbles = [...document.querySelectorAll('.game-bubble')].map(box);
      const touch = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
      return {
        count: tags.length,
        hasOverlap: tags.some((a, i) => tags.slice(i + 1).some(b => touch(a, b))),
        coversBubble: tags.some(tag => bubbles.some(bubble => touch(tag, bubble))),
        isInside: tags.every(t => t.left >= 0 && t.top >= 0 && t.right <= innerWidth && t.bottom <= innerHeight)
      };
    });
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/names-${name}.png` });
    expect(shown).toEqual({ count: 8, hasOverlap: false, coversBubble: false, isInside: true });
  });
}
