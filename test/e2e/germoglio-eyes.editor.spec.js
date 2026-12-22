import { test, expect } from '@playwright/test';
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { VARIANTS } from '../../src/shared/agent-look.js';

const ORIGIN = 'http://eyes.test/';
const MAX_DIFFERENCE = 1; // px between the two eyes' distances to the head's edge, for a head that faces the camera
const SPECS = [{ isGame: true, species: 'mint cat' }, { species: 'bear' }, { species: 'frog' },
  ...Object.entries(VARIANTS).filter(([family]) => family !== 'germoglio').flatMap(([family, variants]) =>
    variants.map(species => ({ family, species, label: `${family} ${species}` })))];

test.beforeEach(async ({ page }) => {
  const { outputFiles } = await build({ entryPoints: [fileURLToPath(new URL('../support/eyes-harness.js', import.meta.url))],
    bundle: true, format: 'esm', write: false, outfile: 'eyes.js', logLevel: 'error' });
  await page.route(ORIGIN + '**', route => route.fulfill(route.request().url().endsWith('.js')
    ? { contentType: 'text/javascript', body: outputFiles[0].text }
    : { contentType: 'text/html', body: '<!doctype html><body style="margin:0"><script type="module" src="eyes.js"></script>' }));
  await page.goto(ORIGIN);
  await page.waitForFunction(() => window.isReady === true);
});

for (const density of [24, 48, 64]) for (const turn of [0, 40]) {
  test(`Eyes_AtDensity${density}Turn${turn}_SitOnTheHeadWhereItLooks`, async ({ page }) => {
    for (const spec of SPECS.filter(item => item.family !== 'macchinette')) {
      const seen = await page.evaluate(args => window.measureEyes(args), { spec, turn, density });
      expect(seen.eyes, `${spec.label ?? spec.species}: two eyes`).toBe(2);
      // Facing the camera the eyes are as far from the two edges of the head. Turned, they sit where the head looks, which is no longer
      // the middle of the head as seen: only that both stay on it, and (see test/unit/figure-eyes.test.js) on its horizontal line.
      if (turn === 0) {
        expect(Math.abs(seen.left - seen.right), `${spec.label ?? spec.species}: ${seen.left} px left, ${seen.right} px right`).toBeLessThanOrEqual(MAX_DIFFERENCE);
        expect(seen.tops[0], `${spec.label ?? spec.species}: level`).toBe(seen.tops[1]);
      } else expect(Math.min(seen.left, seen.right), `${spec.label ?? spec.species}: ${seen.left} px left, ${seen.right} px right`).toBeGreaterThanOrEqual(0);
    }
  });
}

// The Macchinette's eyes are fixed to its screen: inside it while it faces the camera, not drawn once it turns away.
for (const density of [24, 48, 64]) for (const turn of [0, 40, 90]) {
  test(`Eyes_MacchinetteAtDensity${density}Turn${turn}_StayInsideTheScreen`, async ({ page }) => {
    for (const spec of SPECS.filter(item => item.family === 'macchinette')) {
      const seen = await page.evaluate(args => window.measureEyes(args), { spec, turn, density });
      if (seen.eyes === 0) { expect(turn, `${spec.label}: eyes missing`).toBe(90); continue; }
      expect(seen.eyes, `${spec.label}: two eyes`).toBe(2);
      expect(seen.onScreen, `${spec.label}: eyes on the screen`).toBe(true);
      if (turn === 0) expect(seen.tops[0], `${spec.label}: level`).toBe(seen.tops[1]); // turned, they follow the screen's slope
    }
  });
}
