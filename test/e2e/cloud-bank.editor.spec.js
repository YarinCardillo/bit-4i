import { test, expect } from '@playwright/test';
import { installFakeFrames } from '../support/page-hooks.js';
import { readFrame } from '../support/art-frame.js';
import { routeOffice } from '../support/office.js';

const BAND = 0.12; // share of the screen's height above its bottom edge that must be cloud, not facade
const VIEWS = {
  desktop: { viewport: { width: 1126, height: 900 } },
  phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }
};

/** The minimum zoom, dragged as far towards the bottom of the screen as the pan allows. */
function dragToBottomLimit() {
  const { viewer, controls, activeCamera: camera } = window.__dbg;
  viewer.tour.focusOverview();
  viewer.rig.cancelGlide();
  const down = controls.target.clone().set(0, -1, 0).applyQuaternion(camera.quaternion).setY(0).normalize();
  viewer.rig.setPose(controls.target.clone().addScaledVector(down, 1000));
  for (let frame = 0; frame < 6; frame++) window.__step(1, 100);
}

function setTowerShown(isShown) {
  const { scene } = window.__dbg;
  // A layer the camera does not draw: the roof sets `visible` again on every frame.
  for (const name of ['roof-tower', 'roof-tower-deep']) scene.getObjectByName(name).layers.set(isShown ? 0 : 31);
  for (let frame = 0; frame < 2; frame++) window.__step(1, 100);
}

for (const [device, options] of Object.entries(VIEWS)) {
  test.describe(`cloud bank, ${device}`, () => {
    test.use(options);

    test(`at minimum zoom and the bottom drag limit the facade is gone into the clouds above the ${device} screen edge`, async ({ page }) => {
      await page.addInitScript(installFakeFrames);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await routeOffice(page);
      await page.route('**/api/map', route => route.fulfill({ status: 404 }));
      await page.goto('/?debug&clock=2026-12-14T10:00&weather=clear');
      await expect.poll(() => page.evaluate(() => {
        window.__step?.(1);
        return Boolean(window.__dbg?.scene.getObjectByName('roof-tower-deep')) && !document.querySelector('.loading-screen');
      }), { timeout: 90_000 }).toBe(true);

      await page.evaluate(dragToBottomLimit);
      const shown = await page.evaluate(readFrame);
      await page.evaluate(setTowerShown, false);
      const hidden = await page.evaluate(readFrame);

      // Rows run from the bottom of the frame.
      const band = shown.width * Math.floor(shown.height * BAND);
      const facadePixels = shown.luma.slice(0, band).filter((luma, i) => Math.abs(luma - hidden.luma[i]) > 1).length;
      expect(shown.luma.slice(band).some((luma, i) => Math.abs(luma - hidden.luma[band + i]) > 1), 'the facade is on screen higher up').toBe(true);
      expect(facadePixels, 'facade pixels showing in the band above the bottom edge').toBe(0);
    });
  });
}
