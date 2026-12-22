import { expect, test } from '@playwright/test';
import { installFakeFrames } from '../support/page-hooks.js';
import { routeOffice } from '../support/office.js';

async function openRoof(page) {
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/THREE.WebGLProgram|Shader Error/.test(message.text())) errors.push(message.text());
  });
  await routeOffice(page);
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
  await page.addInitScript(installFakeFrames);
  await page.goto('/?debug&clock=2026-12-14T12:00&weather=clear&screen=on');
  await page.waitForFunction(() => window.__dbg?.viewer.clockState, null, { polling: 100 });
  await page.addStyleTag({ content: 'body > :not(#canvas-container) { visibility: hidden !important; }' });
  return errors;
}

const measure = page => page.evaluate(() => {
  const { scene, viewer } = window.__dbg;
  const opacity = scene.getObjectByName('roof-chess').userData.coverOpacity;
  let draws = 0;
  // The last frame's draws, before the office TV is shot (once a second, in whichever frame is due): while a cover fades the pond's mirror is drawn again.
  const count = event => { draws = event.draws; };
  viewer.events.addEventListener('rendered', count);
  window.__step(30, 50);
  viewer.events.removeEventListener('rendered', count);
  return { draws, opacity: Array.from(opacity?.value ?? []) };
});

test('a standing character fades the whole pergola on a touch viewport with the same draw count', async ({ browser }, testInfo) => {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  try {
    const errors = await openRoof(page);
    await page.evaluate(() => {
      const { scene, viewer, controls, characters } = window.__dbg;
      const foliage = scene.getObjectByName('pergola-climbers');
      foliage.geometry.computeBoundingBox();
      const centre = foliage.geometry.boundingBox.getCenter(controls.target.clone());
      viewer.setPinsVisible(false);
      viewer.rig.cancelGlide();
      viewer.rig.pixelArt.setDensity(24, false);
      viewer.rig.setPose(centre.clone().setY(1.7));
      viewer.events.addEventListener('frame', () => {
        characters.cleaner.visible = true;
        characters.cleaner.position.copy(centre).setY(0);
      });
      characters.cleaner.userData.isCharacter = false;
    });
    const before = await measure(page);
    expect(before.draws).toBeGreaterThan(0);
    expect(before.opacity[1]).toBe(1);
    await page.screenshot({ path: testInfo.outputPath('pergola-before.png') });

    await page.evaluate(() => { window.__dbg.characters.cleaner.userData.isCharacter = true; });
    const after = await measure(page);
    expect(after.opacity[1]).toBeCloseTo(0.4);
    expect(after.opacity.slice(2)).toEqual(before.opacity.slice(2));
    expect(after.draws).toBe(before.draws);
    await page.screenshot({ path: testInfo.outputPath('pergola-character.png') });
    expect(errors).toEqual([]);
    console.log(`Pergola draws: ${before.draws} -> ${after.draws}`);
  } finally {
    await page.close();
  }
});

test('a desktop pointer fades only the hovered tree with the same draw count', async ({ page }, testInfo) => {
  const errors = await openRoof(page);
  // The cleaner and the drone come and go with the wall-clock minute: a figure arriving between the two readings adds draws.
  await page.evaluate(() => {
    const { viewer, characters } = window.__dbg;
    viewer.events.addEventListener('frame', () => { characters.cleaner.visible = characters.drone.visible = false; });
  });
  const at = await page.evaluate(() => {
    const { scene, viewer, controls } = window.__dbg;
    const geometry = scene.getObjectByName('roof-chess').geometry;
    const { coverId, position } = geometry.attributes;
    if (!coverId) return null;
    const lo = controls.target.clone().setScalar(Infinity), hi = lo.clone().setScalar(-Infinity);
    const point = lo.clone();
    for (let i = 0; i < coverId.count; i++) {
      if (coverId.getX(i) !== 2) continue;
      point.fromBufferAttribute(position, i);
      lo.min(point);
      hi.max(point);
    }
    const crown = lo.lerp(hi, 0.5);
    viewer.setPinsVisible(false);
    viewer.rig.cancelGlide();
    viewer.rig.pixelArt.setDensity(36, false);
    viewer.rig.setPose(crown);
    window.__step(4, 50);
    return viewer.toScreen(crown);
  });
  expect(at?.visible).toBe(true);
  const before = await measure(page);
  expect(before.opacity[2]).toBe(1);
  await page.screenshot({ path: testInfo.outputPath('tree-before.png') });

  await page.mouse.move(at.x, at.y);
  const after = await measure(page);
  expect(after.opacity[2]).toBeCloseTo(0.4);
  expect(after.opacity.filter(value => value < 1)).toHaveLength(1);
  expect(after.draws).toBe(before.draws);
  await page.screenshot({ path: testInfo.outputPath('tree-pointer.png') });

  await page.mouse.move(1, 1);
  expect((await measure(page)).opacity).toEqual(before.opacity);
  expect(errors).toEqual([]);
  console.log(`Tree draws: ${before.draws} -> ${after.draws}`);
});
