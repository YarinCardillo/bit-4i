// The office TV shows the map itself, live, and the TV inside that picture too.
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ request, page }) => {
  await request.post('/api/history/0/restore', { data: { author: 'claude' } });
  // Reduced motion holds the framing still: what changes in the picture then changed on the map.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?debug&screen=on&clock=2026-06-22T12:00&weather=clear');
  await page.waitForFunction(() => window.__dbg?.editor);
  await page.evaluate(() => {
    const { scene, viewer, controls } = window.__dbg;
    viewer.rig.pixelArt.setDensity(48, false);
    viewer.rig.setPose(controls.target.clone().setFromMatrixPosition(scene.getObjectByName('map-screen').matrixWorld));
  });
  await expect.poll(() => isLit(page)).toBe(true);
});

// Each live screen has its own face, removed with its block: no face is the same as a dark screen.
const isLit = (page) => page.evaluate(() => !!window.__dbg.scene.getObjectByName('map-screen')?.visible);

/** The picture's pixels, as drawn at least one update from now. */
async function readPicture(page) {
  await page.waitForTimeout(1500);
  return page.evaluate(() => {
    const { renderer, mapScreen } = window.__dbg;
    const { width, height } = mapScreen.picture;
    const rgba = new Uint8Array(4 * width * height);
    renderer.readRenderTargetPixels(mapScreen.picture, 0, 0, width, height, rgba);
    return Array.from(rgba);
  });
}

/** Share of pixels that differ clearly between two pictures. */
function difference(a, b) {
  let count = 0;
  for (let i = 0; i < a.length; i += 4) if ([0, 1, 2].some((c) => Math.abs(a[i + c] - b[i + c]) > 24)) count++;
  return count / (a.length / 4);
}

/** The picture once it stops changing: each update carries the last one a level further in. */
async function settledPicture(page) {
  let last = await readPicture(page);
  await expect.poll(async () => {
    const next = await readPicture(page);
    const share = difference(last, next);
    last = next;
    return share;
  }, { timeout: 30_000 }).toBeLessThan(0.002);
  return last;
}

test('the picture follows what moves on the map, without editor outlines, and holds still otherwise', async ({ page }) => {
  const before = await settledPicture(page);
  expect(new Set(before).size).toBeGreaterThan(40);

  // Selecting the TV (a click on it still does) draws an outline on the map, not in the picture.
  await page.getByRole('button', { name: 'Modifica', exact: true }).click();
  const tv = await page.evaluate(() => {
    const { scene, viewer, editor } = window.__dbg;
    const face = scene.getObjectByName('map-screen');
    const { id } = viewer.registry.blocks.find((b) => b.children.some((p) => p.material.emissiveMap?.image.width === 32
      && b.position.distanceTo(face.position.clone().setFromMatrixPosition(face.matrixWorld)) < 1)).userData;
    // A point of the screen that nothing stands in front of.
    for (let y = 0.45; y > -0.5; y -= 0.1) for (let x = -0.45; x < 0.5; x += 0.1) {
      const s = viewer.toScreen(face.position.clone().set(x, y, 0.5).applyMatrix4(face.matrixWorld));
      if (editor.pick(s.x, s.y) === id) return { id, x: s.x, y: s.y };
    }
    return { id };
  });
  await page.mouse.click(tv.x, tv.y);
  expect(await page.evaluate(() => window.__dbg.editor.selection.ids)).toEqual([tv.id]);
  expect(difference(before, await readPicture(page))).toBeLessThan(0.01);

  await page.evaluate(() => {
    const { scene, characters } = window.__dbg;
    const face = scene.getObjectByName('map-screen');
    const visitor = characters.cleaner.getObjectByName('cart').clone();
    visitor.visible = true;
    visitor.position.setFromMatrixPosition(face.matrixWorld).setY(0);
    visitor.scale.setScalar(1.6); // as big as a person
    visitor.position.x -= 0.8;
    scene.add(visitor);
  });
  expect(difference(before, await readPicture(page))).toBeGreaterThan(0.02);
});

test('the TV shows itself: blanking its screen changes the picture only where the inner TV is', async ({ page }) => {
  // Blank the face: the next picture must show the blank screen inside it, and little else changed.
  const before = await settledPicture(page);
  await page.evaluate(() => {
    const face = window.__dbg.scene.getObjectByName('map-screen');
    const lit = face.material;
    lit.map = null; // a blank white screen
    lit.needsUpdate = true;
  });
  const share = difference(before, await readPicture(page));
  expect(share).toBeGreaterThan(0.01);
  expect(share).toBeLessThan(0.3);
});

test('the live screen goes with its block and comes back with it', async ({ page }) => {
  await page.getByRole('button', { name: 'Modifica', exact: true }).click();
  await page.evaluate(() => {
    const { store, selection } = window.__dbg.editor;
    const tv = store.map.zones.flatMap((z) => z.blocks).find((b) => b.parts?.some((p) => p.mat === 'blueTv'));
    selection.set([tv.id]);
  });
  await page.keyboard.press('Delete');
  await expect.poll(() => isLit(page)).toBe(false);
  await page.waitForTimeout(500); // the removal is saved and echoed back by the server
  await expect(page.getByRole('status').filter({ hasText: 'Salvato' })).toBeVisible();
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => isLit(page)).toBe(true);
});
