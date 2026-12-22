import { test, expect } from '@playwright/test';
import { samplePoolWater } from '../support/pool-water.js';
import { office, routeOffice } from '../support/office.js';

const CEILING = 300;
const SAMPLE_MS = 1200;
// Viewpoints (x, z in metres, art pixels per metre) over the roof; the first is the widest overview.
const { zones } = office.roof;
const middleOf = ([x0, z0, x1, z1], density) => [(x0 + x1) / 2, (z0 + z1) / 2, density];
const VIEWS = [[null, null, null], middleOf(office.roof.outline, 6), middleOf(zones.walkway, 8), middleOf(zones.pool, 12), middleOf(zones.airConditioning, 12), middleOf(zones.shrine, 12), middleOf(zones.southGarden, 16), middleOf(zones.courtyard, 4)];
const POOL = [zones.pool[0] + 15, -0.2, zones.pool[1] + 7.8];

async function lookAtPool(pool) {
  const { viewer, controls } = window.__dbg;
  viewer.rig.cancelGlide();
  viewer.rig.pixelArt.setDensity(12, false);
  viewer.rig.setPose(controls.target.clone().fromArray(pool));
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  // The bundled map, even when another editor test has changed the server copy.
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
  // screen=on: the office TV films the map here as it does on a GPU, and its picture counts in the draws.
  await page.goto('/?debug&screen=on&clock=2026-12-14T12:00&weather=clear');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
});

test('the roof stands under the building: gardens, water, the tower, cloud layers and the city, with the park ground gone', async ({ page }) => {
  const roof = await page.evaluate(() => {
    const { scene } = window.__dbg;
    const group = scene.getObjectByName('roof');
    const water = group?.getObjectByName('roof-pool')?.material.uniforms;
    const lining = group?.getObjectByName('roof-pool-lining')?.material.uniforms;
    return { exists: !!group, meshes: group?.children.length ?? 0, parkVisible: scene.getObjectByName('ground', true)?.visible,
      hasClouds: group?.children.some(o => o.material?.fragmentShader?.includes('cWhite')),
      cloudLayers: group?.children.filter(o => o.material?.fragmentShader?.includes('cWhite')).length,
      hasCity: group?.children.some(o => o.material?.fragmentShader?.includes('cNightHaze')),
      towerInked: group?.getObjectByName('roof-tower')?.userData.noOutline === false, hasDeepTower: !!group?.getObjectByName('roof-tower-deep'),
      poolUniforms: Object.keys(water ?? {}), poolDepth: water?.basinDepth?.value, liningTileSize: lining?.tileSize?.value };
  });
  expect(roof.exists).toBe(true);
  expect(roof.meshes).toBeGreaterThan(8);
  expect(roof.hasClouds).toBe(true);
  expect(roof.cloudLayers).toBeGreaterThan(1);
  expect(roof.hasCity).toBe(true);
  expect(roof.towerInked).toBe(true);
  expect(roof.hasDeepTower).toBe(true);
  expect(roof.parkVisible).toBe(false);
  // The water uses the basin depth, and the separate lining renders the tiles.
  expect(roof.poolDepth).toBeCloseTo(1.3);
  expect(roof.liningTileSize).toBeGreaterThan(0);
  expect(roof.poolUniforms).not.toContain('tMirror');
  expect(roof.poolUniforms).not.toContain('cBedDark');
});

test('the pool surface is azure at noon and has no green-dominant pixels at night', async ({ page }) => {
  const sample = async (hour) => {
    if (hour !== '12:00') await page.goto(`/?debug&screen=on&clock=2026-12-14T${hour}&weather=clear`);
    await page.waitForFunction(() => window.__dbg?.viewer.clockState && window.__dbg.scene.getObjectByName('roof-pool'));
    await page.evaluate(lookAtPool, POOL);
    const result = await page.evaluate(samplePoolWater);
    expect(result.pixels, `${hour} water coverage`).toBeGreaterThan(1000);
    return result;
  };
  const noon = await sample('12:00');
  const night = await sample('21:00');
  expect(noon.mean[2] - noon.mean[1], 'noon blue minus green in sRGB levels').toBeGreaterThanOrEqual(20);
  expect(noon.mean[1], 'noon mean green in sRGB levels').toBeGreaterThan(150);
  expect(night.greenerPixels, 'night pixels with green greater than blue').toBe(0);
  expect(night.redderPixels, 'night pixels with red greater than green').toBe(0);
});

test('the pool glows at 21:00 with brighter water by each spotlight', async ({ page }) => {
  await page.goto('/?debug&screen=on&clock=2026-12-14T21:00&weather=clear');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState && window.__dbg.scene.getObjectByName('roof-pool'));
  await page.evaluate(lookAtPool, POOL);
  const { meanLuma, patches } = await page.evaluate(samplePoolWater, true);
  // Measured on another office's map with the local-light system before the pool change.
  const baselineLuma = 44.51;
  const [first, midpoint, second] = patches;
  for (const patch of patches) expect(patch.pixels).toBeGreaterThan(20);
  expect.soft(meanLuma / baselineLuma, 'mean water luma relative to the baseline').toBeGreaterThanOrEqual(1.8);
  expect.soft(Math.min(first.luma, second.luma) / midpoint.luma, 'lamp patches relative to the midpoint').toBeGreaterThanOrEqual(1.4);
});

test('every roof view costs fewer than 300 draws across all passes', async ({ page }) => {
  const counts = await page.evaluate(async ([views, sampleMs]) => {
    const { viewer, renderer, controls } = window.__dbg;
    const result = [];
    let isTvLitAtOverview = false;
    for (const [x, z, density] of views) {
      viewer.rig.cancelGlide();
      if (x === null) viewer.tour.focusOverview();
      else {
        viewer.rig.pixelArt.setDensity(density, false);
        viewer.rig.setPose(controls.target.clone().set(x, 0, z));
      }
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
      // The heaviest frame over a little more than a second: the office TV films once a second under
      // reduced motion, and its picture counts in the frame it is drawn in.
      let most = 0;
      for (const start = performance.now(); performance.now() - start < sampleMs;) {
        await new Promise(requestAnimationFrame);
        most = Math.max(most, renderer.info.render.calls);
      }
      result.push(most);
      if (x === null) isTvLitAtOverview = !!window.__dbg.scene.getObjectByName('map-screen')?.visible;
    }
    return { result, isTvLitAtOverview };
  }, [VIEWS, SAMPLE_MS]).then(({ result, isTvLitAtOverview }) => { expect(isTvLitAtOverview, 'the TV shows a picture at the overview').toBe(true); return result; });
  console.log('Roof draw calls per view:', counts);
  for (const calls of counts) {
    expect(calls).toBeGreaterThan(1);
    expect(calls).toBeLessThan(CEILING);
  }
});

test('the courtyard brazier burns: a modelled brazier and benches, a flame, and a light far stronger at night', async ({ page }) => {
  const read = () => page.evaluate(() => {
    const roof = window.__dbg.scene.getObjectByName('roof');
    const flame = roof.getObjectByName('roof-brazier-fire');
    return { hasFlame: !!flame, light: flame?.material.uniforms.rimStrength.value ?? -1 };
  });
  const noon = await read();
  await page.goto('/?debug&clock=2026-12-14T21:00&weather=clear');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
  const night = await read();
  expect(noon.hasFlame).toBe(true);
  expect(noon.light).toBeGreaterThan(0);
  expect(night.light).toBeGreaterThan(4 * noon.light);
});

test('with prefers-reduced-motion the roof shaders hold still', async ({ page }) => {
  const times = await page.evaluate(async () => {
    const roof = window.__dbg.scene.getObjectByName('roof');
    const read = () => roof.children.filter(o => o.material?.uniforms?.time).map(o => o.material.uniforms.time.value);
    for (let i = 0; i < 5; i++) await new Promise(requestAnimationFrame);
    return read();
  });
  expect(times.length).toBeGreaterThan(3);
  expect(times.every(t => t === 0)).toBe(true);
});

test('a compact map keeps its own ground and gets no roof', async ({ page }) => {
  const room = { ground: [{ name: 'Lawn', color: '#243b2f', size: [30, 0.2, 30], at: [5, -0.22, 2] }], indoorLights: [],
    zones: [{ name: 'Room', blocks: [{ id: 'floor', kind: 'custom', pos: [5, 0, 2], isFloor: true, parts: [{ mat: 'oakFloor', size: [10, 0.16, 10], at: [0, -0.08, 0] }] }] }] };
  await page.route('**/api/map', async route => route.fulfill({ json: { ...(await (await route.fetch()).json()), map: room } }));
  await page.goto('/?debug&clock=2026-12-14T12:00&weather=clear');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
  const state = await page.evaluate(() => ({ hasRoof: !!window.__dbg.scene.getObjectByName('roof'), parkVisible: window.__dbg.scene.getObjectByName('ground').visible }));
  expect(state).toEqual({ hasRoof: false, parkVisible: true });
});

test('the shrine circle and the fountain glow only at night', async ({ page }) => {
  const strength = () => page.evaluate(() => window.__dbg.scene.getObjectByName('fountain-water')?.material.uniforms.night.value ?? null);
  const circleGreen = () => page.evaluate(() => window.__dbg.scene.getObjectByName('shrine-glow')?.material.uniforms.cCircle.value.g ?? null);
  expect(await strength()).toBe(0);
  const dayGreen = await circleGreen();
  expect(dayGreen).not.toBeNull();
  await page.goto('/?debug&clock=2026-12-14T23:30&weather=clear');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState);
  for (let i = 0; i < 3; i++) await page.evaluate(() => new Promise(requestAnimationFrame));
  expect(await strength()).toBeGreaterThan(0.5);
  expect(await circleGreen()).not.toBe(dayGreen);
});
