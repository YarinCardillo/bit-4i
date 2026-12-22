import { test, expect } from '@playwright/test';
import { installFakeFrames } from '../support/page-hooks.js';
import { office, routeOffice } from '../support/office.js';

for (const surface of ['deskTop', 'oakFloor']) {
  test(`the ceiling lights the whole ${surface} evenly and adds no halos at night`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.addInitScript(installFakeFrames);
    const floor = (id, x) => ({ id, kind: 'custom', isFloor: true, pos: [x, 0, 0],
      parts: [{ mat: surface, size: [10, 0.16, 8], at: [0, -0.08, 0] }] });
    const map = {
      ground: [], zones: [
        { name: 'Floors', blocks: [floor('office-floor', 0), floor('exterior-landing', 10)] },
        { name: 'Furniture', blocks: [{ id: 'lamp', kind: 'custom', model: 'floor-lamp', pos: [0, 0, -3],
          parts: [{ mat: 'lampWarm', size: [0.2, 0.2, 0.2], at: [0, 1.5, 0] }] }] }
      ]
    };
    await routeOffice(page);
    await page.route('**/api/map', route => route.fulfill({ json: { map, office, canEdit: false } }));
    await page.goto('/?debug&clock=2026-12-14T21:00&weather=clear&rooms=lit');
    await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });

    // Average over the wood grain while keeping the untextured control at one pixel.
    const sampleSize = surface === 'oakFloor' ? 5 : 1;
    const result = await page.evaluate(({ sampleSize, map }) => {
      const { viewer, renderer, scene } = window.__dbg;
      const { rig, registry } = viewer;
      viewer.mapChanged({ ...map, zones: [...map.zones, { name: 'Desks', blocks: [-3, 3].map(x => ({ kind: 'desk', pos: [x, 0, 0] })) }] });
      viewer.applyView({ camTarget: [0, 0, 0], pixelsPerMetre: 12, trailVisible: false });
      scene.getObjectByName('motes').visible = false;
      window.__step(4, 100);
      const { upscaleTarget: target } = rig.pixelArt;
      const pixels = new Uint8Array(sampleSize * sampleSize * 4);
      const radius = Math.floor(sampleSize / 2);
      const readings = [-3, 0, 3, 7].map(x => {
        const point = rig.controls.target.clone().set(x, 0, 0).project(rig.camera);
        const px = Math.floor((point.x + 1) * target.width / 2);
        const py = Math.floor((point.y + 1) * target.height / 2);
        renderer.readRenderTargetPixels(target, px - radius, py - radius, sampleSize, sampleSize, pixels);
        const rgb = [0, 0, 0];
        for (let i = 0; i < pixels.length; i += 4) {
          for (let channel = 0; channel < rgb.length; channel++) rgb[channel] += pixels[i + channel];
        }
        return rgb.map(sum => sum / (sampleSize * sampleSize));
      });
      return { readings, halos: scene.getObjectByName('halos').geometry.instanceCount,
        pointLights: scene.children.filter(object => object.isPointLight).length,
        fixtureParts: registry.byId.get('lamp').children.length };
    }, { sampleSize, map });
    const [left, centre, right, exterior] = result.readings.map(luminance);
    await test.info().attach('floor luminance and RGB', {
      body: JSON.stringify({ ...result, luma: [left, centre, right, exterior], ratio: Math.min(left, right) / centre }),
      contentType: 'application/json'
    });
    expect(result).toMatchObject({ halos: 0, pointLights: 0, fixtureParts: 0 });
    expect(Math.max(left, centre, right) - Math.min(left, centre, right), JSON.stringify(result.readings)).toBeLessThan(6);
    expect(Math.min(left, right) - exterior).toBeGreaterThan(10);
    if (surface === 'oakFloor') {
      // White light: the wood keeps its own warm colour.
      for (const [red, , blue] of result.readings.slice(0, 3)) expect.soft(red, JSON.stringify(result.readings)).toBeGreaterThan(blue);
    }
  });
}

const luminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

test('ceiling lights keep every floor bright after sunset and switch on by room', async ({ page }) => {
  await page.setViewportSize({ width: 940, height: 600 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(installFakeFrames);
  const floor = (id, x) => ({ id, kind: 'custom', isFloor: true, pos: [x, 0, 0],
    parts: [{ mat: 'oakFloor', size: [7.8, 0.16, 8], at: [0, -0.08, 0] }] });
  const map = {
    ground: [],
    zones: [{ name: 'Floors', blocks: [floor('office-floor', -8), floor('corridor', 0), floor('office-east', 8)] }]
  };
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ json: { map, office, canEdit: false } }));

  async function sample(hour) {
    await page.goto('/?debug&clock=2026-12-14T' + hour + '&weather=clear&rooms=lit');
    await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });
    return page.evaluate(map => {
      const { viewer, renderer, scene } = window.__dbg;
      const { rig } = viewer;
      viewer.mapChanged({ ...map, zones: [...map.zones, { name: 'Desks', blocks: [-8, 8].map(x => ({ kind: 'desk', pos: [x, 0, 0] })) }] });
      viewer.applyView({ camTarget: [0, 0, 0], pixelsPerMetre: 12, trailVisible: false });
      scene.getObjectByName('motes').visible = false;
      window.__step(4, 100);
      const { target } = rig.pixelArt;
      const size = 5;
      const patch = new Uint8Array(size * size * 4);
      return [-8, 0, 8].map(x => {
        const point = rig.controls.target.clone().set(x, 0, 0).project(rig.camera);
        const px = Math.floor((point.x + 1) * target.width / 2);
        const py = Math.floor((point.y + 1) * target.height / 2);
        renderer.readRenderTargetPixels(target, px - 2, py - 2, size, size, patch);
        let brightness = 0;
        for (let i = 0; i < patch.length; i += 4) {
          brightness += patch[i] + patch[i + 1] + patch[i + 2];
        }
        return brightness / (size * size);
      });
    }, map);
  }

  const [dayWest, dayHall, dayEast] = await sample('12:00');
  const [duskWest, duskHall, duskEast] = await sample('17:03');
  const [nightWest, nightHall, nightEast] = await sample('21:00');
  expect(Math.abs(dayWest - dayHall)).toBeLessThan(12);
  expect(Math.abs(dayEast - dayHall)).toBeLessThan(12);
  expect.soft(Math.max(nightWest, nightHall, nightEast) - Math.min(nightWest, nightHall, nightEast)).toBeLessThan(12);
  expect.soft(nightHall / dayHall).toBeGreaterThan(0.75);
  // Each room has its own minute: at dusk some are on and some are not yet.
  expect(Math.max(duskWest, duskHall, duskEast) - Math.min(duskWest, duskHall, duskEast)).toBeGreaterThan(30);
});
