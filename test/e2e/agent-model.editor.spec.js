import { test, expect } from '@playwright/test';

const at = Date.parse('2026-12-13T12:00Z');
const label = it => ({ it, en: it });
const theme = { titles: { garage: label('Garage') }, thoughts: { work: label('Una slide.') },
  props: { shrine: label('Santuario'), flame: label('Fiamma') }, templates: {}, rounds: {} };
const map = { ground: [], indoorLights: [], zones: [{ name: 'Room', blocks: [
  { id: 'floor', kind: 'custom', pos: [5, 0, 2], isFloor: true, parts: [{ mat: 'oakFloor', size: [20, .16, 20], at: [0, -.08, 0] }] }
] }] };
const creature = (agentId, x, model) => ({ agentName: 'Agent ' + agentId, agentId, titleKey: 'garage', equippedBySlot: {}, model,
  script: { agentId, kind: 'work', route: [{ x, z: 2 }], startedAt: at - 1000, expiresAt: at + 3600000 } });
const FAMILIES = [['p', 3, { family: 'lumi', species: 'pearl' }], ['q', 5, { family: 'macchinette', species: 'coral' }], ['r', 7, { family: 'cappelli', species: 'moss' }]];

test.use({ extraHTTPHeaders: { authorization: '' }, viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });

/** Opens the game with three figures of three families and the player's own choice (state.you), recording every save. */
async function open(page, you) {
  const state = { you: { hasAgent: true, agentId: 'p', connections: [], ...you }, saved: [] };
  const snapshot = () => ({ seq: 0, events: [], board: { week: '2026-12-07', rows: [], leaders: [], champions: [] }, odds: {},
    nextRitualAt: at + 86400000, lastOutcomes: [], creatures: FAMILIES.map(([id, x, model]) => creature(id, x, id === 'p' ? state.you.model : model)), you: state.you });
  await page.clock.setFixedTime(at);
  await page.route('**/api/map', async route => {
    const data = await (await route.fetch()).json();
    await route.fulfill({ json: { ...data, map, game: { theme, zone: 'UTC' } } });
  });
  await page.route('**/api/game', route => (state.isDown ? route.fulfill({ status: 503 }) : route.fulfill({ json: snapshot() })));
  await page.route('**/api/game/model', route => {
    const model = route.request().postDataJSON();
    state.saved.push(model);
    Object.assign(state.you, { model, isModelChosen: true });
    return route.fulfill({ json: model });
  });
  await page.addInitScript(() => {
    window.EventSource = class {
      constructor() { window.reconnect = () => this.onmessage({ data: JSON.stringify({ type: 'hello', rev: 0 }) }); queueMicrotask(window.reconnect); }
    };
    localStorage.setItem('bit-4i.met', '["p"]'); // the welcome bubble has its own spec
  });
  await page.goto('/?debug&weather=clear&hour=12:00');
  await page.waitForSelector('.game-agent', { state: 'attached' });
  return state;
}

test('AgentTab_PickerShowsTheChoiceAndSavesAnotherOne', async ({ page }) => {
  const state = await open(page, { model: { family: 'lumi', species: 'pearl' }, isModelChosen: true });
  await page.getByRole('button', { name: 'Il tuo agente', exact: true }).click();
  await expect(page.locator('.model-choice'), 'the look is a page of its own').toHaveCount(0);
  await page.getByRole('button', { name: 'Aspetto Lumi, Perla' }).click();
  await expect(page.getByRole('button', { name: 'Il tuo agente', exact: true }).first()).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.model-choice')).toHaveCount(18);
  await expect(page.getByRole('button', { name: 'Lumi, Perla', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.model-choice[aria-pressed="true"]')).toHaveCount(1);
  await expect(page.locator('.model-picture[src^="data:image/png"]')).toHaveCount(18);
  await page.getByRole('button', { name: 'Macchinette, Corallo' }).click();
  await expect.poll(() => state.saved).toEqual([{ family: 'macchinette', species: 'coral' }]);
  await expect(page.getByRole('button', { name: 'Macchinette, Corallo' })).toHaveAttribute('aria-pressed', 'true');
  await page.locator('.game-back').click();
  await expect(page.getByRole('button', { name: 'Aspetto Macchinette, Corallo' })).toBeVisible();
});

test('AgentTab_ChosenWithTheKeyboard_KeepsTheFocusOnTheChoice', async ({ page }) => {
  const state = await open(page, { model: { family: 'lumi', species: 'pearl' }, isModelChosen: true });
  await page.getByRole('button', { name: 'Il tuo agente', exact: true }).click();
  await page.getByRole('button', { name: /^Aspetto/ }).click();
  const bear = page.getByRole('button', { name: 'Germogli, Orso' });
  await bear.focus();
  const refreshed = page.waitForResponse(response => response.url().endsWith('/api/game'));
  await page.keyboard.press('Enter');
  await refreshed;
  await expect.poll(() => page.evaluate(() => window.__dbg.scene.getObjectByName('agent:p')?.userData.agent.species)).toBe('bear');
  expect(state.saved).toEqual([{ family: 'germoglio', species: 'bear' }]);
  await expect(bear).toBeFocused();
});

test('Onboarding_ARefreshFails_ThePickerComesBack', async ({ page }) => {
  const state = await open(page, { model: { family: 'lumi', species: 'pearl' }, isModelChosen: false });
  const sheet = page.getByRole('dialog', { name: 'Scegli il tuo agente' });
  await expect(sheet.locator('.model-choice')).toHaveCount(18);
  state.isDown = true;
  await page.evaluate(() => window.reconnect());
  await expect(sheet.locator('.model-choice')).toHaveCount(0);
  state.isDown = false;
  await page.evaluate(() => window.reconnect());
  await expect(sheet.locator('.model-choice')).toHaveCount(18);
});

test('Onboarding_AgentWithoutAChoice_OpensThePickerOnceAndContinueKeepsTheDefault', async ({ page }) => {
  const state = await open(page, { model: { family: 'germoglio', species: 'frog' }, isModelChosen: false });
  const sheet = page.getByRole('dialog', { name: 'Scegli il tuo agente' });
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Germogli, Rana' })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByRole('button', { name: 'Folletti, Brace' }).click();
  expect(state.saved).toEqual([]);
  await sheet.getByRole('button', { name: 'Continua' }).click();
  await expect.poll(() => state.saved).toEqual([{ family: 'cappelli', species: 'ember' }]);
  await expect(sheet).toBeHidden();
  await page.reload();
  await page.waitForSelector('.game-agent', { state: 'attached' });
  await expect(page.getByRole('dialog', { name: 'Scegli il tuo agente' })).toHaveCount(0);
});

test('Onboarding_Closed_IsNotAskedAgainAndSavesNothing', async ({ page }) => {
  const state = await open(page, { model: { family: 'macchinette', species: 'sky' }, isModelChosen: false });
  await page.getByRole('dialog', { name: 'Scegli il tuo agente' }).getByRole('button', { name: 'Chiudi' }).click();
  await page.reload();
  await page.waitForSelector('.game-agent', { state: 'attached' });
  await expect(page.getByRole('dialog', { name: 'Scegli il tuo agente' })).toHaveCount(0);
  expect(state.saved).toEqual([]);
});

test('Office_MixedFamilies_AreDrawnThroughTheCrowd', async ({ page }) => {
  await open(page, { model: { family: 'lumi', species: 'pearl' }, isModelChosen: true });
  await expect.poll(() => page.evaluate(() => window.__dbg.scene.children.filter(node => node.name.startsWith('agent:')).length)).toBe(3);
  // Every part of every agent is an instance in the crowd, and the rigs draw nothing themselves. What a moment puts in
  // a hand (a phone, a cup) is not a part.
  const { drawn, parts, own } = await page.evaluate(() => {
    const { scene } = window.__dbg, meshes = [];
    for (const agent of scene.children.filter(node => node.name.startsWith('agent:'))) {
      const props = Object.values(agent.userData.props);
      agent.traverse(node => { if (node.isMesh && !props.includes(node) && !props.includes(node.parent)) meshes.push(node); });
    }
    const crowd = scene.getObjectByName('creature-crowd').children.filter(mesh => mesh.visible);
    return { drawn: crowd.reduce((sum, mesh) => sum + mesh.count, 0), parts: meshes.length, own: meshes.filter(mesh => mesh.visible).length };
  });
  expect(parts).toBeGreaterThan(20);
  expect(drawn).toBe(parts);
  expect(own).toBe(0);
});
