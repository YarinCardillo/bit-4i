// The editor against the real server (project "editor"): what the person does by hand is
// saved, survives a reload, can be undone; spot comments reach the agent and the agent's answers
// and map changes come back live. Phone gestures run with real touch events.
import { test, expect } from '@playwright/test';
import { officeFurniture } from '../../src/shared/office.js';
import { TOUR_STOPS_ENABLED } from '../../src/shared/tour-flag.js';
import { installFakeFrames } from '../support/page-hooks.js';

const PICKABLE = ['plant', 'chair', 'desk', 'phoneBooth', 'coatStand', 'bin', 'extinguisher'];

async function serverMap(request) {
  return (await request.get('/api/map')).json();
}
async function serverEntry(request, id) {
  const { map } = await serverMap(request);
  return map.zones.flatMap((z) => z.blocks).find((b) => b.id === id) ?? null;
}
async function serverComments(request) {
  return (await request.get('/api/comments')).json();
}

test.beforeEach(async ({ request }) => {
  await request.post('/api/history/0/restore', { data: { author: 'claude' } });
  for (const c of await serverComments(request)) await request.delete(`/api/comments/${c.id}`);
});

const LOADING_LEAVES_MS = 60000;
// Longer than a toast lives (3.2 s): a save this slow used to leave the Annulla toast gone before the test looked for it.
const SAVE_LAG_MS = 4000;

async function openEditor(page, hour = '12:00', weather = 'clear') {
  // These tests read the scene and the interface, never pixels: frames update but are not drawn.
  await page.goto(`/?debug&draw=off&clock=2026-06-22T${hour}&weather=${weather}`);
  // Timed polling: the default polls on animation frames, which a test's fake clock holds back.
  await page.waitForFunction(() => window.__dbg?.editor, null, { polling: 100 });
  // The loading screen covers the map and holds the pointer until the first frame is on screen.
  // With fake frames the screen's drawing advances only on __step, so step while waiting.
  await expect.poll(() => page.evaluate(() => { window.__step?.(1); return document.querySelectorAll('.loading-screen').length; }),
    { timeout: LOADING_LEAVES_MS, intervals: [100] }).toBe(0);
  await expect(page.getByRole('status').filter({ hasText: 'Salvato' })).toBeVisible();
}

/** A mode of the bottom bar: Guarda, Modifica, Commenti. */
const modeTab = (page, name) => page.getByRole('button', { name, exact: true });

/** Unlocks editing: the map opens in Guarda, so a drag cannot move an object by mistake. */
async function startEditing(page) {
  await modeTab(page, 'Modifica').click();
}

/** Visible blocks a tap would pick, with their screen point: [{ id, kind, x, y }]. */
async function tappableBlocks(page, count = 2) {
  return page.evaluate(({ kinds, count }) => {
    const { viewer, editor } = window.__dbg;
    const out = [];
    for (const block of viewer.registry.byId.values()) {
      if (!kinds.includes(block.userData.kind)) continue;
      const centre = block.userData.localCenter.clone().applyQuaternion(block.quaternion).add(block.position);
      const s = viewer.toScreen(centre, 0);
      if (!s.visible || s.x < 80 || s.y < 120 || s.x > innerWidth - 80 || s.y > innerHeight - 160) continue;
      if (editor.pick(s.x, s.y) !== block.userData.id) continue;
      out.push({ id: block.userData.id, kind: block.userData.kind, x: s.x, y: s.y });
      if (out.length === count) break;
    }
    return out;
  }, { kinds: PICKABLE, count });
}

/** A screen point on the floor with no block under it. */
async function emptySpot(page) {
  return page.evaluate(() => {
    const { editor } = window.__dbg;
    for (let y = 200; y < innerHeight - 200; y += 23) {
      for (let x = 60; x < innerWidth - 60; x += 23) if (!editor.pick(x, y)) return { x, y };
    }
    return null;
  });
}

const selectedIds = (page) => page.evaluate(() => window.__dbg.editor.selection.ids);
const localEntry = (page, id) => page.evaluate((i) => window.__dbg.editor.store.entry(i), id);

/** A screen rectangle (client px) around the first pickable block, one corner on empty space, and the ids of the blocks whose centre falls inside it. */
async function boxAround(page) {
  return page.evaluate(({ kinds }) => {
    const { viewer, editor } = window.__dbg;
    const centres = [...viewer.registry.byId.values()]
      .filter((b) => !b.userData.isFloor && b.userData.kind !== 'wall')
      .map((b) => ({ id: b.userData.id, kind: b.userData.kind, ...viewer.toScreen(b.userData.localCenter.clone().applyQuaternion(b.quaternion).add(b.position), 0) }))
      .filter((c) => c.visible);
    const isClearOfTheBars = (c) => c.x > 120 && c.y > 140 && c.x < innerWidth - 120 && c.y < innerHeight - 180;
    for (const anchor of centres.filter((c) => kinds.includes(c.kind) && isClearOfTheBars(c))) {
      for (const half of [30, 60, 90]) {
        for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
          const from = { x: anchor.x + sx * half, y: anchor.y + sy * half };
          const to = { x: anchor.x - sx * half, y: anchor.y - sy * half };
          if (editor.pick(from.x, from.y)) continue;
          const inside = centres.filter((c) => Math.abs(c.x - anchor.x) < half && Math.abs(c.y - anchor.y) < half).map((c) => c.id);
          if (inside.length && inside.length < centres.length) return { from, to, inside };
        }
      }
    }
    return null;
  }, { kinds: PICKABLE });
}
async function boxDrag(page, { from, to }, keys = []) {
  for (const key of keys) await page.keyboard.down(key);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 10 });
  await page.mouse.up();
  for (const key of keys) await page.keyboard.up(key);
}

test.describe('desktop', () => {
  test('the map opens in Guarda: a drag on a block moves the map; Modifica unlocks editing', async ({ page }) => {
    // Frames run only on __step: after the drag the glide and the walking people hold still, so a block that is
    // pickable at one look is under the click at the next.
    await page.addInitScript(installFakeFrames);
    await openEditor(page);
    await expect(modeTab(page, 'Guarda')).toHaveAttribute('aria-pressed', 'true');
    const [block] = await tappableBlocks(page, 1);
    const before = await localEntry(page, block.id);
    const target = () => page.evaluate(() => window.__dbg.controls.target.toArray());
    const startTarget = await target();

    await page.mouse.move(block.x, block.y);
    await page.mouse.down();
    await page.mouse.move(block.x + 80, block.y + 30, { steps: 10 });
    await page.mouse.up();
    await expect.poll(() => page.evaluate(() => window.__step(1)).then(target)).not.toEqual(startTarget);
    await page.evaluate(() => window.__step(60 * 10)); // the glide has stopped
    expect((await localEntry(page, block.id)).pos).toEqual(before.pos);
    expect(await selectedIds(page)).toEqual([]);
    await expect(page.getByRole('button', { name: 'Aggiungi' })).toBeHidden();

    await startEditing(page);
    await expect(modeTab(page, 'Modifica')).toHaveAttribute('aria-pressed', 'true');
    await expect(modeTab(page, 'Guarda')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: 'Aggiungi' })).toBeVisible();
    const [again] = await tappableBlocks(page, 1);
    await page.mouse.click(again.x, again.y);
    expect(await selectedIds(page)).toEqual([again.id]);

    await page.keyboard.press('Escape');
    await modeTab(page, 'Guarda').click();
    await expect(page.getByRole('button', { name: 'Aggiungi' })).toBeHidden();
    const [last] = await tappableBlocks(page, 1);
    await page.mouse.click(last.x, last.y);
    expect(await selectedIds(page)).toEqual([]);
  });

  // Custom map parts may carry one material per face, so glass is read from the face the ray hit.
  for (const perFace of [false, true]) test(`a click on glass in front of a block picks the block; glass alone is picked itself${perFace ? ' (one material per face)' : ''}`, async ({ page }) => {
    await openEditor(page);
    const [block] = await tappableBlocks(page, 1);
    // A see-through copy of the block, nearer the camera: what a glass wall or booth does in front of it.
    const picks = await page.evaluate(({ id, x, y, perFace }) => {
      const { viewer, editor } = window.__dbg;
      const block = viewer.registry.byId.get(id);
      const glass = block.clone();
      glass.userData = { ...block.userData, id: 'glass-test' };
      glass.traverse((m) => {
        if (!m.isMesh) return;
        m.material = m.material.clone();
        m.material.transparent = true;
        m.material.opacity = 0.3;
        if (perFace) {
          // Face group 1 is glass and slot 0 is opaque, so only the hit face's material says glass.
          const opaque = m.material.clone();
          opaque.transparent = false;
          opaque.opacity = 1;
          m.material = [opaque, m.material];
          m.geometry = m.geometry.clone();
          m.geometry.clearGroups();
          m.geometry.addGroup(0, Infinity, 1);
        }
      });
      glass.position.add(viewer.rig.camera.position.clone().sub(block.position).normalize().multiplyScalar(0.5));
      viewer.registry.worldGroup.add(glass);
      glass.updateMatrixWorld(true);
      const through = editor.pick(x, y);
      block.visible = false;
      const alone = editor.pick(x, y);
      return { through, alone };
    }, { ...block, perFace });
    expect(picks).toEqual({ through: block.id, alone: 'glass-test' });
  });

  test('a cut-out leaf (transparent flag, full opacity) in front of a block is picked itself, not passed through', async ({ page }) => {
    await openEditor(page);
    const [block] = await tappableBlocks(page, 1);
    // Organic foliage carries transparent: true for its alpha cut-out, but nothing shows through it.
    const picked = await page.evaluate(({ id, x, y }) => {
      const { viewer, editor } = window.__dbg;
      const block = viewer.registry.byId.get(id);
      const leaf = block.clone();
      leaf.userData = { ...block.userData, id: 'leaf-test' };
      leaf.traverse((m) => {
        if (!m.isMesh) return;
        m.material = m.material.clone();
        m.material.transparent = true;
        m.material.opacity = 1;
      });
      leaf.position.add(viewer.rig.camera.position.clone().sub(block.position).normalize().multiplyScalar(0.5));
      viewer.registry.worldGroup.add(leaf);
      leaf.updateMatrixWorld(true);
      return editor.pick(x, y);
    }, block);
    expect(picked).toBe('leaf-test');
  });

  test('every parquet and stone floor shows its texture at one size in metres, whatever the size of the floor', async ({ page }) => {
    await openEditor(page);
    const densities = await page.evaluate(() => {
      const out = {};
      for (const block of window.__dbg.viewer.registry.byId.values()) {
        block.traverse((mesh) => {
          const map = mesh.material?.map;
          // Floors are box parts, whose uv count tiles in metres; foliage and organic models map their own uv.
          if (!mesh.isMesh || !map || map.wrapS !== 1000 || mesh.geometry.type !== 'BoxGeometry') return;
          // Texture tiles per metre across the top face (+y, vertices 8-11, u along x).
          const uv = mesh.geometry.attributes.uv;
          const span = Math.max(...[8, 9, 10, 11].map((i) => uv.getX(i))) - Math.min(...[8, 9, 10, 11].map((i) => uv.getX(i)));
          (out[map.uuid] ??= []).push(Math.round((span * map.repeat.x / mesh.scale.x) * 1000) / 1000);
        });
      }
      return Object.values(out).filter((perTexture) => perTexture.length > 1);
    });
    expect(densities.length).toBeGreaterThan(0);
    for (const perTexture of densities) expect(new Set(perTexture).size).toBe(1);
  });

  test('a click selects a block, a drag moves it, the move is saved and undone', async ({ page, request }) => {
    await openEditor(page);
    await startEditing(page);
    const [block] = await tappableBlocks(page, 1);
    const before = await serverEntry(request, block.id);

    await page.mouse.click(block.x, block.y);
    expect(await selectedIds(page)).toEqual([block.id]);
    await expect(page.locator('.selection-name')).toHaveText(before.label);

    await page.mouse.move(block.x, block.y);
    await page.mouse.down();
    await page.mouse.move(block.x + 60, block.y + 10, { steps: 6 });
    await page.mouse.move(block.x + 120, block.y + 20, { steps: 6 });
    await page.mouse.up();

    const moved = await localEntry(page, block.id);
    expect(moved.pos).not.toEqual(before.pos);
    expect(moved.pos[1]).toBe(before.pos[1]); // stays on its floor
    await expect.poll(async () => (await serverEntry(request, block.id)).pos).toEqual(moved.pos);

    // The move survives a reload.
    await openEditor(page);
    expect((await localEntry(page, block.id)).pos).toEqual(moved.pos);
    await startEditing(page);

    // Undo is per session: make a fresh edit and undo it with the keyboard.
    await page.evaluate((i) => window.__dbg.editor.selection.set([i]), block.id);
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => (await serverEntry(request, block.id)).pos[0]).toBeCloseTo(moved.pos[0] + 0.05, 4);
    await page.keyboard.press('Control+z');
    await expect.poll(async () => (await serverEntry(request, block.id)).pos).toEqual(moved.pos);
  });

  test('add from the catalogue, edit a property, delete and take it back', async ({ page, request }) => {
    await openEditor(page);
    const count = async () => (await serverMap(request)).map.zones.flatMap((z) => z.blocks).filter((b) => b.kind === 'plant').length;
    const plantsBefore = await count();

    await startEditing(page);
    await page.getByRole('button', { name: 'Aggiungi' }).click();
    await page.locator('.catalogue-card[data-kind="plant"]').click();
    await expect.poll(count).toBe(plantsBefore + 1);
    const [id] = await selectedIds(page);
    expect(id).toMatch(/^plant-/);

    await page.getByRole('button', { name: 'Proprietà' }).click();
    const name = page.getByRole('textbox', { name: 'Nome' });
    await name.fill('Pianta vicino alla finestra');
    await name.press('Enter');
    await expect.poll(async () => (await serverEntry(request, id))?.label).toBe('Pianta vicino alla finestra');
    await page.getByRole('switch', { name: 'Alta' }).uncheck();
    await expect.poll(async () => (await serverEntry(request, id))?.isTall).toBe(false);

    // The save lags longer than the toast lives: the undo is taken while the toast is on screen, not after the server has answered.
    await page.route('**/api/map/ops', async (route) => { await new Promise((r) => setTimeout(r, SAVE_LAG_MS)); await route.continue(); });
    await page.getByRole('dialog').getByRole('button', { name: 'Elimina' }).click();
    await expect.poll(() => localEntry(page, id)).toBeNull();
    await page.locator('.toast').getByRole('button', { name: 'Annulla' }).click();
    await expect.poll(async () => (await serverEntry(request, id))?.label).toBe('Pianta vicino alla finestra');
  });

  test('a model of the catalogue is placed by its name, changed and cleared in the inspector', async ({ page, request }) => {
    await openEditor(page);
    await startEditing(page);
    await page.getByRole('button', { name: 'Aggiungi' }).click();
    await page.locator('.catalogue-card[data-model="sofa"]').click();
    await expect.poll(async () => (await selectedIds(page)).length).toBe(1);
    const [id] = await selectedIds(page);
    await expect.poll(async () => (await serverEntry(request, id))?.model).toBe('sofa');
    expect((await serverEntry(request, id)).parts.length).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Proprietà' }).click();
    const model = page.getByRole('combobox', { name: 'Modello' });
    await expect(model).toHaveValue('sofa');
    await model.selectOption('fridge');
    await expect.poll(async () => (await serverEntry(request, id))?.model).toBe('fridge');
    await model.selectOption('');
    await expect.poll(async () => (await serverEntry(request, id))?.model).toBeUndefined();
    await page.getByRole('dialog').getByRole('button', { name: 'Elimina' }).click();
    await expect.poll(async () => (await serverEntry(request, id)) ?? null).toBeNull();
  });

  test('the office\'s own models are in the catalogue, at their own size', async ({ page, request }) => {
    const { office } = await serverMap(request), [own] = officeFurniture(office);
    await openEditor(page);
    await startEditing(page);
    await page.getByRole('button', { name: 'Aggiungi' }).click();
    await page.locator(`.catalogue-card[data-model="${own}"]`).click();
    await expect.poll(async () => (await selectedIds(page)).length).toBe(1);
    const [id] = await selectedIds(page);
    await expect.poll(async () => (await serverEntry(request, id))?.model).toBe(own);
    const { parts: [{ size }] } = await serverEntry(request, id);
    const drawn = await page.evaluate(block => window.__dbg.viewer.registry.byId.get(block).userData.localSize.toArray(), id);
    for (const [i, metres] of size.entries()) expect(drawn[i]).toBeCloseTo(metres, 3);
    await page.getByRole('button', { name: 'Proprietà' }).click();
    await expect(page.getByRole('combobox', { name: 'Modello' })).toHaveValue(own);
    await page.getByRole('dialog').getByRole('button', { name: 'Elimina' }).click();
    await expect.poll(async () => (await serverEntry(request, id)) ?? null).toBeNull();
  });

  test('a spot comment reaches the agent, its reply comes back live, then it is resolved', async ({ page, request }) => {
    await openEditor(page);
    const spot = await emptySpot(page);
    await modeTab(page, 'Commenti').click();
    await page.mouse.click(spot.x, spot.y);
    const name = page.getByRole('textbox', { name: 'Il tuo nome' });
    await expect(name).toBeVisible();
    await name.fill('Team/1');
    const comment = page.getByRole('textbox', { name: 'Commento' });
    await comment.fill('Add a phone booth');
    const save = page.getByRole('button', { name: 'Salva commento' });
    await save.click();
    await expect(page.locator('.toast')).toContainText('40');
    await expect(comment).toHaveValue('Add a phone booth');
    await name.fill('  Team 1  ');
    await save.click();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    const [saved] = await serverComments(request);
    expect(saved).toMatchObject({ role: 'human', author: 'Team 1', text: 'Add a phone booth', status: 'open' });
    expect(saved.pos).toHaveLength(3);

    // The agent answers through the API; the pin and the bar's dot update without a reload.
    await request.post(`/api/comments/${saved.id}/replies`, { data: { role: 'assistant', text: 'Added' } });
    await expect(page.locator('.comment-pin.is-assistant')).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Commenti, Assistente ha risposto' })).toBeVisible();
    await page.reload();
    await page.locator('.comment-pin').click();
    await expect(page.locator('.message-meta')).toHaveText([/^Team 1,/, /^Assistente,/]);
    await expect(name).toHaveCount(0);
    await page.getByRole('textbox', { name: 'Risposta' }).fill('Thanks');
    await page.getByRole('button', { name: 'Invia risposta' }).click();
    await expect(page.locator('.message-meta')).toHaveText([/^Team 1,/, /^Assistente,/, /^Team 1,/]);
    await expect(page.locator('.comment-pin.is-assistant')).toHaveCount(0);
    await page.getByRole('dialog').getByRole('button', { name: 'Risolvi' }).click();
    await expect.poll(async () => (await serverComments(request))[0].status).toBe('resolved');
    await expect(page.locator('.comment-pin')).toHaveCount(0);
    await expect(page.locator('.turn-dot:visible')).toHaveCount(0);
  });

  test('a first reply asks for a name and shows the model in the list and thread', async ({ page, request }) => {
    const response = await request.post('/api/comments', { data: { author: 'Team 2', text: 'Check', pos: [0, 0, 0] } });
    const { id } = await response.json();
    await request.post(`/api/comments/${id}/replies`, { data: { role: 'assistant', author: 'Model-1', text: 'Ready' } });
    await openEditor(page);
    await page.getByRole('button', { name: /^Commenti/ }).click();
    await page.getByRole('button', { name: 'Elenco commenti' }).click();
    const row = page.locator('.comment-row');
    await expect(row).toContainText('Team 2');
    await expect(row).toContainText('Model-1');
    await row.click();
    await expect(page.locator('.message.is-assistant .message-meta')).toContainText('Model-1');
    await page.getByRole('textbox', { name: 'Il tuo nome' }).fill('Team 3');
    await page.getByRole('textbox', { name: 'Risposta' }).fill('Thanks');
    await page.getByRole('button', { name: 'Invia risposta' }).click();
    await expect(page.locator('.message-meta')).toHaveText([/^Team 2,/, /^Model-1,/, /^Team 3,/]);
    await expect(page.getByRole('textbox', { name: 'Il tuo nome' })).toHaveCount(0);
  });

  test("the agent's map change shows up live", async ({ page, request }) => {
    await openEditor(page);
    const [block] = await tappableBlocks(page, 1);
    const entry = await serverEntry(request, block.id);
    const pos = [entry.pos[0] + 1, entry.pos[1], entry.pos[2]];
    await request.post('/api/map/ops', { data: { author: 'claude', ops: [{ op: 'update', id: block.id, set: { pos } }] } });
    await expect.poll(() => page.evaluate((i) => window.__dbg.viewer.registry.byId.get(i).position.toArray(), block.id)).toEqual(pos);
    await expect(page.locator('.toast')).toContainText('Claude ha cambiato 1 oggetto');
  });

  test('Proprietà follows the selection: a click on another object shows its own, Shift + click the group', async ({ page }) => {
    await openEditor(page);
    await startEditing(page);
    // left of the side panel, so a click reaches the map
    const [a, b] = (await tappableBlocks(page, 12)).filter((t) => t.x < 1440 - 440);
    await page.mouse.click(a.x, a.y);
    await page.getByRole('button', { name: 'Proprietà' }).click();
    const panel = page.locator('[data-sheet="inspector"]');
    await expect(panel).toHaveAttribute('data-entry', a.id);

    await page.mouse.click(b.x, b.y);
    await expect(panel).toHaveAttribute('data-entry', b.id);
    await expect(panel.getByRole('heading')).toHaveText((await localEntry(page, b.id)).label);

    await page.keyboard.down('Shift');
    await page.mouse.click(a.x, a.y);
    await page.keyboard.up('Shift');
    await expect(panel.getByRole('heading')).toHaveText('2 oggetti');
  });

  test('Proprietà of a group: values side by side, a value for all moves every one, a cell changes only its own', async ({ page, request }) => {
    await openEditor(page);
    await startEditing(page);
    const ids = await page.evaluate(() => [...window.__dbg.viewer.registry.byId.values()].filter((b) => b.userData.kind === 'desk').slice(0, 3).map((b) => b.userData.id));
    await page.evaluate((list) => window.__dbg.editor.selection.set(list), ids);
    await page.getByRole('button', { name: 'Proprietà' }).click();
    const panel = page.getByRole('dialog');
    await expect(panel.getByRole('heading')).toHaveText('3 oggetti');
    const cell = (id, key) => panel.locator(`input[data-id="${id}"][data-key="${key}"]`);
    const entries = () => Promise.all(ids.map((id) => serverEntry(request, id)));
    const before = await entries();
    for (const [i, e] of before.entries()) {
      await expect(cell(ids[i], 'x')).toHaveValue(e.pos[0].toFixed(2));
      await expect(cell(ids[i], 'w')).toHaveValue((e.w ?? 1.55).toFixed(2)); // 1.55: the desk's default width
    }

    // x of all three by +0.5 at once
    const allX = panel.getByRole('textbox', { name: 'Est / Ovest (x), tutti' });
    await allX.fill('0.5');
    await allX.press('Enter');
    await expect.poll(async () => (await entries()).map((e) => e.pos[0])).toEqual(before.map((e) => Number((e.pos[0] + 0.5).toFixed(4))));
    await expect(allX).toHaveValue('0.00');
    for (const [i, e] of before.entries()) await expect(cell(ids[i], 'x')).toHaveValue((e.pos[0] + 0.5).toFixed(2));

    // one cell: only that desk changes
    await cell(ids[1], 'z').fill('3.25');
    await cell(ids[1], 'z').press('Enter');
    await expect.poll(async () => (await serverEntry(request, ids[1])).pos[2]).toBe(3.25);
    const after = await entries();
    expect(after[0].pos[2]).toBe(before[0].pos[2]);
    expect(after[2].pos[2]).toBe(before[2].pos[2]);
  });

  test('the save state is a small icon in the top right corner, with no words on the map', async ({ page }) => {
    await openEditor(page);
    const status = page.getByRole('status');
    const box = await status.boundingBox();
    expect(Math.max(box.width, box.height)).toBeLessThanOrEqual(44);
    expect(box.x + box.width).toBeGreaterThan(1440 - 80);
    expect(box.y).toBeLessThan(80);
    await expect(status).toHaveAttribute('title', 'Salvato');
  });

  test('moving or turning a phone booth brings along who is inside it; the booth next to it stays', async ({ page, request }) => {
    const { map } = await serverMap(request), zone = map.zones.find((z) => z.blocks.some((b) => b.kind === 'phoneBooth'));
    const [{ id: BOOTH, pos: [x, , z] }, { id: NEXT }] = zone.blocks.filter((b) => b.kind === 'phoneBooth');
    const inside = [
      { id: 'test-stool', kind: 'custom', model: 'stool', label: 'Test stool', pos: [x, 0, z - 0.1], rot: 0 },
      { id: 'test-laptop', kind: 'laptop', label: 'Test laptop', pos: [x + 0.1, 0.9, z + 0.25], rot: 180 },
      { id: 'test-caller', kind: 'person', label: 'Test caller', pos: [x - 0.1, 0, z - 0.1], rot: 0, seated: true }
    ];
    expect((await request.post('/api/map/ops', { data: { author: 'claude', ops: inside.map((entry) => ({ op: 'add', zone: zone.name, entry })) } })).ok()).toBe(true);
    const INSIDE = inside.map(({ id }) => id);
    const entries = async () => Object.fromEntries(await Promise.all([BOOTH, NEXT, ...INSIDE].map(async (id) => [id, await serverEntry(request, id)])));
    await openEditor(page);
    await startEditing(page);
    const before = await entries();
    await page.evaluate((id) => window.__dbg.editor.selection.set([id]), BOOTH);

    await page.keyboard.press('Shift+ArrowRight');
    await expect.poll(async () => (await serverEntry(request, BOOTH)).pos[0]).toBeCloseTo(before[BOOTH].pos[0] + 0.5, 4);
    for (const id of INSIDE) expect((await serverEntry(request, id)).pos[0]).toBeCloseTo(before[id].pos[0] + 0.5, 4);
    expect((await serverEntry(request, NEXT)).pos).toEqual(before[NEXT].pos);

    await page.keyboard.press('KeyR');
    const deg = (d) => ((d % 360) + 360) % 360;
    await expect.poll(async () => deg((await serverEntry(request, BOOTH)).rot)).toBe(deg(before[BOOTH].rot + 90));
    const turned = await entries();
    [before[BOOTH].pos[0] + 0.5, before[BOOTH].pos[1], before[BOOTH].pos[2]].forEach((v, i) => expect(turned[BOOTH].pos[i]).toBeCloseTo(v, 4));
    for (const id of INSIDE) {
      // a quarter turn about the booth: (dx, dz) becomes (dz, -dx)
      const dx = before[id].pos[0] - before[BOOTH].pos[0];
      const dz = before[id].pos[2] - before[BOOTH].pos[2];
      expect(turned[id].pos[0]).toBeCloseTo(turned[BOOTH].pos[0] + dz, 4);
      expect(turned[id].pos[2]).toBeCloseTo(turned[BOOTH].pos[2] - dx, 4);
      expect(deg(turned[id].rot)).toBe(deg(before[id].rot + 90));
    }
    expect(turned[NEXT]).toEqual(before[NEXT]);
  });

  test('a left drag on the floor pans the map, Shift + drag keeps the fixed angle', async ({ page }) => {
    await openEditor(page);
    const spot = await emptySpot(page);
    const view = () => page.evaluate(() => {
      const { controls, activeCamera } = window.__dbg;
      const offset = activeCamera.position.clone().sub(controls.target);
      return { target: controls.target.toArray(), azimuth: Math.atan2(offset.x, offset.z) };
    });
    const drag = async (dx, dy) => {
      await page.mouse.move(spot.x, spot.y);
      await page.mouse.down();
      await page.mouse.move(spot.x + dx, spot.y + dy, { steps: 12 });
      await page.mouse.up();
    };

    const start = await view();
    await drag(-80, -60);
    await expect.poll(async () => (await view()).target).not.toEqual(start.target);
    expect((await view()).azimuth).toBeCloseTo(start.azimuth, 3);
    expect(await selectedIds(page)).toEqual([]);

    const panned = await view();
    await page.keyboard.down('Shift');
    await drag(120, 0);
    await page.keyboard.up('Shift');
    expect((await view()).azimuth).toBeCloseTo(panned.azimuth, 5);
  });

  const cameraTarget = (page) => page.evaluate(() => window.__dbg.controls.target.toArray());

  test('in Modifica a drag on empty space draws a rectangle that selects exactly the blocks inside; nothing moves, the camera stays', async ({ page, request }) => {
    await openEditor(page);
    await startEditing(page);
    const box = await boxAround(page);
    expect(box).not.toBeNull();
    const before = (await serverMap(request)).map;
    const view = await cameraTarget(page);
    await boxDrag(page, box);
    expect([...(await selectedIds(page))].sort()).toEqual([...box.inside].sort());
    expect((await serverMap(request)).map).toEqual(before);
    expect(await cameraTarget(page)).toEqual(view);
    // Alt + drag does the same.
    await page.keyboard.press('Escape');
    await boxDrag(page, box, ['Alt']);
    expect([...(await selectedIds(page))].sort()).toEqual([...box.inside].sort());
  });

  test('Shift + drag adds the rectangle to the selection', async ({ page }) => {
    await openEditor(page);
    await startEditing(page);
    const [first] = await tappableBlocks(page, 1);
    await page.mouse.click(first.x, first.y);
    const box = await boxAround(page);
    expect(box).not.toBeNull();
    await boxDrag(page, box, ['Shift']);
    expect([...(await selectedIds(page))].sort()).toEqual([...new Set([first.id, ...box.inside])].sort());
  });

  test('in Modifica the map pans with the middle button, Space + drag and WASD; none selects or moves a block', async ({ page, request }) => {
    await openEditor(page);
    await startEditing(page);
    const spot = await emptySpot(page);
    const before = (await serverMap(request)).map;
    const drag = async (button) => {
      const start = await cameraTarget(page);
      await page.mouse.move(spot.x, spot.y);
      await page.mouse.down({ button });
      await page.mouse.move(spot.x - 80, spot.y - 60, { steps: 12 });
      await expect(page.locator('.box-select')).toHaveCount(0);
      await page.mouse.up({ button });
      expect(await cameraTarget(page)).not.toEqual(start);
    };
    await drag('middle');
    await page.keyboard.down('Space');
    await drag('left');
    await page.keyboard.up('Space');
    const start = await cameraTarget(page);
    await page.keyboard.down('KeyD');
    await expect.poll(() => cameraTarget(page)).not.toEqual(start);
    await page.keyboard.up('KeyD');
    expect(await selectedIds(page)).toEqual([]);
    expect((await serverMap(request)).map).toEqual(before);
  });

  test('pressing C during a box drag cancels it: nothing is selected in Commenti', async ({ page }) => {
    await openEditor(page);
    await startEditing(page);
    const box = await boxAround(page);
    await page.mouse.move(box.from.x, box.from.y);
    await page.mouse.down();
    await page.mouse.move(box.to.x, box.to.y, { steps: 10 });
    await expect(page.locator('.box-select')).toHaveCount(1);
    await page.keyboard.press('KeyC');
    await expect(modeTab(page, 'Commenti')).toHaveAttribute('aria-pressed', 'true');
    await page.mouse.up();
    expect(await selectedIds(page)).toEqual([]);
    await expect(page.locator('.box-select')).toHaveCount(0);
  });

  test('walls are always low: Vista has no wall choice, and a view saved with tall walls opens low', async ({ page }) => {
    await page.addInitScript(() => {
      if (!sessionStorage.getItem('seeded')) {
        localStorage.setItem('bit-4i.view', JSON.stringify({ wallMode: 'high' }));
        sessionStorage.setItem('seeded', '1');
      }
    });
    await page.route('**/api/weather', (route) => route.fulfill({ json: { cloudiness: 0 } }));
    await page.clock.install({ time: new Date('2026-06-22T10:00Z') });
    await page.goto('/');
    await page.getByRole('button', { name: 'Vista' }).click();
    await expect(page.getByRole('radio', { name: 'Notte' })).toBeVisible();
    await expect(page.getByRole('radiogroup', { name: 'Pareti' })).toHaveCount(0);
    await expect(page.getByText('Pareti', { exact: true })).toHaveCount(0);

    // Any change saves the view: the walls it saves are low. The save is debounced on a page timer: hold the page
    // clock so the timer cannot fire early or late on a slow runner, then fast-forward it past the debounce (500 ms) ourselves.
    await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 10000);
    await page.getByRole('radio', { name: 'Notte' }).click();
    await page.clock.fastForward(1000);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('bit-4i.view')).isNight)).toBe(true);
    expect(await page.evaluate(() => JSON.parse(localStorage.getItem('bit-4i.view')).wallMode)).toBe('low');
  });

});

/** Screen position (css px) of a floor point fixed at the first call (the view centre), and one art pixel in css px. */
const markScreen = (page) => page.evaluate(() => {
  const { activeCamera: camera, controls, pixelsPerMetre } = window.__dbg;
  window.__mark ??= controls.target.clone();
  camera.updateMatrixWorld();
  const p = window.__mark.clone().project(camera);
  return { x: ((p.x + 1) / 2) * innerWidth, y: ((1 - p.y) / 2) * innerHeight, artPixel: innerWidth / ((camera.right - camera.left) * pixelsPerMetre) };
});

test('the mouse drags the map 1:1 too', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-06-22T10:00Z'));
  await openEditor(page);
  const spot = await emptySpot(page);
  const before = await markScreen(page);
  await page.mouse.move(spot.x, spot.y);
  await page.mouse.down();
  await page.mouse.move(spot.x + 150, spot.y + 70, { steps: 10 });
  const after = await markScreen(page);
  await page.mouse.up();
  expect(Math.abs(after.x - before.x - 150)).toBeLessThanOrEqual(before.artPixel);
  expect(Math.abs(after.y - before.y - 70)).toBeLessThanOrEqual(before.artPixel);
});

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 });

  async function touch(page) {
    const cdp = await page.context().newCDPSession(page);
    const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
    return {
      async tap(x, y) { await send('touchStart', [[x, y]]); await send('touchEnd', []); },
      down: (x, y) => send('touchStart', [[x, y]]),
      move: (x, y) => send('touchMove', [[x, y]]),
      up: () => send('touchEnd', []),
      async drag(x, y, dx, dy, steps = 12) {
        await send('touchStart', [[x, y]]);
        for (let i = 1; i <= steps; i++) await send('touchMove', [[x + (dx * i) / steps, y + (dy * i) / steps]]);
        await send('touchEnd', []);
      }
    };
  }

  test('tap selects, long press adds to the selection, a drag on a selected block moves it', async ({ page, request }) => {
    await openEditor(page);
    await startEditing(page);
    const finger = await touch(page);
    const [a, b] = await tappableBlocks(page, 2);

    await finger.tap(a.x, a.y);
    await expect.poll(() => selectedIds(page)).toEqual([a.id]);
    // Page time is driven by the test around the press and the drag: on a slow runner a long frame
    // could fire the 450 ms long-press timer too late (press seen as a tap) or too early (drag seen as a press).
    await page.clock.install();
    // The installed clock keeps running in real time: a slow runner can spend over a second between
    // reading the page time and pausing, so pause far enough ahead (no timer is armed in between).
    const freeze = async () => page.clock.pauseAt(await page.evaluate(() => Date.now()) + 10000);
    await freeze();
    await finger.down(b.x, b.y);
    await page.clock.runFor(650);
    await finger.up();
    await page.clock.resume();
    await expect.poll(() => selectedIds(page)).toEqual([a.id, b.id]);
    await expect(page.locator('.selection-name')).toHaveText('2 oggetti');

    const before = await serverEntry(request, a.id);
    await freeze();
    await finger.drag(a.x, a.y, 50, 30);
    await page.clock.resume();
    const moved = await localEntry(page, a.id);
    expect(moved.pos, `selection after the drag: ${await selectedIds(page)}`).not.toEqual(before.pos);
    await expect.poll(async () => (await serverEntry(request, a.id)).pos).toEqual(moved.pos);
  });

  test('in Modifica one finger on empty space draws the rectangle and selects the blocks inside; nothing moves', async ({ page, request }) => {
    await openEditor(page);
    await startEditing(page);
    const finger = await touch(page);
    const box = await boxAround(page);
    expect(box).not.toBeNull();
    const before = (await serverMap(request)).map;
    const view = await page.evaluate(() => window.__dbg.controls.target.toArray());
    await finger.drag(box.from.x, box.from.y, box.to.x - box.from.x, box.to.y - box.from.y);
    await expect.poll(() => selectedIds(page).then((ids) => [...ids].sort())).toEqual([...box.inside].sort());
    expect((await serverMap(request)).map).toEqual(before);
    expect(await page.evaluate(() => window.__dbg.controls.target.toArray())).toEqual(view);
  });

  test('in Modifica two fingers pan the map and select nothing', async ({ page }) => {
    await page.goto('/?debug&draw=off&clock=2026-06-22T12:00&weather=clear');
    await page.waitForFunction(() => window.__dbg?.editor);
    await startEditing(page);
    const cdp = await page.context().newCDPSession(page);
    const send = (type, points) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
    const spot = await emptySpot(page);
    const view = () => page.evaluate(() => {
      const { controls, activeCamera } = window.__dbg;
      const offset = activeCamera.position.clone().sub(controls.target);
      return { target: controls.target.toArray(), distance: offset.length(), azimuth: Math.atan2(offset.x, offset.z) };
    });
    const start = await view();
    await send('touchStart', [[spot.x, spot.y], [spot.x + 60, spot.y]]);
    for (let i = 1; i <= 12; i++) await send('touchMove', [[spot.x - 7 * i, spot.y - 5 * i], [spot.x + 60 - 7 * i, spot.y - 5 * i]]);
    await send('touchEnd', []);
    await expect.poll(async () => (await view()).target).not.toEqual(start.target);
    const end = await view();
    expect(end.azimuth).toBeCloseTo(start.azimuth, 3);
    expect(end.distance).toBeCloseTo(start.distance, 3);
    expect(await selectedIds(page)).toEqual([]);
    await expect(page.locator('.box-select')).toHaveCount(0);
  });

  test('one finger on the floor pans the map and does not select', async ({ page }) => {
    await openEditor(page);
    const finger = await touch(page);
    const spot = await emptySpot(page);
    const target = () => page.evaluate(() => window.__dbg.controls.target.toArray());
    const before = await target();
    await finger.drag(spot.x, spot.y, -80, -60);
    await expect.poll(target).not.toEqual(before);
    expect(await selectedIds(page)).toEqual([]);
  });

  test('one finger drags the map 1:1: the point under it stays within an art pixel', async ({ page }) => {
    await page.clock.install({ time: new Date('2026-06-22T10:00Z') });
    await openEditor(page);
    const finger = await touch(page);
    const spot = await emptySpot(page);
    const before = await markScreen(page);
    // Time stands still during the drag: a long frame on a slow runner must not let
    // the long-press timer fire before the first move.
    await page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
    // Chromium can acknowledge a touch move before delivering its pointermove to the canvas.
    await page.evaluate(() => {
      window.addEventListener('pointermove', (e) => { window.__finger = [e.clientX, e.clientY]; });
    });
    await finger.down(spot.x, spot.y);
    for (let i = 1; i <= 10; i++) await finger.move(spot.x - 12 * i, spot.y - 9 * i);
    await expect.poll(() => page.evaluate(() => window.__finger)).toEqual([spot.x - 120, spot.y - 90]);
    const after = await markScreen(page);
    await finger.up();
    await page.clock.resume();
    expect(Math.abs(after.x - before.x + 120)).toBeLessThanOrEqual(before.artPixel);
    expect(Math.abs(after.y - before.y + 90)).toBeLessThanOrEqual(before.artPixel);
  });

  test('after a fast swipe the map glides a little and then stops', async ({ page }) => {
    // Frames run only on __step, with simulated time: the result does not depend on runner speed.
    await page.addInitScript(installFakeFrames);
    // The glide reads event.timeStamp (real time). Give the pointer events the simulated clock, before
    // the canvas sees them, so the swipe speed does not depend on how fast the runner delivers them.
    await page.addInitScript(() => {
      for (const type of ['pointerdown', 'pointermove', 'pointerup']) {
        window.addEventListener(type, (e) => Object.defineProperty(e, 'timeStamp', { value: performance.now() }), true);
      }
      window.__moves = 0;
      window.addEventListener('pointermove', () => { window.__moves++; }, true);
    });
    await openEditor(page);
    await page.evaluate(() => window.__step(2));
    const finger = await touch(page);
    const spot = await emptySpot(page);
    const target = () => page.evaluate(() => window.__dbg.controls.target.toArray());
    // Metres between two targets; the frames add float noise, so "still" means under a micrometre.
    const apart = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
    const NOTICEABLE = 0.01, STILL = 1e-6;
    await finger.down(spot.x, spot.y);
    // One frame (16.7 ms) per move: a 12 px step per frame is a fast swipe.
    for (let i = 1; i <= 10; i++) {
      await page.evaluate(() => window.__step(1));
      await finger.move(spot.x - 12 * i, spot.y);
      // The move must be delivered before the clock advances again.
      await expect.poll(() => page.evaluate(() => window.__moves)).toBe(i);
    }
    await page.evaluate(() => window.addEventListener('pointerup', () => { window.__lifted = true; }));
    await finger.up();
    // Chromium can acknowledge a touch before delivering its pointer event; no frame has run yet.
    await expect.poll(() => page.evaluate(() => window.__lifted)).toBe(true);
    const lifted = await target();
    await page.evaluate(() => window.__step(6));
    const gliding = await target();
    expect(apart(gliding, lifted)).toBeGreaterThan(NOTICEABLE);
    await page.evaluate(() => window.__step(60 * 5));
    const stopped = await target();
    expect(apart(stopped, gliding)).toBeGreaterThan(NOTICEABLE);
    await page.evaluate(() => window.__step(60 * 5));
    expect(apart(await target(), stopped)).toBeLessThan(STILL);
  });

  test('the tour card stays above the tour pins', async ({ page }) => {
    test.skip(!TOUR_STOPS_ENABLED, 'the tour stops are hidden');
    await openEditor(page);
    await page.evaluate(() => {
      const { viewer } = window.__dbg;
      viewer.setPinsVisible(true);
      viewer.tour.focusStop(0);
    });
    await expect(page.locator('.info-card')).toBeVisible();
    // Put a pin right under the card's centre (synchronously, before the next frame moves it back).
    const isCardOnTop = await page.evaluate(() => {
      const card = document.querySelector('.info-card').getBoundingClientRect();
      const x = card.left + card.width / 2;
      const y = card.top + card.height / 2;
      const pin = document.querySelector('.tour-pin');
      pin.hidden = false;
      pin.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
      return Boolean(document.elementFromPoint(x, y)?.closest('.info-card'));
    });
    expect(isCardOnTop).toBe(true);
  });

  test('the bars fit the screen and every button is at least 44 points', async ({ page }) => {
    await openEditor(page);
    const checkButtons = async () => {
      // The bars slide and fade after a mode change; a slow runner is still mid-slide after a fixed wait.
      await page.evaluate(() => new Promise(requestAnimationFrame));
      await page.evaluate(() => Promise.all(document.getAnimations().map((animation) => animation.finished)));
      for (const button of await page.locator('.top-bar button:visible, .bottom-bar button:visible').all()) {
        const box = await button.boundingBox();
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(390);
        expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      }
    };
    await startEditing(page);
    await checkButtons();
    await modeTab(page, 'Commenti').click();
    await checkButtons();
    await modeTab(page, 'Modifica').click();
    await page.evaluate(() => {
      const id = [...window.__dbg.viewer.registry.byId.values()].find((b) => b.userData.kind === 'desk').userData.id;
      window.__dbg.editor.selection.set([id]);
    });
    await checkButtons();
  });
});

function lightReading(page) {
  return page.evaluate(() => {
    const { scene: { children, background }, viewer } = window.__dbg;
    const sun = children.find((light) => light.isDirectionalLight);
    return { sky: background.getHexString(), sun: sun.intensity, color: sun.color.getHexString(),
      ambient: children.find((light) => light.isHemisphereLight).intensity,
      // What the sky light gives a floor: intensity times the luminance of its colour.
      skyLight: (({ intensity, color: c }) => intensity * (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b))(children.find((light) => light.isHemisphereLight)),
      officeDarkMinutes: viewer.clockState.officeDarkMinutes,
      direction: sun.position.toArray() };
  });
}

test('map clock preserves clear noon, warms dusk and schedules office lights after sunset', async ({ page }) => {
  await openEditor(page);
  const noon = await lightReading(page);
  expect(noon.sun).toBe(1.6);
  expect(noon.ambient).toBe(2.72);
  expect(noon.sky).toBe('8faac5');
  expect(noon.color).toBe('ffe295');
  expect(noon.officeDarkMinutes).toBe(0);
  await openEditor(page, '23:00');
  const night = await lightReading(page);
  expect(night.officeDarkMinutes).toBeGreaterThan(0);
  expect(night.skyLight).toBeLessThan(noon.skyLight);
  await openEditor(page, '20:45');
  const dusk = await lightReading(page);
  expect(dusk.skyLight).toBeGreaterThan(night.skyLight);
  expect(dusk.skyLight).toBeLessThan(noon.skyLight);
  expect(dusk.color).not.toBe(noon.color);
  await openEditor(page, '12:00', 'cloudy');
  const cloudy = await lightReading(page);
  expect(cloudy.officeDarkMinutes).toBe(0);
  expect(cloudy.sun).toBeLessThan(noon.sun);
  expect(cloudy.direction).toEqual(noon.direction);
});

test('an office monitor is lit while its owner is in, dark once everybody has gone, also when rebuilt', async ({ page }) => {
  const screen = (rebuild = false) => page.evaluate((rebuild) => {
    const { registry } = window.__dbg.viewer;
    let monitor = registry.blocks.find((block) => block.userData.kind === 'monitor');
    if (rebuild) {
      const entry = window.__dbg.editor.store.entry(monitor.userData.id);
      registry.remove(entry.id);
      monitor = registry.add(entry);
    }
    const material = monitor.children.find((part) => part.material.isMeshToonMaterial && part.material.emissive.getHex() !== 0).material;
    return { textured: Boolean(material.map), color: material.color.getHexString() };
  }, rebuild);
  await openEditor(page, '10:00');
  const day = await screen();
  expect(day.textured).toBe(true);
  expect(await screen(true)).toEqual(day);
  await openEditor(page, '23:30');
  const night = await screen();
  expect(night.textured).toBe(false);
  expect(await screen(true)).toEqual(night);
});

test('the shown hour drives light, lamps and monitors, from the panel and from ?ora', async ({ page }) => {
  const reading = () => page.evaluate(() => {
    const { registry, clockState } = window.__dbg.viewer;
    const isOn = (block) => block.userData.kind === 'monitor' && block.children.some((part) => part.material.isMeshToonMaterial && part.material.emissive.getHex() !== 0 && part.material.map);
    return { screensOn: registry.blocks.some(isOn), lampsOn: clockState.officeDarkMinutes > 0, isOfficeHours: clockState.isOfficeHours };
  });
  await openEditor(page, '23:30');
  await expect.poll(reading).toEqual({ screensOn: false, lampsOn: true, isOfficeHours: false });
  await page.getByRole('button', { name: 'Vista' }).click();
  await page.getByRole('radio', { name: 'Giorno', exact: true }).click();
  await expect.poll(reading).toEqual({ screensOn: true, lampsOn: false, isOfficeHours: true });
  const slider = page.getByRole('slider', { name: 'Ora mostrata' });
  await expect(slider).toHaveValue('24');
  await slider.fill('43');
  await expect(page.locator('.row-value').first()).toHaveText('21:30');
  await expect.poll(reading).toEqual({ screensOn: true, lampsOn: true, isOfficeHours: false });
  await page.goto('/?debug&clock=2026-06-22T22:00&weather=clear&ora=10:00');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
  await expect.poll(reading).toEqual({ screensOn: true, lampsOn: false, isOfficeHours: true });
});

test('the saturation slider recolours the map live and returns to the palette as drawn at 0', async ({ page }) => {
  const meanSaturation = () => page.evaluate(() => {
    const seen = new Set();
    window.__dbg.scene.traverse((o) => { if (o.material?.isMeshToonMaterial) seen.add(o.material); });
    const hsl = {};
    return [...seen].reduce((sum, m) => sum + m.color.getHSL(hsl).s, 0) / seen.size;
  });
  await openEditor(page);
  const drawn = await meanSaturation();
  await page.getByRole('button', { name: 'Vista' }).click();
  const slider = page.getByRole('slider', { name: 'Saturazione in più' });
  await expect(slider).toHaveValue('0');
  await slider.fill('60');
  await expect(page.locator('.row-value').nth(1)).toHaveText('60%');
  expect(await page.evaluate(() => window.__dbg.viewer.saturation)).toBe(60);
  expect(await meanSaturation()).toBeGreaterThan(drawn + 0.02);
  await slider.fill('0');
  expect(await meanSaturation()).toBeCloseTo(drawn, 6);
});

const LIGHT_MODE = { 'Ora vera': 'auto', Giorno: 'day', Notte: 'night' };

test('map clock light choices survive reload including a legacy manual night', async ({ page }) => {
  // No fixed clock here: with one, every click waits seconds for Playwright's stable check under SwiftShader (120 s timeout on CI).
  await page.route('**/api/weather', (route) => route.fulfill({ json: { cloudiness: 0 } }));
  await page.goto('/');
  const panel = page.getByRole('button', { name: 'Vista' });
  await panel.click();
  const choice = (name) => page.getByRole('radio', { name, exact: true });
  await expect(choice('Ora vera')).toBeChecked();
  for (const name of ['Notte', 'Giorno', 'Ora vera']) {
    await choice(name).click();
    // The view is saved 500 ms after the change: reload only once it holds the choice.
    await page.waitForFunction((mode) => JSON.parse(localStorage.getItem('bit-4i.view'))?.lightMode === mode, LIGHT_MODE[name], { polling: 100 });
    await page.reload();
    await panel.click();
    await expect(choice(name)).toBeChecked();
  }
  await page.evaluate(() => localStorage.setItem('bit-4i.view', JSON.stringify({ isNight: true })));
  await page.reload();
  await panel.click();
  await expect(choice('Notte')).toBeChecked();
});

test('map clock light choice survives a reload before the view is saved', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-06-22T10:00Z') });
  await page.route('**/api/weather', (route) => route.fulfill({ json: { cloudiness: 0 } }));
  await page.goto('/');
  const panel = page.getByRole('button', { name: 'Vista' });
  await panel.click();
  // The clock is held, so the 500 ms save timer cannot fire: only the pagehide flush can store the choice.
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 10000);
  await page.getByRole('radio', { name: 'Notte', exact: true }).click();
  await page.reload();
  await page.clock.resume();
  await panel.click();
  await expect(page.getByRole('radio', { name: 'Notte', exact: true })).toBeChecked();
});

test('map clock credits the weather provider in the view panel footer', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Vista' }).click();
  await expect(page.locator('.sheet-footer')).toContainText('MET Norway');
  await expect(page.locator('.sheet-footer')).toContainText('CC BY 4.0');
});

test('the view panel links the source code beside the credits', async ({ page }) => {
  await openEditor(page);
  await page.getByRole('button', { name: 'Vista' }).click();
  const link = page.locator('.sheet-footer').getByRole('link', { name: 'Codice su GitHub' });
  await expect(link).toHaveAttribute('href', 'https://github.com/YarinCardillo/bit-4i');
  await expect(link).toHaveAttribute('target', '_blank');
  const { width, height } = await link.boundingBox();
  expect(Math.min(width, height)).toBeGreaterThanOrEqual(44);
});
