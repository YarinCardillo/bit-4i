import { test, expect } from '@playwright/test';
import { buildWalkGrid, findPath } from '../../src/shared/walk-grid.js';
import { map, office } from '../support/office.js';
import { KINDS } from '../../src/shared/kinds-schema.js';

/** Pairs of points three metres apart on the walk of the tour, nothing between them. */
function straightWays() {
  const grid = buildWalkGrid(map), ways = [];
  for (const { at: [x, , z] } of office.tour.trail) {
    const from = { x, z }, to = { x: x + 3, z: z - 0.5 }, path = findPath(grid, from, to);
    if (path?.length === 2 && path[0].x === x && path[1].x === to.x) ways.push([from, to]);
  }
  return ways;
}

test('local footprints match the built Box3 within 5 cm across the map', async ({ page }) => {
  await page.goto('/?debug');
  await page.waitForFunction(() => window.__dbg?.editor);
  const blocks = await page.evaluate(() => {
    const { editor, viewer } = window.__dbg;
    return viewer.registry.blocks.map(({ userData: b }) => ({
      entry: editor.store.entry(b.id),
      bounds: { w: b.localSize.x, d: b.localSize.z, cx: b.localCenter.x, cz: b.localCenter.z, minY: b.localMinY }
    }));
  });
  expect(blocks.filter(({ entry }) => entry.kind === 'custom').length).toBeGreaterThanOrEqual(20);
  let maxError = 0;
  for (const { entry, bounds } of blocks) {
    const footprint = KINDS[entry.kind].footprint(entry);
    if (['person', 'monitor', 'laptop', 'binSign'].includes(entry.kind)) {
      expect(footprint).toBeNull();
      continue;
    }
    for (const key of Object.keys(bounds)) {
      const error = Math.abs(footprint[key] - bounds[key]);
      expect(error, entry.kind + '.' + key).toBeLessThanOrEqual(0.05);
      maxError = Math.max(maxError, error);
    }
  }
  console.log('Footprints:', blocks.length, 'blocks, max local Box3 error', maxError.toFixed(6), 'm');
});

test('debug grid draws a two-click route and rebuilds when the map changes', async ({ page }) => {
  await page.goto('/?debug&grid');
  await page.waitForFunction(() => window.__dbg?.editor);
  // The loading screen covers the map and holds the pointer until the first frame is on screen.
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 60000 });
  await page.evaluate(() => window.__dbg.viewer.tour.focusOverview());
  await page.waitForFunction(() => !window.__dbg.viewer.rig.isGliding);
  // The first pair with nothing of the interface over it.
  const [from, to] = await page.evaluate(ways => ways.find(way => way.every(({ x, z }) => {
    const { viewer, renderer } = window.__dbg, at = viewer.toScreen(viewer.rig.camera.position.clone().set(x, 0, z));
    return document.elementFromPoint(at.x, at.y) === renderer.domElement;
  })), straightWays());
  const path = await page.evaluate(([a, b]) => window.__dbg.walkGrid.findPath(a, b), [from, to]);
  expect(path[0]).toEqual(from);
  expect(path.at(-1)).toEqual(to);
  const screens = await page.evaluate(points => points.map(({ x, z }) => {
    const { viewer } = window.__dbg;
    return viewer.toScreen(viewer.rig.camera.position.clone().set(x, 0, z));
  }), [from, to]);
  for (const p of screens) await page.mouse.click(p.x, p.y);
  const line = () => page.evaluate(() => window.__dbg.scene.getObjectByName('walk-grid-path')?.visible);
  await expect.poll(line).toBe(true);
  await page.evaluate(({ x, z }) => {
    const { store } = window.__dbg.editor;
    store.commit([{ op: 'add', zone: store.map.zones[0].name, entry: {
      id: 'walk-grid-obstacle', kind: 'desk', label: 'Prova', w: 4, d: 2, pos: [x, 0, z], rot: 0
    } }]);
  }, to);
  await expect.poll(() => page.evaluate(([a, b]) => window.__dbg.walkGrid.findPath(a, b), [from, to])).toBeNull();
  await expect.poll(line).toBe(false);
  await page.evaluate(() => window.__dbg.editor.store.undo());
  await expect.poll(() => page.evaluate(([a, b]) => window.__dbg.walkGrid.findPath(a, b), [from, to])).toEqual(path);
});

test('the overlay is absent in ordinary debug views', async ({ page }) => {
  await page.goto('/?debug');
  await page.waitForFunction(() => window.__dbg?.viewer);
  expect(await page.evaluate(() => Boolean(window.__dbg.walkGrid
    || window.__dbg.scene.getObjectByName('walk-grid-floor')))).toBe(false);
});
