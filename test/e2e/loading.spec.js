import { expect, test } from '@playwright/test';

for (const [width, height] of [[390, 844], [1280, 800]]) {
  test(`LoadingScreen_At${width}_ShowsOneBigMarkBuildingItselfWithTheStageLineUnderIt`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.route('**/api/map', () => {});
    // The models are held too: without a server the app does not wait for the map, and the screen would leave.
    await page.route('**/*.glb*', () => {});
    await page.goto('/?organico=1');
    await page.locator('.loading-mark canvas').waitFor();
    // One read in the page: on a fast machine or a slow one the screen may leave between two of them.
    const shown = await page.evaluate(async () => {
      const screen = document.querySelector('.loading-screen');
      const canvas = screen.querySelector('.loading-mark canvas');
      const line = screen.querySelector('.loading-status');
      const rect = element => element.getBoundingClientRect().toJSON();
      const seen = { ground: getComputedStyle(screen).backgroundColor, mark: rect(canvas), line: rect(line), text: line.textContent };
      const first = canvas.toDataURL();
      await new Promise(resolve => setTimeout(resolve, 600));
      return { ...seen, isBuilding: canvas.toDataURL() !== first };
    });
    expect(shown).toMatchObject({ ground: 'rgb(0, 0, 0)', isBuilding: true });
    // Most of the width, with a margin each side, and the line under the mark.
    expect(shown.mark.width).toBeGreaterThan(width * 0.7);
    expect(shown.mark.x).toBeGreaterThanOrEqual(24);
    expect(shown.mark.right).toBeLessThanOrEqual(width - 24);
    expect(shown.line.y).toBeGreaterThanOrEqual(shown.mark.bottom);
    expect(shown.line.height).toBeGreaterThan(0);
    expect(shown.text).not.toBe('');
  });
}

test('Terrain tracks map and asset loading and closes after the first map render', async ({ page }) => {
  let releaseMap;
  let releaseAssets;
  const map = new Promise(resolve => { releaseMap = resolve; });
  const assets = new Promise(resolve => { releaseAssets = resolve; });
  await page.route('**/api/map', async route => {
    await map;
    await route.fulfill({ status: 404 });
  });
  await page.route('**/*.glb*', async route => {
    await assets;
    await route.continue();
  });
  await page.addInitScript(() => {
    // A frame that runs while the building label is up is a frame that paints it.
    const watch = () => {
      if (document.querySelector('.loading-status')?.textContent === 'Costruzione della scena') window.paintedBuildingStage = true;
      requestAnimationFrame(watch);
    };
    watch();
    let debug;
    Object.defineProperty(window, '__dbg', {
      get: () => debug,
      set(value) {
        debug = value;
        const render = value.viewer.rig.render;
        value.viewer.rig.render = function () {
          render.call(this);
          window.stageAtFirstRender ??= document.querySelector('.loading-screen')?.dataset.stage ?? '';
        };
      }
    });
  });

  const loading = page.locator('.loading-screen');
  try {
    await Promise.all([
      page.waitForRequest('**/*.glb*', { timeout: 5000 }),
      page.goto('/?debug&organico=1')
    ]);
    await expect(loading.getByRole('status')).toHaveText('Caricamento della mappa');
    await expect(page.locator('#map-loading')).toHaveCount(0);
    releaseMap();
    await expect(loading.getByRole('status')).toHaveText('Preparazione delle risorse');
    expect(await page.evaluate(() => window.stageAtFirstRender)).toBeUndefined();
    releaseAssets();
    await expect(loading).toHaveCount(0);
    expect(await page.evaluate(() => window.stageAtFirstRender)).toBe('scene');
    expect(await page.evaluate(() => window.paintedBuildingStage)).toBe(true);
  } finally {
    releaseMap();
    releaseAssets();
  }
});

// The screen's own fade is 360 ms. Waiting on the last dither made it leave 0.9 s after the scene on a free machine
// and 3 s or more on a busy one (measured on a build served locally). The ceiling is twice the fade: a CI frame
// that takes long delays the dither, not a timer, so the fixed screen stays under it and the slow one never does.
const LEAVE_AFTER_SCENE_CEILING_MS = 720;

test('Terrain leaves within its fade of the scene stage, without waiting for the last dither', async ({ page }) => {
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
  await page.addInitScript(() => {
    const watch = () => {
      const screen = document.querySelector('.loading-screen');
      if (!screen) return requestAnimationFrame(watch);
      new MutationObserver(() => { if (screen.dataset.stage === 'scene') window.sceneAt ??= performance.now(); }).observe(screen, { attributes: true });
      new MutationObserver((_, observer) => {
        if (document.contains(screen)) return;
        window.goneAt = performance.now();
        observer.disconnect();
      }).observe(document.documentElement, { childList: true, subtree: true });
    };
    watch();
  });
  await page.goto('/?organico=1');
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });
  const { sceneAt, goneAt } = await page.evaluate(() => ({ sceneAt: window.sceneAt, goneAt: window.goneAt }));
  expect(goneAt - sceneAt).toBeLessThan(LEAVE_AFTER_SCENE_CEILING_MS);
});

test('Terrain shows the localized map startup error', async ({ page }) => {
  await page.addInitScript(() => {
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
      return kind.includes('webgl') ? null : getContext.call(this, kind, ...args);
    };
  });
  // The language is the saved choice (the ?lang parameter is gone).
  await page.addInitScript(() => localStorage.setItem('bit4i.language', 'en'));
  await page.route('**/api/map', route => route.fulfill({ status: 404 }));
  await page.goto('/?organico=0');

  await expect(page.locator('.loading-screen').getByRole('status')).toHaveText('The map could not open in this browser.');
  await expect(page.locator('#map-loading')).toHaveCount(0);
});
