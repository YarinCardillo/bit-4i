import { test, expect } from '@playwright/test';
import { characterStates } from '../../src/shared/characters.js';
import { map, officeTime } from '../support/office.js';
import { installFakeFrames } from '../support/page-hooks.js';

// A minute of the night in which both figures are moving from its first second on.
const areMoving = (minute, second) => {
  const { cleaner, drone } = characterStates(map, officeTime(`23:${minute}:${second}`, '2026-12-06'), { forceActive: true });
  return cleaner.activity === 'walking' && drone.activity === 'flying';
};
const minute = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0')).find(at => ['00', '01', '02', '03'].every(second => areMoving(at, second)));
const night = `/?debug&characters=on&clock=2026-12-06T23:${minute}`;

async function open(page, url) {
  await page.addInitScript(installFakeFrames);
  // The rounds read Date.now(): tie it to the fake frame clock, so a slow page does not move them on.
  await page.addInitScript(() => {
    const start = Date.now();
    Date.now = () => start + performance.now();
  });
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg, null, { polling: 100 });
}

function read(page) {
  return page.evaluate(() => Object.fromEntries(['cleaner', 'drone'].map(name => {
    const group = window.__dbg.characters[name];
    return [name, { visible: group.visible, position: group.position.toArray(), activity: group.userData.activity }];
  })));
}

async function photograph(page, info, name) {
  await page.evaluate(name => {
    const { characters, viewer } = window.__dbg;
    const { rig } = viewer;
    const target = characters[name].position.clone();
    if (name === 'cleaner') target.y += 0.6;
    viewer.setLightMode('day');
    // Keep the map's orthographic camera offset and frame the figure by zooming.
    rig.setPose(target);
    rig.pixelArt.setDensity(48, false);
    rig.updateDepth();
    rig.render();
  }, name);
  const clip = await page.locator('#canvas-container canvas').boundingBox();
  const image = await page.screenshot({ clip, path: info.outputPath(name + '.png'), style: '#ui-root { visibility: hidden }' });
  await info.attach(name, { body: image, contentType: 'image/png' });
}

test('forced night rounds move on the debug clock and both figures can be photographed', async ({ page }, info) => {
  await open(page, night);
  const first = await read(page);
  await page.evaluate(() => window.__step(4, 250));
  const next = await read(page);
  expect(next.cleaner.visible && next.drone.visible).toBe(true);
  expect(next.cleaner.activity).toBe('walking');
  expect(next.cleaner.position).not.toEqual(first.cleaner.position);
  expect(next.drone.activity).toBe('flying');
  expect(next.drone.position).not.toEqual(first.drone.position);
  for (const name of ['cleaner', 'drone']) await photograph(page, info, name);
});

test('reduced motion shows the figures at stops', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page, night);
  const still = await read(page);
  expect(still.cleaner.activity).toBe('paused');
  expect(still.drone.activity).toBe('docked');
  await page.evaluate(() => window.__step(4, 250));
  expect(await read(page)).toEqual(still);
});
