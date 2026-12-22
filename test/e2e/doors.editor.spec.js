import { test, expect } from '@playwright/test';
import { installFakeFrames } from '../support/page-hooks.js';

const ID = 'test-door', AT = [0, 0, 20];
const LEAF = 2, HANDLE = 3, WIDTH = 0.9;
const url = '/?debug&clock=2026-12-06T23:01';
const entry = { id: ID, kind: 'custom', label: 'Test door', pos: AT, rot: 0, isPassable: true, parts: [
  { mat: 'aluFrame', size: [0.05, 2.1, 0.07], at: [-0.475, 1.05, 0] },
  { mat: 'aluFrame', size: [0.05, 2.1, 0.07], at: [0.475, 1.05, 0] },
  { mat: 'frosted', size: [WIDTH, 2, 0.03], at: [0, 1, 0] },
  { mat: 'steelInox', size: [0.03, 0.9, 0.04], at: [0.36, 1.05, 0.05] }
] };
const walls = [-1.5, 1.5].map((x, i) => ({ id: 'test-door-wall-' + i, kind: 'wall', label: 'Test wall',
  pos: [x, 0, AT[2]], rot: 0, len: 2, thick: 0.1, mat: 'frosted', frostedBand: true }));

const added = [entry, ...walls];

const serverMap = async request => (await (await request.get('/api/map')).json()).map;
async function apply(request, ops) {
  expect((await request.post('/api/map/ops', { data: { author: 'claude', ops } })).ok()).toBe(true);
}

test.beforeEach(async ({ page, request }) => {
  const zone = (await serverMap(request)).zones[0].name;
  await apply(request, added.map(e => ({ op: 'add', zone, entry: e })));
  await page.addInitScript(installFakeFrames);
});

// The other specs share the server's map: leave it as it was.
test.afterEach(async ({ page, request }) => {
  await page.goto('about:blank');
  const ids = (await serverMap(request)).zones.flatMap(z => z.blocks).map(b => b.id);
  await apply(request, added.filter(e => ids.includes(e.id)).map(({ id }) => ({ op: 'remove', id })));
});

async function open(page) {
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg?.editor, null, { polling: 100 });
}

/** Puts the cleaner this far in front of the door, runs the frames and returns how far each part has slid. */
function walkerAt(page, metres, frames) {
  return page.evaluate(([id, [x, , z], metres, frames]) => {
    const { viewer, characters } = window.__dbg;
    characters.cleaner.visible = true;
    characters.cleaner.position.set(x, 0, z + metres);
    window.__step(frames, 50);
    return viewer.registry.byId.get(id)?.children.map(part => part.position.x);
  }, [ID, AT, metres, frames]);
}

/** The matrices the door is drawn with, as the x of each instance near the test door. */
const drawnX = page => page.evaluate(z => {
  const out = [];
  for (const mesh of window.__dbg.scene.getObjectByName('sliding-doors').children) {
    for (let i = 0; i < mesh.count; i++) {
      const m = mesh.instanceMatrix.array.slice(16 * i, 16 * i + 16);
      if (Math.abs(m[14] - z) < 0.2) out.push(m[12]);
    }
  }
  return out;
}, AT[2]);

test('a door slides open for a walker, stays pickable and closes after it', async ({ page }, info) => {
  await open(page);
  await page.evaluate(([x, , z]) => {
    const { target, object } = window.__dbg.controls;
    const by = target.clone().set(x, 1, z).sub(target);
    target.add(by);
    object.position.add(by);
  }, AT);
  expect((await walkerAt(page, 3, 10))[LEAF]).toBe(0);
  const photo = async name => info.attach(name, { body: await page.screenshot({ path: info.outputPath(name + '.png') }), contentType: 'image/png' });
  await photo('closed');

  // Zone batches are merged once: a moving leaf must not rebuild them.
  const draws = () => page.evaluate(() => {
    const ids = [];
    window.__dbg.scene.traverseVisible(o => { if (o.isMesh && !o.isInstancedMesh) ids.push(o.uuid); });
    return ids;
  });
  const before = await draws();
  const half = await walkerAt(page, 1, 6);
  expect(half[LEAF]).toBeLessThan(-0.2);
  expect(half[LEAF]).toBeGreaterThan(-0.8);
  await photo('half');
  const opened = await walkerAt(page, 1, 60);
  expect(opened[LEAF]).toBeCloseTo(-WIDTH, 3);
  expect(opened[HANDLE]).toBeCloseTo(0.36 - WIDTH, 3);
  expect(opened.slice(0, 2)).toEqual([-0.475, 0.475]);
  expect((await drawnX(page)).map(x => x.toFixed(2)).sort()).toEqual(['-0.54', '-0.90']);
  expect(await draws()).toEqual(before);
  await photo('open');

  // The slid leaf, above the low wall, still picks its door.
  expect(await page.evaluate(([x, , z]) => {
    const { viewer, editor } = window.__dbg;
    const p = viewer.toScreen(viewer.rig.camera.position.clone().set(x - 0.9, 1.8, z));
    return editor.pick(p.x, p.y);
  }, AT)).toBe(ID);

  expect((await walkerAt(page, 3, 8))[LEAF]).toBeCloseTo(-WIDTH, 3);
  expect((await walkerAt(page, 3, 60))[LEAF]).toBe(0);
});

test('edits and removals reach the doors', async ({ page }) => {
  await open(page);
  await page.evaluate(id => window.__dbg.editor.store.commit([{ op: 'update', id, set: { pos: [0, 0, 24] } }]), ID);
  expect((await walkerAt(page, 0, 60))[LEAF]).toBe(0);
  expect((await walkerAt(page, 4, 60))[LEAF]).not.toBe(0);
  // A removal sent while the move is being merged back would be undone for a moment by the store.
  await expect(page.getByRole('status').filter({ hasText: 'Salvato' })).toBeVisible();
  await page.evaluate(id => window.__dbg.editor.store.commit([{ op: 'remove', id }]), ID);
  expect(await walkerAt(page, 0, 10)).toBeUndefined();
  expect(await drawnX(page)).toEqual([]);
});

test('a dragged door is drawn once, by its zone', async ({ page }) => {
  await open(page);
  await walkerAt(page, 3, 4);
  expect(await drawnX(page)).toHaveLength(2);
  const setMoving = isMoving => page.evaluate(([id, isMoving]) => {
    const { registry } = window.__dbg.viewer;
    registry.batches.setMoving(isMoving ? [registry.byId.get(id)] : []);
  }, [ID, isMoving]);
  await setMoving(true);
  await walkerAt(page, 3, 1);
  expect(await drawnX(page)).toEqual([]);
  await setMoving(false);
  await walkerAt(page, 3, 1);
  expect(await drawnX(page)).toHaveLength(2);
});

test('reduced motion snaps the door', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  expect((await walkerAt(page, 1, 3))[LEAF]).toBeCloseTo(-WIDTH, 6);
});
