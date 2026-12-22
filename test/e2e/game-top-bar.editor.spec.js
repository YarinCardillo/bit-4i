import { test, expect } from '@playwright/test';

const label = it => ({ it, en: it });
const theme = {
  titles: {}, thoughts: {},
  props: { shrine: label('Santuario'), offering: label('Pitch'), flame: label('Fiamma') },
  templates: { ritual: label('Rituale'), offering: label('{agent}'), round: label('{agent}') },
  rounds: Object.fromEntries(['common', 'rare', 'epic', 'legendary'].map(key => [key, { label: label(key), color: '#b29bd4' }]))
};
const game = { seq: 0, events: [], board: { week: '2026-12-07', rows: [], leaders: [], champions: [] },
  odds: { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5,
    rarityChances: { common: .55, rare: .3, epic: .12, legendary: .03 } },
  nextRitualAt: Date.now() + 86400000, lastOutcomes: [], creatures: [] };

for (const [name, viewport] of [['desktop', { width: 1440, height: 900 }], ['phone', { width: 390, height: 844 }]]) {
  test(`with the game on, the save state stays a small icon in the top right corner (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    await page.route('**/api/map', async route => {
      const data = await (await route.fetch()).json();
      await route.fulfill({ json: { ...data, game: { theme, zone: 'UTC' } } });
    });
    await page.route('**/api/game', route => route.fulfill({ json: game }));
    await page.goto('/?debug&draw=off');
    await expect(page.getByRole('button', { name: 'Feed', exact: true })).toBeVisible();
    const status = page.getByRole('status').filter({ hasText: 'Salvato' });
    await expect(status).toBeVisible();
    const box = await status.boundingBox();
    expect(Math.max(box.width, box.height)).toBeLessThanOrEqual(44);
    expect(box.x + box.width).toBeGreaterThan(viewport.width - 80);
    expect(box.y).toBeLessThan(80);
  });
}

test('GameNav_OpenTabByMouse_HasTheFillAndNoRing_KeyboardFocusHasTheRing', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: game }));
  await page.goto('/?debug&draw=off');
  const tab = page.getByRole('button', { name: 'Feed', exact: true });
  const look = () => tab.evaluate(el => {
    const { outlineStyle, boxShadow, backgroundColor } = getComputedStyle(el);
    return { hasRing: outlineStyle !== 'none' || boxShadow !== 'none', backgroundColor };
  });
  const idle = await look();
  await tab.click();
  await expect(tab).toHaveAttribute('aria-pressed', 'true');
  const open = await look();
  expect(open.hasRing, 'no ring after a click').toBe(false);
  expect(open.backgroundColor, 'the tab itself stays plain').toBe(idle.backgroundColor);
  await expect(page.locator('.game-nav-pill'), 'the open tab is filled by the pill').toBeVisible();
  await page.keyboard.press('Escape');
  await page.evaluate(() => document.activeElement.blur());
  const isFocused = () => tab.evaluate(el => el === document.activeElement);
  for (let step = 0; step < 12 && !await isFocused(); step++) await page.keyboard.press('Tab');
  await expect(tab).toBeFocused();
  expect((await look()).hasRing, 'ring for keyboard focus').toBe(true);
});

const overlaps = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

for (const role of ['player', 'editor']) for (const locale of ['it-IT', 'en-US']) {
  test.describe(locale, () => {
    test.use({ locale });
    test(`TopBar_${role}_${locale}_EveryTabAndButtonIsWholeAndApart`, async ({ page }) => {
      await page.route('**/api/map', async route => {
        const data = await (await route.fetch()).json();
        await route.fulfill({ json: { ...data, ...(role === 'player' && { canEdit: false }), game: { theme, zone: 'UTC' } } });
      });
      // A player with an agent gets the fourth tab.
      await page.route('**/api/game', route => route.fulfill({ json: { ...game, you: { hasAgent: true, connections: [] } } }));
      await page.setViewportSize({ width: 768, height: 844 });
      await page.goto('/?debug&draw=off');
      await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });
      await expect(page.locator('.game-nav button:visible')).toHaveCount(4);
      for (const width of [320, 340, 360, 375, 390, 430, 768]) {
        await page.setViewportSize({ width, height: 844 });
        const buttons = await page.locator('.top-bar button:visible').all();
        expect(buttons).toHaveLength(role === 'editor' ? 7 : 5);
        const boxes = await Promise.all(buttons.map(button => button.boundingBox()));
        boxes.forEach((box, i) => {
          expect(box.x, `${width}: left edge`).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width, `${width}: right edge`).toBeLessThanOrEqual(width);
          expect(box.width, `${width}: width`).toBeGreaterThanOrEqual(44);
          expect(box.height, `${width}: height`).toBe(44);
          for (const other of boxes.slice(i + 1)) expect(overlaps(box, other), `${width}: overlap`).toBe(false);
        });
        const tops = await page.locator('.top-bar > .round-btn, .game-nav').evaluateAll(els => els.map(el => el.getBoundingClientRect().top));
        expect(tops[0], `${width}: the tabs stand beside the View button`).toBe(tops[1]);
        const parts = await Promise.all((await page.locator('.top-bar > :is(button, .pill)').all()).map(part => part.boundingBox()));
        parts.forEach((box, i) => {
          for (const other of parts.slice(i + 1)) expect(overlaps(box, other), `${width}: bar overlap`).toBe(false);
        });
        // Nothing inside the tabs pill is cut: each tab's fill has the same inset above, below and at both ends.
        const insets = await page.locator('.game-nav').evaluate(nav => {
          const own = nav.getBoundingClientRect();
          const fills = [...nav.querySelectorAll('button')].map(tab => {
            const box = tab.getBoundingClientRect(), edge = parseFloat(getComputedStyle(tab).borderTopWidth);
            return { left: box.left + edge, right: box.right - edge, top: box.top + edge, bottom: box.bottom - edge };
          });
          return [fills[0].left - own.left, own.right - fills.at(-1).right, ...fills.flatMap(fill => [fill.top - own.top, own.bottom - fill.bottom])];
        });
        for (const inset of insets) expect(inset, `${width}: inset`).toBeCloseTo(2, 0);
        // The «Your agent» panel opens below the whole bar, one row or two.
        const tab = page.locator('.game-nav button').last(), drawer = page.locator('.sheet');
        await tab.click();
        // The open tab's fill keeps the inset.
        await expect(tab).toHaveCSS('background-clip', 'padding-box');
        await drawer.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
        const bar = await page.locator('.top-bar').boundingBox();
        expect((await drawer.boundingBox()).y, `${width}: drawer`).toBeGreaterThanOrEqual(bar.y + bar.height);
        await tab.click();
        await expect(drawer).toHaveCount(0);
      }
    });
  });
}

test('SidePanels_WideScreen_ViewOpensOnItsButtonsSide_TabsOnTheirs', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: game }));
  await page.goto('/?debug&draw=off');
  const middleOf = async name => {
    await page.getByRole('button', { name, exact: true }).click();
    const panel = page.locator('.sheet:not(.is-leaving)');
    await panel.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const { x, width } = await panel.boundingBox();
    return x + width / 2;
  };
  expect(await middleOf('Vista')).toBeLessThan(640);
  expect(await middleOf('Feed')).toBeGreaterThan(640);
});
