import { test, expect } from '@playwright/test';

const at = Date.parse('2026-12-13T17:00Z');
const text = '<b>pitch</b> ' + 'word '.repeat(39).trim();
const point = { x: 6.5, z: 2.3 };
const place = { role: 'shrine', point };
const label = it => ({ it, en: it });
const theme = {
  titles: { garage: label('Garage'), preSeed: label('Pre-seed') }, thoughts: { work: label('Una slide.') },
  props: { shrine: label('Santuario'), offering: label('Pitch'), flame: label('Fiamma') },
  templates: { ritual: label('Rituale'), offering: label('{agent} presenta {text}'), round: label('{agent} vince {round}'), title: label('{agent} ottiene il titolo {title}.'), silent: label('{agent} tace') },
  rounds: Object.fromEntries(['common', 'rare', 'epic', 'legendary'].map((key, index) =>
    [key, { label: label(['Pre-seed', 'Seed', 'Series A', 'Unicorn'][index]), color: '#b29bd4' }]))
};
const odds = { cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5,
  rarityChances: { common: .55, rare: .3, epic: .12, legendary: .03 } };
const equippedBySlot = { head: 'stripedBeanie' };
const map = { ground: [], indoorLights: [], zones: [{ name: 'Room', blocks: [
  { id: 'floor', kind: 'custom', pos: [5, 0, 2], isFloor: true,
    parts: [{ mat: 'oakFloor', size: [10, .16, 10], at: [0, -.08, 0] }] },
  { id: 'seat', role: 'seat', kind: 'chair', pos: [4, 0, .4] },
  { id: 'screen', kind: 'monitor', pos: [4, .75, -.4] }
] }] };
const creature = { agentName: 'Pixel', agentId: 'p', titleKey: 'garage', crowned: true, equippedBySlot,
  script: { agentId: 'p', kind: 'work', seatId: 'seat', route: [{ x: 4, z: 1 }], startedAt: at - 1000, expiresAt: at + 3600000 } };
const row = { rank: 1, label: 'Cloud', domain: 'cloud', score: 2, roundsSum: 4, divisor: 2, activeCount: 2 };
const events = [
  ['ritual', { endsAt: at + 3600000 }],
  ['offering', { offeringId: 'o', text }],
  ['round', { offeringId: 'o', rarity: 'epic', lifetimeRounds: 1, prize: { itemId: 'emberMotes', rarity: 'epic', upgraded: false } }]
].map(([kind, data], i) => ({ kind, data, at, day: '2026-12-13', week: '2026-12-07', agents: i ? ['p'] : [], place, seq: i + 1 }));
const game = { seq: 3, events, board: { week: '2026-12-07', rows: [row], leaders: [row], champions: [] },
  odds, nextRitualAt: at + 86400000, lastOutcomes: events.slice(-1), creatures: [creature] };
const card = { agentName: 'Pixel', agentId: 'p', ownerFirstName: 'Owner', odds, today: events.slice(1),
  progress: { titleKey: 'garage', buzz: 12, silentCount: 1, lifetimeRounds: 4, collectionSize: 8,
    ownedByRarity: { common: [], rare: ['stripedBeanie'], epic: [], legendary: [] },
    catalogByRarity: { common: ['mint', 'coral', 'ink', 'paperPartyHat'], rare: ['stripedBeanie'], epic: ['emberMotes'], legendary: ['golden', 'unicornHorn'] }, equippedBySlot } };

test.use({ extraHTTPHeaders: { authorization: '' }, viewport: { width: 390, height: 844 } });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(at);
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, map, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => route.fulfill({ json: game }));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: card }));
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() {
        window.reconnect = () => this.onmessage({ data: JSON.stringify({ type: 'hello', rev: 0 }) });
        queueMicrotask(window.reconnect);
      }
    };
  });
  await page.goto('/?debug&weather=clear&hour=23:30');
  await page.waitForSelector('.game-agent');
  await expect(page.getByRole('button', { name: 'Feed', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Modifica', exact: true })).toHaveCount(0);
});

// The canvas takes the presses for the creatures: the pointer goes where the first one stands.
async function onCreature(page, action) {
  const { x, y, width, height } = await page.locator('.game-agent').first().boundingBox();
  await page.mouse.move(x + width / 2 + 1, y + height / 2);
  await (action === 'click' ? page.mouse.click(x + width / 2, y + height / 2) : page.mouse.move(x + width / 2, y + height / 2));
}

test('game creatures are Germogli without the demo agents flag', async ({ page }) => {
  expect(await page.evaluate(() => Boolean(window.__dbg.scene.getObjectByName('agent:p')?.getObjectByName('ear_l')))).toBe(true);
});

test('the ceiling light reaches the head of a game creature', async ({ page }) => {
  const [unlit, lit] = await page.evaluate(map => {
    const { viewer, renderer, scene } = window.__dbg;
    const { rig } = viewer;
    const head = scene.getObjectByName('agent:p').getObjectByName('head');
    const point = head.localToWorld(rig.controls.target.clone().set(0, 0.22, 0));
    rig.pixelArt.setDensity(48, false);
    rig.setPose(point.clone());

    function sample() {
      rig.render();
      const { upscaleTarget: target } = rig.pixelArt;
      const data = new Uint8Array(5 * 5 * 4);
      renderer.readRenderTargetPixels(target, Math.floor(target.width / 2) - 2, Math.floor(target.height / 2) - 2, 5, 5, data);
      let total = 0;
      for (let i = 0; i < data.length; i += 4) {
        total += data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
      }
      return total / 25;
    }

    // Without a floor there is no room, so no ceiling light.
    viewer.mapChanged({ ...map, zones: map.zones.map(zone => ({ ...zone, blocks: zone.blocks.filter(block => !block.isFloor) })) });
    const unlit = sample();
    viewer.mapChanged(map);
    return [unlit, sample()];
  }, map);
  expect(lit - unlit).toBeGreaterThan(10);
});

test('A seat lights its occupied monitor during daytime outside office hours', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-13T12:00Z'));
  await page.evaluate(() => window.__dbg.viewer.setLightMode('auto'));
  await expect.poll(() => page.evaluate(() => window.__dbg.viewer.screensOn)).toBe(false);
  const lit = () => page.evaluate(() => window.__dbg.viewer.registry.byId.get('screen').children.some(m => !!m.material.map));
  expect(await lit()).toBe(true);
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, creatures: [{ ...creature, script: null }] } }));
  await page.evaluate(() => window.reconnect());
  await expect.poll(lit).toBe(false);
});

test('ReconnectShowsEachEventOnce', async ({ page }) => {
  await page.getByText('Feed', { exact: true }).click();
  await page.keyboard.press('Escape');
  const response = page.waitForResponse('**/api/game');
  await page.evaluate(() => window.reconnect());
  await response;
  await page.getByRole('button', { name: 'Feed', exact: true }).click();
  await expect(page.locator('.sheet [data-seq]')).toHaveCount(3);
  await expect(page.locator('.sheet [data-seq]').first()).toHaveAttribute('data-seq', '3');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Classifica' }).click();
  await expect(page.getByRole('dialog')).toContainText('Cloud');
});

test('OfferingRendersAsPlainText', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.getByRole('button', { name: 'Feed', exact: true }).click();
  const line = page.locator('.sheet [data-seq="2"]');
  await expect(line).toContainText(text);
  await expect(line.locator('b')).toHaveCount(0);
  const isFocused = () => page.evaluate(({ x, z }) => {
    const { activeCamera, controls } = window.__dbg;
    const projected = controls.target.clone().set(x, 0, z).project(activeCamera);
    return Math.abs(projected.x) < 0.05 && Math.abs(projected.y) <= 1 && Math.abs(projected.z) <= 1;
  }, point);
  expect(await isFocused()).toBe(false);
  await line.click();
  await expect.poll(isFocused).toBe(true);
});

test('CrownOverHeadPiece', async ({ page }) => {
  await onCreature(page, 'hover');
  await expect(page.getByRole('tooltip')).toContainText('Una slide.');
  expect(await page.evaluate(() => {
    const actor = window.__dbg.scene.getObjectByName('agent:p');
    return actor.getObjectByName('crown').matrixWorld.elements[13] > actor.getObjectByName('stripedBeanie').matrixWorld.elements[13];
  })).toBe(true);
  await onCreature(page, 'click');
  const sheet = page.getByRole('dialog');
  for (const word of ['Owner', 'Garage', '25%', '55%', '30%', '12%', '3%', '1 di 8']) await expect(sheet).toContainText(word);
  await expect(sheet.locator('.is-worn')).toContainText(/Striped beanie|Berretto a righe/);
  await expect(sheet.locator('.is-notFound')).toHaveCount(7);
  await expect(sheet.locator('.is-notFound').first()).toContainText(/\(.+\)/);
  await expect(sheet.locator('.is-soon')).toHaveCount(4);
  if (process.env.COLLECTION_SHOT) {
    await sheet.getByText(/Collection|Collezione/).first().scrollIntoViewIfNeeded();
    await page.screenshot({ path: process.env.COLLECTION_SHOT });
  }
});

test('Collection_IsFoldedByDefault_AndStaysOpenAcrossARefresh', async ({ page }) => {
  await onCreature(page, 'click');
  const fold = page.getByRole('dialog').locator('details.game-fold');
  await expect(fold).not.toHaveAttribute('open');
  await expect(fold.locator('.game-swatch')).toHaveCount(8);
  await expect(fold.locator('.game-swatch.is-found')).toHaveCount(1);
  await expect(fold.locator('.is-soon').first()).toBeHidden();
  await fold.locator('summary').click();
  await expect(fold.locator('.is-soon').first()).toBeVisible();
  const response = page.waitForResponse('**/api/game/cards/p');
  await page.evaluate(() => window.reconnect());
  await response;
  await expect(fold).toHaveAttribute('open');
});

test('TemporaryShrineExpires', async ({ page }) => {
  const shrine = page.getByRole('button', { name: 'Santuario' });
  await shrine.hover();
  // The tooltip names the shrine and its next ritual; the odds are in the panel a click opens.
  await expect(page.getByRole('tooltip')).toContainText('Prossimo rituale');
  await expect(page.getByRole('tooltip')).not.toContainText('55%');
  await page.clock.setFixedTime(at + 25000);
  await expect(shrine).toHaveCount(0);
  await expect(page.locator('.game-flame')).toBeVisible();
  await page.clock.setFixedTime(at + 3600001);
  await expect(page.locator('.game-flame')).toHaveCount(0);
});

test('HiddenTabPauses', async ({ page }) => {
  await expect(page.locator('.game-reveal')).toContainText(text);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.setFixedTime(at + 60000);
  await expect(page.locator('.game-reveal')).toContainText(text);
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect(page.locator('.game-reveal')).toHaveCount(0);
});

test('ReducedMotionKeepsResult', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.setFixedTime(at + 14000);
  await expect(page.locator('.game-reveal')).toContainText('Series A');
  await expect(page.locator('.game-drop')).toBeVisible();
  await expect(page.locator('.game-drop-box')).toHaveCount(0);
});

test('AnUpgradedDropNamesTheItemOnlyInItsRow', async ({ page }) => {
  const upgraded = events.map(event => event.kind === 'round' ? { ...event, data: { ...event.data, prize: { itemId: 'emberMotes', rarity: 'epic', upgraded: true } } } : event);
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, events: upgraded, lastOutcomes: upgraded.slice(-1) } }));
  await page.evaluate(() => window.reconnect());
  await page.clock.setFixedTime(at + 14000);
  await expect(page.locator('.game-reveal .game-paper')).toContainText('Pixel vince Series A');
  expect(await page.locator('.game-reveal .game-paper').evaluate(el => el.firstChild.textContent)).toBe('Pixel vince Series A');
  expect((await page.locator('.game-reveal').innerText()).split('Scintille')).toHaveLength(2);
});

test('ADroppedItemIsRevealedWithItsNameAndItsLine', async ({ page }) => {
  await page.clock.setFixedTime(at + 14000);
  const drop = page.locator('.game-reveal .game-drop');
  await expect(drop.getByRole('img', { name: 'Scintille' })).toBeVisible();
  await expect(drop).toContainText('Residuo di un pitch bollente.');
  expect((await page.locator('.game-reveal').innerText()).split('Scintille')).toHaveLength(2);
  await expect(page.locator('.game-confetti')).toHaveCount(0);
});

test('ANewTitleIsAwardedOnTheCardOnceAndStaysInTheFeedWithItsLine', async ({ page }) => {
  const earned = { kind: 'title', data: { lifetimeRounds: 1, titleKey: 'preSeed' }, at, day: '2026-12-13', week: '2026-12-07', agents: ['p'], place, seq: 4 };
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, seq: 4, events: [...events, earned], creatures: [creature] } }));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: { ...card, progress: { ...card.progress, titleKey: 'preSeed' } } }));
  await page.evaluate(() => localStorage.setItem('bit-4i.titles', JSON.stringify({ p: 'garage' })));
  await page.evaluate(() => window.reconnect());
  const dialog = page.getByRole('dialog');
  await page.getByRole('button', { name: 'Feed', exact: true }).click();
  await expect(dialog.locator('[data-seq="4"]')).toContainText('Pixel ottiene il titolo Pre-seed.');
  await expect(dialog.locator('[data-seq="4"] .game-event-lore')).toHaveText('Una persona ci crede. Forse è il monolite.');
  await page.keyboard.press('Escape');
  await onCreature(page, 'click');
  await expect(dialog.locator('.game-title-lore')).toHaveText('Una persona ci crede. Forse è il monolite.');
  await expect(dialog.locator('.game-title.is-awarded')).toHaveCount(1);
  await expect(dialog.locator('.game-confetti')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await onCreature(page, 'click');
  await expect(dialog.locator('.game-title')).toContainText('Pre-seed');
  await expect(dialog.locator('.game-title-lore')).toHaveCount(0);
});

// A refresh that adds a second creature, so a test can wait for the new snapshot to be drawn.
async function refreshWithNeighbour(page, first = creature) {
  const neighbour = { ...creature, agentId: 'q', agentName: 'Quill', script: { ...creature.script, agentId: 'q', seatId: undefined, route: [{ x: 8, z: 4 }] } };
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, creatures: [first, neighbour] } }));
  await page.evaluate(() => window.reconnect());
  await expect(page.locator('.game-agent')).toHaveCount(2);
}

test('Creature_ANearMissOrItsName_OpensItsCard_AndADragStillMovesTheMap', async ({ page }) => {
  const sheet = page.locator('.sheet').filter({ hasText: creature.agentName });
  const middle = async locator => {
    const { x, y, width, height } = await locator.boundingBox();
    return { x: x + width / 2, y: y + height / 2 };
  };
  // From the name, then from the creature itself.
  for (const start of ['.game-name:visible', '.game-agent']) {
    const from = await middle(page.locator(start).first());
    await page.mouse.move(from.x, from.y);
    await expect(page.locator('body')).toHaveClass(/is-over-agent/);
    await page.mouse.down();
    await page.mouse.move(from.x + 60, from.y, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => Math.round((await middle(page.locator(start).first())).x)).not.toBe(Math.round(from.x));
    await expect(sheet).toHaveCount(0);
  }
  const moved = await middle(page.locator('.game-name:visible').first());
  await page.mouse.click(moved.x, moved.y);
  await expect(sheet).toBeVisible();
});

test('RefreshKeepsFocusOnAnUnchangedCreature', async ({ page }) => {
  await page.locator('.game-agent').focus();
  await page.evaluate(() => { window.focused = document.activeElement; });
  await refreshWithNeighbour(page);
  expect(await page.evaluate(() => document.activeElement === window.focused)).toBe(true);
});

test('RefreshKeepsTheTooltipOfAnUnchangedCreature', async ({ page }) => {
  await onCreature(page, 'hover');
  await expect(page.locator('.game-tip')).toBeVisible();
  await refreshWithNeighbour(page);
  await expect(page.locator('.game-tip')).toBeVisible();
});

test('TooltipClosesWhenItsCreatureLeaves', async ({ page }) => {
  await onCreature(page, 'hover');
  await expect(page.locator('.game-tip')).toBeVisible();
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, creatures: [{ ...creature, script: null }] } }));
  await page.evaluate(() => window.reconnect());
  await expect(page.locator('.game-tip')).toHaveCount(0);
});

test('PauseThoughtFallsBackWhenACustomThemeLacksIt', async ({ page }) => {
  const paused = { ...creature, script: { ...creature.script, kind: 'pause', seatId: undefined } };
  await refreshWithNeighbour(page, paused);
  await onCreature(page, 'hover');
  await expect(page.locator('.game-tip')).toContainText(/caff/i);
});

test('TooltipClosesWhenItsCreatureFinishesLeaving', async ({ page }) => {
  await onCreature(page, 'hover');
  await expect(page.locator('.game-tip')).toBeVisible();
  const departure = { kind: 'departure', data: {}, at, day: '2026-12-13', week: '2026-12-07', agents: ['p'],
    place: { role: 'entry', point: { x: 8, z: 4 } }, seq: 4 };
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, seq: 4, events: [...events, departure],
    creatures: [{ ...creature, script: null }] } }));
  await page.evaluate(() => window.reconnect());
  await page.clock.setFixedTime(at + 60000);
  await expect(page.locator('.game-agent')).toHaveCount(0);
  await expect(page.locator('.game-tip')).toHaveCount(0);
});

test('ShrugEndsWhenTheStageExpiredWhileTheTabWasHidden', async ({ page }) => {
  const silent = { kind: 'silent', data: { offeringId: 'o' }, at, day: '2026-12-13', week: '2026-12-07', agents: ['p'], place, seq: 4 };
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, seq: 4, events: [events[0], silent] } }));
  await page.clock.setFixedTime(at + 300);
  await page.evaluate(() => window.reconnect());
  const arms = () => page.evaluate(() => {
    let found = 0;
    window.__dbg.viewer.scene.traverse(o => { if (o.userData.arms) found = Math.max(found, ...o.userData.arms.map(a => Math.abs(a.rotation.x))); });
    return found;
  });
  await expect.poll(arms).toBeGreaterThan(0.01);
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.setFixedTime(at + 60000);
  await page.evaluate(() => window.reconnect());
  await page.evaluate(() => {
    delete document.hidden;
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await expect.poll(arms).toBeLessThan(0.001);
});

test('TwoVisitorsAtOneEndpointFaceTheHostFromTheirDrawnPositions', async ({ page }) => {
  const visit = id => ({ ...creature, agentId: id, agentName: id, script: { ...creature.script, agentId: id, kind: 'visit',
    targetId: 'p', seatId: undefined, route: [{ x: 6, z: 2 }] } });
  const host = { ...creature, script: { ...creature.script, seatId: undefined, route: [{ x: 4, z: 1 }] } };
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, creatures: [host, visit('v1'), visit('v2')] } }));
  await page.evaluate(() => window.reconnect());
  await expect(page.locator('.game-agent')).toHaveCount(3);
  // Figures were added in creature order: host, first visitor, second visitor.
  const drawn = () => page.evaluate(() => window.__dbg.viewer.scene.children.filter(o => o.userData.arms)
    .map(o => ({ x: o.position.x, z: o.position.z, heading: o.rotation.y })));
  await expect.poll(async () => (await drawn()).length).toBe(3);
  const [hostFigure, ...visitors] = await drawn();
  expect(visitors[0].x).not.toBeCloseTo(visitors[1].x, 1);
  for (const { x, z, heading } of visitors) {
    expect(heading).toBeCloseTo(Math.atan2(hostFigure.x - x, hostFigure.z - z), 5);
  }
});

test('Presence dots follow the live roster and an open agent card', async ({ page }) => {
  const active = { ...creature, isPresent: true };
  const away = { ...creature, script: null, isPresent: false };
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, creatures: [active], players: [{ name: 'Quill' }] } }));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: { ...card, isPresent: true } }));
  await page.evaluate(() => window.reconnect());

  const feed = page.getByRole('button', { name: 'Feed', exact: true });
  await feed.click();
  const dialog = page.getByRole('dialog');
  for (const name of ['Pixel', 'Quill']) {
    const dot = dialog.locator('.game-presence-name').filter({ hasText: name }).getByRole('img', { name: 'Presente' });
    await expect(dot).toBeVisible();
    await expect(dot).toHaveCSS('animation-name', 'none');
  }
  await expect(dialog.locator('[data-seq]')).toHaveCount(events.length);
  await page.keyboard.press('Escape');

  await onCreature(page, 'hover');
  await expect(page.getByRole('tooltip').getByRole('img', { name: 'Presente' })).toBeVisible();
  await onCreature(page, 'click');
  const heading = dialog.getByRole('heading', { level: 2 });
  await expect(heading.getByRole('img', { name: 'Presente' })).toBeVisible();

  await page.route('**/api/game', route => route.fulfill({ json: { ...game, creatures: [away], players: [] } }));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: { ...card, isPresent: false } }));
  await page.evaluate(() => window.reconnect());
  const awayDot = heading.getByRole('img', { name: 'Assente' });
  await expect(awayDot).toBeVisible();
  await expect(awayDot).toHaveCSS('animation-name', 'none');
  await page.keyboard.press('Escape');
  await feed.click();
  await expect(dialog.locator('.game-presence-dot')).toHaveCount(0);
  await expect(dialog.locator('[data-seq]')).toHaveCount(events.length);
});

test('Switching game panels swaps the open sheet in place', async ({ page }) => {
  await page.getByRole('button', { name: 'Feed', exact: true }).click();
  const sheet = page.locator('.sheet:not(.is-leaving)');
  await expect(sheet).toHaveCount(1);
  await page.getByRole('button', { name: 'Classifica' }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { level: 2 })).toHaveText('Classifica');
  await expect(page.locator('.sheet.is-leaving')).toHaveCount(0);
  await expect(sheet).toHaveCSS('animation-name', 'none');
});

test('A roster-only update keeps the focused feed event', async ({ page }) => {
  const players = names => route => route.fulfill({ json: { ...game, players: names.map(name => ({ name })) } });
  await page.route('**/api/game', players(['Quill']));
  await page.evaluate(() => window.reconnect());
  await page.getByRole('button', { name: 'Feed', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const event = dialog.locator('button[data-seq]').first();
  await event.focus();
  await expect(event).toBeFocused();

  await page.route('**/api/game', players(['Quill', 'Vale']));
  await page.evaluate(() => window.reconnect());
  await expect(dialog.locator('.game-presence-name').filter({ hasText: 'Vale' })).toBeVisible();
  await expect(event).toBeFocused();
});

test('An older card response does not bring back a presence the newer one removed', async ({ page }) => {
  let calls = 0;
  let releaseFirst;
  const first = new Promise(resolve => { releaseFirst = resolve; });
  await page.route('**/api/game/cards/p', async route => {
    const isFirst = ++calls === 1;
    if (isFirst) await first;
    await route.fulfill({ json: { ...card, isPresent: isFirst } });
  });
  await onCreature(page, 'click');
  await expect.poll(() => calls).toBe(1);

  await page.evaluate(() => window.reconnect());
  const heading = page.getByRole('dialog').getByRole('heading', { level: 2 });
  await expect(heading.getByRole('img', { name: 'Assente' })).toBeVisible();
  releaseFirst();
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 300)));
  await expect(heading.getByRole('img', { name: 'Assente' })).toBeVisible();
});

test('FollowMeLink_CentresTheViewOnTheSignedInPlayersAgent', async ({ page }) => {
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, you: { hasAgent: true, agentId: 'p' } } }));
  await page.goto('/?debug&weather=clear&hour=23:30&follow=me');
  await page.waitForSelector('.game-agent');
  await expect.poll(() => page.evaluate(() => {
    const { x, z } = window.__dbg.controls.target;
    return Math.hypot(x - 4, z - 1);
  })).toBeLessThan(0.3);
});

test('FollowMeLink_SignedOut_SaysHowToFollow', async ({ page }) => {
  await page.goto('/?weather=clear&hour=23:30&follow=me');
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });
  await expect(page.getByRole('status').filter({ hasText: 'link di invito' })).toBeVisible();
});

test('FollowMeLink_PlayerWithNoAgentOnTheMap_SaysSo', async ({ page }) => {
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, you: { hasAgent: false, agentId: 'nobody' } } }));
  await page.goto('/?weather=clear&hour=23:30&follow=me');
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });
  await expect(page.getByRole('status').filter({ hasText: 'Il tuo agente è fuori' })).toBeVisible();
});

test('TheVerdictLineSitsAboveTheAgentsNameAndCoversNoName', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const creatures = [['p', 'Pixel', 0.4, 0.1], ['q', 'Honey', -1.6, 1.2]].map(([agentId, agentName, dx, dz]) =>
    ({ ...creature, agentId, agentName,
      script: { agentId, kind: 'offer', startedAt: at - 60_000, expiresAt: at + 3600000, route: [{ x: point.x + dx, z: point.z + dz }] } }));
  const silent = { kind: 'silent', data: { offeringId: 'o', silentCount: 1 }, at, day: '2026-12-13', week: '2026-12-07', agents: ['p'], place, seq: 4 };
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, seq: 4, events: [events[0], silent], creatures } }));
  await page.clock.setFixedTime(at + 300);
  await page.evaluate(() => window.reconnect());
  await expect(page.locator('.game-name')).toHaveCount(2);
  const verdict = page.locator('.game-reveal[data-kind="silent"]');
  await expect(verdict).toBeVisible();
  // The pixel density of each screen's usual framing, where the shrine line used to sit on the name.
  for (const [width, density] of [[390, 26], [1280, 40]]) {
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(({ x, z, density }) => {
      const { viewer } = window.__dbg;
      viewer.tour.stopAutoTour();
      viewer.rig.pixelArt.setDensity(density, false);
      viewer.rig.setPose(viewer.rig.controls.target.clone().set(x, 0, z));
    }, { ...point, density });
    // How many name tags the line covers, and whether it sits above the tag of the agent it speaks about.
    await expect.poll(() => page.evaluate(() => {
      const line = document.querySelector('.game-reveal').getBoundingClientRect();
      const tags = [...document.querySelectorAll('.game-name')].filter(el => !el.hidden && el.style.visibility !== 'hidden');
      const boxes = tags.map(el => [el.textContent, el.getBoundingClientRect()]);
      const own = boxes.find(([name]) => name === 'Pixel')?.[1];
      return { shown: boxes.length,
        covered: boxes.filter(([, b]) => line.left < b.right && b.left < line.right && line.top < b.bottom && b.top < line.bottom).length,
        above: !!own && line.bottom <= own.top && Math.abs((line.left + line.right) - (own.left + own.right)) < 4 };
    }), `at ${width} px`).toEqual({ shown: 2, covered: 0, above: true });
  }
});

test('TheOfferingCardCoversNoNameAndStaysOnScreen', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const creatures = [['p', 'Pixel', 0.4, 0.1], ['q', 'Honey', -1.6, 1.2]].map(([agentId, agentName, dx, dz]) =>
    ({ ...creature, agentId, agentName,
      script: { agentId, kind: 'offer', startedAt: at - 60_000, expiresAt: at + 3600000, route: [{ x: point.x + dx, z: point.z + dz }] } }));
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, events: events.slice(0, 2), creatures } }));
  await page.clock.setFixedTime(at + 300);
  await page.evaluate(() => window.reconnect());
  await expect(page.locator('.game-name')).toHaveCount(2);
  await expect(page.locator('.game-reveal[data-kind="offering"]')).toBeVisible();
  // The short screen leaves no room above the agent, so the card is held at the top edge.
  for (const [width, height, density] of [[390, 844, 26], [1280, 844, 40], [390, 500, 26]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(({ x, z, density }) => {
      const { viewer } = window.__dbg;
      viewer.tour.stopAutoTour();
      viewer.rig.pixelArt.setDensity(density, false);
      viewer.rig.setPose(viewer.rig.controls.target.clone().set(x, 0, z));
    }, { ...point, density });
    await expect.poll(() => page.evaluate(() => {
      const card = document.querySelector('.game-reveal').getBoundingClientRect();
      const boxes = [...document.querySelectorAll('.game-name')].filter(el => !el.hidden && el.style.visibility !== 'hidden')
        .map(el => el.getBoundingClientRect());
      return { shown: boxes.length,
        covered: boxes.filter(b => card.left < b.right && b.left < card.right && card.top < b.bottom && b.top < card.bottom).length,
        inView: card.left >= 0 && card.top >= 0 && card.right <= innerWidth && card.bottom <= innerHeight };
    }), `at ${width}x${height}`).toEqual({ shown: 2, covered: 0, inView: true });
  }
});

const ritualQueue = [...events, ...[
  ['offering', { offeringId: 'o2', text: 'Another own pitch' }, 'p'],
  ['silent', { offeringId: 'o2', silentCount: 1 }, 'p'],
  ['offering', { offeringId: 'o3', text: 'Somebody else’s pitch' }, 'q'],
  ['silent', { offeringId: 'o3', silentCount: 2 }, 'q']
].map(([kind, data, id], i) => ({ ...events[1], kind, data, agents: [id], seq: i + 4 }))];
const ritualOdds = { ...odds, guaranteedAt: 4 };

async function installRitualQueue(page, { hasAgent = true, creatures = game.creatures, refresh = true } = {}) {
  await page.route('**/api/game', route => route.fulfill({ json: { ...game, seq: 7, events: ritualQueue,
    odds: ritualOdds, creatures, you: { hasAgent, agentId: 'p' } } }));
  if (refresh) await page.evaluate(() => window.reconnect());
}

test('TheRitualSpeaksThenDeliversEachOwnVerdictOnce', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await installRitualQueue(page);
  await expect(page.locator('.game-reveal')).toContainText('Rituale');
  await expect(page.locator('.game-reveal')).toContainText(text);
  await expect(page.locator('.toast')).toHaveCount(0);
  await page.clock.setFixedTime(at + 14_000);
  await expect(page.locator('.game-reveal')).toContainText('Pixel vince Series A');
  await page.clock.setFixedTime(at + 75_000);
  await page.evaluate(() => window.reconnect());
  const notice = page.locator('.toast').filter({ hasText: 'Esiti delle tue offerte' });
  await notice.getByRole('button', { name: 'Leggi gli esiti' }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.locator('.game-offering')).toHaveCount(2);
  await expect(sheet).toContainText('Round Series A chiuso.');
  await expect(sheet).toContainText('Another own pitch');
  await expect(sheet).toContainText(`Il santuario tace (1/${ritualOdds.guaranteedAt}).`);
  await expect(sheet).not.toContainText('Somebody else’s pitch');
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.reconnect());
  await expect(notice).toHaveCount(0);
});

test('ReturningWithADisconnectedAgentGetsAReceiptWithoutReplayingTheRitual', async ({ page }) => {
  await page.clock.setFixedTime(at + 60 * 60_000);
  await installRitualQueue(page, { hasAgent: false });
  const notice = page.locator('.toast').filter({ hasText: 'Esiti delle tue offerte' });
  await expect(notice).toBeVisible();
  await expect(page.locator('.game-reveal')).toHaveCount(0);
  await page.reload();
  await page.waitForSelector('.game-agent', { state: 'attached' });
  await expect(page.locator('.loading-screen')).toHaveCount(0);
  await expect(notice).toHaveCount(0);
});

test('TheAwaySummaryLinksEachVerdictBackToItsPitch', async ({ page }) => {
  await page.clock.setFixedTime(at + 8 * 60 * 60_000);
  await page.evaluate(() => localStorage.setItem('bit-4i.away', JSON.stringify({ agentId: 'p', seq: 1, day: '2026-12-13', buzz: 12 })));
  await page.route('**/api/game/cards/p', route => route.fulfill({ json: { ...card, streak: { days: 1, length: 7, nextAt: 2, nextBuzz: 2 } } }));
  await installRitualQueue(page);

  const away = page.getByRole('dialog', { name: 'Mentre eri via' });
  await away.getByRole('button', { name: 'Leggi gli esiti' }).click();
  await expect(page.getByRole('dialog', { name: 'Esiti delle tue offerte' }).locator('.game-offering')).toHaveCount(2);
  await expect(page.locator('.toast').filter({ hasText: 'Esiti delle tue offerte' })).toHaveCount(0);
});

test('TheFollowWarningHasTimeToBeReadBeforeTheRitualReceipt', async ({ page }) => {
  await page.clock.setFixedTime(at + 60 * 60_000);
  await installRitualQueue(page, { creatures: [{ ...creature, script: null }], refresh: false });
  await page.goto('/?debug&weather=clear&hour=23:30&follow=me');

  const warning = page.locator('.toast').filter({ hasText: 'Il tuo agente è fuori' });
  const notice = page.locator('.toast').filter({ hasText: 'Esiti delle tue offerte' });
  // Both toasts wait for the map, which takes far longer than an expect on software GL.
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 60_000 });
  await expect(warning).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(notice).toBeVisible({ timeout: 15_000 });
});

test('ACompletedVisitShowsBothPostedRewardsAndNamesTheVisitorInTheFeed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 60_000 });
  await page.evaluate(() => {
    const { viewer, controls } = window.__dbg;
    viewer.tour.stopAutoTour();
    viewer.rig.pixelArt.setDensity(48, false);
    viewer.rig.setPose(controls.target.clone().set(5, 0, 1));
  });
  const guest = { ...creature, agentId: 'q', agentName: 'Quill', equippedBySlot: {}, crowned: false, isPresent: true,
    script: { ...creature.script, agentId: 'q', kind: 'visit', targetId: 'p', seatId: undefined, route: [{ x: 6, z: 1 }] } };
  const host = { ...creature, isPresent: true };
  const visit = { kind: 'visit', data: { minutesTogether: 3, buzz: [6, 3] }, at, day: '2026-12-13', week: '2026-12-07',
    agents: ['q', 'p'], place: { role: 'seat', point: { x: 6, z: 1 } }, seq: 4 };
  const show = async snapshot => {
    await page.route('**/api/game', route => route.fulfill({ json: snapshot }));
    const response = page.waitForResponse('**/api/game');
    await page.evaluate(() => window.reconnect());
    await response;
  };
  await show({ ...game, events: [], creatures: [host, guest] });
  await expect(page.locator('.game-agent')).toHaveCount(2);
  const offscreen = { ...visit, seq: 5, agents: ['a', 'b'], place: { role: 'seat', point: { x: 100, z: 100 } } };
  const snapshot = { ...game, seq: 5, events: [visit, offscreen], creatures: [host, guest] };
  await show(snapshot);
  const rewards = page.locator('.game-visit-buzz');
  await expect(rewards).toHaveText(['+6 Buzz', '+3 Buzz']);
  await expect(rewards.first()).toHaveCSS('animation-name', 'none');
  await expect(rewards.last()).toBeVisible();
  await expect(page.locator('.game-visit-cups')).toBeVisible();
  await page.clock.setFixedTime(at + 120_000);
  await expect(rewards).toHaveText(['+6 Buzz', '+3 Buzz']);
  await expect(rewards).toHaveCount(0, { timeout: 5000 });

  await show(snapshot);
  await page.getByRole('button', { name: 'Feed', exact: true }).click();
  await expect(page.locator('.game-event[data-seq="4"]')).toHaveText(/Quill ha fatto visita a Pixel/);
  await expect(rewards).toHaveCount(0);
  await page.keyboard.press('Escape');

  const moved = { ...guest, script: { ...guest.script, kind: 'wander', targetId: undefined, startedAt: at + 1000 } };
  const nextVisit = { ...visit, seq: 6, at: at + 1000 };
  await page.clock.setFixedTime(nextVisit.at);
  await show({ ...snapshot, seq: 6, events: [nextVisit], creatures: [host, moved] });
  const summary = page.locator('.game-visit-summary');
  await expect(summary).toBeVisible();
  await expect(summary).toContainText('Quill +6 Buzz');
  await expect(summary).toContainText('Pixel +3 Buzz');
});

test('a face is hidden by furniture in front of it, and is part of the ghost behind a person', async ({ page }) => {
  await page.waitForSelector('.loading-screen', { state: 'detached' });
  // Screen pixels the face layer changes: with nothing in front, behind a plate, and as a covered agent behind it.
  const counts = await page.evaluate(() => {
    const { viewer, renderer, scene } = window.__dbg;
    const camera = viewer.rig.camera;
    const figure = scene.getObjectByName('agent:p'), head = figure.getObjectByName('head');
    const faces = scene.getObjectByName('figure-faces');
    viewer.rig.pixelArt.setDensity(48, false);
    viewer.rig.setPose(figure.position.clone());
    camera.updateMatrixWorld();
    const towards = camera.position.clone().set(0, 0, 0).setFromMatrixColumn(camera.matrixWorld, 2);
    figure.rotation.y = Math.atan2(towards.x, towards.z);
    figure.updateMatrixWorld(true);
    const gl = renderer.getContext();
    const shot = visible => {
      faces.visible = visible;
      renderer.setRenderTarget(null);
      renderer.render(scene, camera);
      const data = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, data);
      return data;
    };
    const changed = () => {
      const without = shot(false), with_ = shot(true);
      let n = 0;
      for (let i = 0; i < without.length; i += 4) if (without[i] !== with_[i] || without[i + 1] !== with_[i + 1]) n++;
      return n;
    };
    const clear = changed();
    // A plate as close as a shelf can be: in front of the whole head, 0.25 m from the face.
    let part;
    head.traverse(o => { if (o.isMesh && !part) part = o; });
    const plate = part.clone();
    plate.material = part.material.clone();
    plate.visible = true;
    plate.position.copy(head.localToWorld(towards.clone().set(0, 0.2, 0.29))).addScaledVector(towards, 0.25);
    plate.quaternion.copy(camera.quaternion);
    plate.scale.set(1.5, 1.5, 0.02);
    scene.add(plate);
    const behind = changed();
    figure.userData.isCovered = true;
    const ghost = changed();
    plate.removeFromParent();
    return { clear, behind, ghost };
  });
  expect(counts.clear).toBeGreaterThan(20);
  expect(counts.behind).toBe(0);
  expect(counts.ghost).toBeGreaterThan(0);
  expect(counts.ghost).toBeLessThan(counts.clear * 0.75);
});
