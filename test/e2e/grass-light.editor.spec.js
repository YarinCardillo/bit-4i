import { test, expect } from "@playwright/test";
import { installFakeFrames } from "../support/page-hooks.js";
import { office, officeTime, routeOffice } from '../support/office.js';

// ?grass=on keeps the tufts on the software renderer, which skips them by default.
const NIGHT = "/?debug&grass=on&screen=on&clock=2026-12-14T21:00&weather=clear";
const [gardenWest, gardenNorth] = office.roof.zones.southGarden;
const VIEW = { x: gardenWest + 19, z: gardenNorth + 5.6, density: 16 }; // the roof garden by the pond, a lamp on its path
const CHANGED = 24; // levels of difference that mark a pixel the tufts drew
const MIN_PIXELS = 100;

test.use({ viewport: { width: 940, height: 600 }, timezoneId: "Europe/Paris", reducedMotion: "reduce" });

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(officeTime("21:00", "2026-12-14"));
  await page.addInitScript(installFakeFrames);
  await routeOffice(page);
  await page.route("**/api/map", route => route.fulfill({ status: 404 }));
});

test("at night the tufts near a lamp are warm like the lawn they stand on, and stay cool away from it", async ({ page }) => {
  await page.goto(NIGHT);
  await page.waitForFunction(() => window.__dbg?.viewer.clockState && window.__dbg.scene.getObjectByName("roof-pool"), null, { polling: 100 });
  const { lit, warmLit, dark, coolDark } = await page.evaluate(({ x, z, density, changedLevels }) => {
    const { viewer, renderer, scene, controls } = window.__dbg;
    const { rig } = viewer;
    rig.cancelGlide();
    rig.pixelArt.setDensity(density, false);
    rig.setPose(controls.target.clone().set(x, -0.2, z));
    const grass = [];
    scene.traverse(o => { if (o.name === "grass" && o.isInstancedMesh) grass.push(o); });
    const shoot = () => {
      window.__step(4, 100);
      const { upscaleTarget: target } = rig.pixelArt;
      const pixels = new Uint8Array(target.width * target.height * 4);
      renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, pixels);
      return pixels;
    };
    const withGrass = shoot();
    const wasVisible = grass.map(g => g.visible);
    grass.forEach(g => { g.visible = false; });
    const bare = shoot();
    grass.forEach((g, i) => { g.visible = wasVisible[i]; });
    const out = { lit: 0, warmLit: 0, dark: 0, coolDark: 0 };
    for (let i = 0; i < bare.length; i += 4) {
      const changed = Math.max(Math.abs(withGrass[i] - bare[i]), Math.abs(withGrass[i + 1] - bare[i + 1]), Math.abs(withGrass[i + 2] - bare[i + 2])) > changedLevels;
      if (!changed) continue;
      const isWarm = withGrass[i] >= withGrass[i + 2];
      if (bare[i] > bare[i + 2] * 1.25 && bare[i] > 60) { out.lit++; if (isWarm) out.warmLit++; }
      else if (bare[i + 2] > bare[i]) { out.dark++; if (!isWarm) out.coolDark++; }
    }
    return out;
  }, { ...VIEW, changedLevels: CHANGED });
  expect(lit).toBeGreaterThan(MIN_PIXELS);
  expect(dark).toBeGreaterThan(MIN_PIXELS);
  expect(warmLit / lit).toBeGreaterThan(0.7);
  expect(coolDark / dark).toBeGreaterThan(0.9);
});
