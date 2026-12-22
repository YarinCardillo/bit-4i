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
  test(`with the game on, the save state stays a small icon at the right edge (${name})`, async ({ page }) => {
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
    // On a phone it stands low, with undo and redo; on a wide screen in the top corner.
    if (name === 'phone') expect(box.y).toBeGreaterThan(viewport.height / 2);
    else expect(box.y).toBeLessThan(80);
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
      for (const width of [320, 340, 360, 375, 390, 430, 600, 768]) {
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
        // Letters 10% wider, as on some phones: still one row, and every word whole inside its tab.
        const { rows, rooms } = await page.locator('.game-nav').evaluate(nav => {
          const tabs = [...nav.querySelectorAll('button')], range = document.createRange();
          const wordOf = tab => { range.selectNodeContents(tab); return range.getBoundingClientRect(); };
          for (const tab of tabs) tab.style.letterSpacing = `${wordOf(tab).width * .1 / tab.textContent.length}px`;
          const rooms = tabs.map(tab => {
            const box = tab.getBoundingClientRect(), word = wordOf(tab);
            return Math.min(word.left - box.left, box.right - word.right);
          });
          const rows = [document.querySelector('.top-bar > .round-btn'), nav].map(el => el.getBoundingClientRect().top);
          for (const tab of tabs) tab.style.letterSpacing = '';
          return { rows, rooms };
        });
        expect(rows[0], `${width}: one row with wider letters`).toBe(rows[1]);
        for (const room of rooms) expect(room, `${width}: room beside a wider word`).toBeGreaterThanOrEqual(2);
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

for (const locale of ['it-IT', 'en-US']) {
  test.describe(locale, () => {
    test.use({ locale });
    test(`UndoPill_Phone_${locale}_StandsLowAndClearOfEverything`, async ({ page }) => {
      const words = locale === 'it-IT' ? { edit: 'Modifica', comments: 'Commenti', remove: 'Elimina', undo: 'Annulla' }
        : { edit: 'Edit', comments: 'Comments', remove: 'Delete', undo: 'Undo' };
      await page.route('**/api/map', async route => {
        const data = await (await route.fetch()).json();
        await route.fulfill({ json: { ...data, game: { theme, zone: 'UTC' } } });
      });
      await page.route('**/api/game', route => route.fulfill({ json: { ...game, you: { hasAgent: true, connections: [] } } }));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/?debug&draw=off');
      await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });
      await expect(page.locator('.my-agent')).toBeVisible();
      const bar = page.locator('.bottom-bar'), undo = page.locator('.top-bar').getByRole('button', { name: words.undo, exact: true });
      const topOfClearPill = async what => {
        await page.evaluate(() => Promise.all(document.getAnimations().map(animation => animation.finished)));
        const { pill, others } = await page.evaluate(() => {
          const boxOf = el => { const { x, y, width, height } = el.getBoundingClientRect(); return { x, y, width, height, name: el.className }; };
          return { pill: boxOf(document.querySelector('.game-nav ~ .pill')),
            others: [...document.querySelectorAll('.top-bar > .round-btn, .game-nav, .bottom-bar, .dock-side, .my-agent, .toast, .sheet')]
              .filter(el => el.checkVisibility({ visibilityProperty: true })).map(boxOf) };
        });
        for (const other of others) expect(overlaps(pill, other), `${what}: ${other.name}`).toBe(false);
        return pill.y;
      };
      for (const [width, height] of [[320, 568], [360, 740], [390, 844], [430, 932]]) {
        await page.setViewportSize({ width, height });
        const tops = [await topOfClearPill(`${width} mode bar`)];
        await bar.getByRole('button', { name: words.comments, exact: true }).click();
        tops.push(await topOfClearPill(`${width} comments`));
        await bar.getByRole('button', { name: words.edit, exact: true }).click();
        await page.evaluate(() => {
          const id = [...window.__dbg.viewer.registry.byId.values()].find(b => b.userData.kind === 'desk').userData.id;
          window.__dbg.editor.selection.set([id]);
        });
        tops.push(await topOfClearPill(`${width} selection`));
        await bar.getByRole('button', { name: words.remove, exact: true }).click();
        await expect(page.locator('.toast').first()).toBeVisible();
        tops.push(await topOfClearPill(`${width} notice`));
        await undo.click();
        await expect(undo).toBeDisabled();
        expect(tops[0], `${width}: under the thumb`).toBeGreaterThan(height / 2);
        expect(new Set(tops).size, `${width}: the same place in every mode`).toBe(1);
        const tab = page.locator('.game-nav button').last();
        await tab.click();
        await expect(page.locator('.sheet')).toBeVisible();
        await topOfClearPill(`${width} sheet`);
        await tab.click();
        await expect(page.locator('.sheet')).toHaveCount(0);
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
