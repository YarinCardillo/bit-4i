import { test, expect } from '@playwright/test';
import { office, routeOffice } from '../support/office.js';

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // Use the bundled map even when another editor test has changed the server copy.
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
});

async function openMap(page, hour = '12:00', extra = '') {
  await page.goto('/?debug&clock=2026-06-22T' + hour + '&weather=clear' + extra);
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
}

for (const view of ['reception', 'open-space', 'whole-floor']) {
  test('default look at noon in ' + view, async ({ page }) => {
    await openMap(page);
    await page.evaluate(async ([view, openSpace]) => {
      const { tour } = window.__dbg.viewer;
      if (view === 'open-space') tour.focusStop(openSpace);
      if (view === 'whole-floor') tour.focusOverview();
      await new Promise(requestAnimationFrame);
    }, [view, office.tour.stops.findIndex(({ title }) => title === 'Open space')]);
    await expect(page.locator('#canvas-container canvas')).toHaveScreenshot(view + '.png', {
      threshold: 0.05, maxDiffPixelRatio: 0.0005, stylePath: 'test/support/canvas-only.css'
    });
  });
}

test('the widest overview costs fewer than 300 draws across all passes', async ({ page }, info) => {
  await openMap(page);
  const counts = await page.evaluate(async () => {
    const { viewer, renderer, scene } = window.__dbg;
    viewer.tour.focusOverview();
    await new Promise(requestAnimationFrame);
    const after = renderer.info.render.calls;

    // Replay the same view with the original individual blocks and one mesh per footprint.
    // The camera, textures, clock, frustum culling and all four passes stay identical.
    const { registry } = viewer;
    registry.batches.setMoving(registry.blocks);
    const prints = [];
    scene.traverseVisible(mesh => { if (mesh.isInstancedMesh && mesh.name !== 'roof-halos') prints.push(mesh); }); // the halos stay instanced: they are not block batches
    const template = registry.blocks[0].children[0];
    for (const batch of prints) {
      batch.visible = false;
      for (let i = 0; i < batch.count; i++) {
        const print = template.clone(false);
        print.material = batch.material;
        print.geometry = batch.geometry;
        print.castShadow = batch.castShadow;
        print.receiveShadow = batch.receiveShadow;
        batch.getMatrixAt(i, print.matrix);
        print.matrixAutoUpdate = false;
        batch.parent.add(print);
      }
    }
    viewer.rig.render();
    return { before: renderer.info.render.calls, after };
  });
  console.log('Whole-floor draw calls:', counts);
  await info.attach('overview-draw-calls', { body: JSON.stringify(counts), contentType: 'application/json' });
  expect(counts.before).toBeGreaterThan(300);
  expect(counts.after).toBeGreaterThan(1);
  expect(counts.after).toBeLessThan(300);
});

const AGENT_DRAW_TARGET = 290; // the ceiling is 300 (CONTRIBUTING.md); this keeps a margin under it

for (const hour of ['12:00', '23:30']) {
  test(`the overview with agents costs fewer than ${AGENT_DRAW_TARGET} draws across all passes at ${hour}`, async ({ page }) => {
    await page.route('**/api/agents', route => route.fulfill({ json: [] }));
    await openMap(page, hour, '&agents=1&demo=1');
    await page.waitForFunction(() => window.__dbg?.agents?.list().length === 4);
    const calls = await page.evaluate(async () => {
      window.__dbg.viewer.tour.focusOverview();
      await new Promise(requestAnimationFrame);
      await new Promise(requestAnimationFrame);
      return window.__dbg.renderer.info.render.calls;
    });
    console.log(`Agents overview draw calls at ${hour}:`, calls);
    expect(calls).toBeGreaterThan(1);
    expect(calls).toBeLessThan(AGENT_DRAW_TARGET);
  });
}

test('the pinned sun casts west in the morning and east in the afternoon, and a cool moon casts at night', async ({ page }) => {
  for (const [hour, shadowSign] of [['09:00', -1], ['17:00', 1]]) {
    await openMap(page, hour);
    const shadow = await page.evaluate(() => {
      const sun = window.__dbg.scene.children.find(o => o.isDirectionalLight);
      if (!sun.castShadow) return 0;
      const direction = sun.target.position.clone().sub(sun.position);
      return direction.y < 0 && Math.sign(direction.x);
    });
    expect(shadow).toBe(shadowSign);
  }
  await openMap(page, '00:00');
  const moon = await page.evaluate(() => {
    const light = window.__dbg.scene.children.find(o => o.isDirectionalLight);
    const direction = light.target.position.clone().sub(light.position);
    return { casts: light.castShadow, fromAbove: direction.y < 0, isCool: light.color.b > light.color.r, intensity: light.intensity };
  });
  expect(moon).toMatchObject({ casts: true, fromAbove: true, isCool: true });
  expect(moon.intensity).toBeGreaterThan(0);
});
