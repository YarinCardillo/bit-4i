import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_OFFICE } from './server/default-office.js';
import { findChromium } from './test/support/chromium.js';

// Browser drawing:
// - macOS draws WebGL on the GPU (Metal) by default: swiftshader there pegs the CPU, about 5 times slower.
// - Linux and CI draw with swiftshader, which gives the same pixels on every run.
// - The screenshot specs compare pixels against swiftshader baselines, so on the Mac with the GPU they
//   are skipped: let CI run them. SWIFTSHADER=1 forces swiftshader on the
//   Mac too (to regenerate baselines there). Always one worker.
const isSwiftshader = process.platform !== 'darwin' || process.env.SWIFTSHADER === '1';
const SCREENSHOT_SPECS = /default-look\.editor\.spec\.js$/;
if (!isSwiftshader && process.env.TEST_WORKER_INDEX === undefined) {
  console.warn('GPU drawing on macOS: the screenshot spec (default-look) is skipped. Run them in CI, or here with SWIFTSHADER=1.');
}

// Ports from the environment let two worktrees run the suite at the same time.
const PREVIEW_PORT = Number(process.env.BIT4I_E2E_PREVIEW_PORT ?? 4173);
// The editor tests run against the real server, on a data folder emptied at each run.
const EDITOR_PORT = Number(process.env.BIT4I_E2E_EDITOR_PORT ?? 5399);
const EDITOR_DATA = join(tmpdir(), `bit-4i-e2e-data-${EDITOR_PORT}`);
// The invented office with one model of its own, so that the editor's tests have one; BIT4I_OFFICE names another office.
const EDITOR_OFFICE = join(tmpdir(), `bit-4i-e2e-office-${EDITOR_PORT}`);
const makeEditorOffice = process.env.BIT4I_OFFICE ? 'true' : `rm -rf "${EDITOR_OFFICE}" && cp -R "${DEFAULT_OFFICE}" "${EDITOR_OFFICE}" && mkdir -p "${EDITOR_OFFICE}/models" && cp public/models/organico/chair.glb "${EDITOR_OFFICE}/models/our_chair.glb"`;
const editorToken = process.env.BIT4I_TEST_TOKEN ??= crypto.randomUUID();

export default defineConfig({
  testDir: 'test/e2e',
  timeout: 120_000,
  // In CI the suite is sharded by test, not by file; each shard still runs one test at a time.
  fullyParallel: !!process.env.CI,
  workers: 1,
  // A runner's CPU does the drawing, and now and then starves a page: a test that passes the second time is reported as flaky.
  retries: process.env.CI ? 1 : 0,
  // CI also writes per-test durations (file from PLAYWRIGHT_JSON_OUTPUT_NAME) to find the slow tests.
  reporter: process.env.CI ? [['list'], ['json']] : 'list',
  // The CI runner renders in software and slower; a stable screenshot needs more than 5 s there.
  expect: { timeout: process.env.CI ? 60_000 : 5_000, toHaveScreenshot: { maxDiffPixelRatio: 0 } },
  use: {
    headless: true,
    screenshot: process.env.CI ? 'only-on-failure' : 'off',
    // The editor and its tests are in Italian; a test of the English page sets its own locale.
    locale: 'it-IT',
    viewport: { width: 1440, height: 900 },
    launchOptions: {
      executablePath: findChromium(),
      args: isSwiftshader ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : ['--use-angle=metal']
    },
  },
  ...(!isSwiftshader && { testIgnore: SCREENSHOT_SPECS }),
  projects: [
    // The project build.
    { name: 'app', testMatch: /loading\.spec\.js/, use: { baseURL: `http://127.0.0.1:${PREVIEW_PORT}/` } },
    // The editor on the server: editing, saving, comments, changes from the agent.
    { name: 'editor', snapshotPathTemplate: 'test/screens/default-look/{arg}{ext}', testMatch: /editor\.spec\.js/, use: {
      baseURL: `http://127.0.0.1:${EDITOR_PORT}/`, extraHTTPHeaders: { authorization: 'Bearer ' + editorToken }
    } },
  ],
  // The build comes first: the editor's server serves the same dist/index.html.
  webServer: [
    {
      // BIT4I_E2E_PREBUILT: dist/ is already built, as when several shards share one checkout and must not build at once.
      command: `${process.env.BIT4I_E2E_PREBUILT ? '' : 'npx vite build && '}npx vite preview --host 127.0.0.1 --port ${PREVIEW_PORT} --strictPort`,
      url: `http://127.0.0.1:${PREVIEW_PORT}/`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `rm -rf ${EDITOR_DATA} && ${makeEditorOffice} && node server/server.js`,
      env: { BIT4I_PORT: String(EDITOR_PORT), BIT4I_DATA: EDITOR_DATA, BIT4I_OFFICE: process.env.BIT4I_OFFICE || EDITOR_OFFICE, BIT4I_WEATHER_URL: '', BIT4I_ADMIN_TOKEN: editorToken },
      url: `http://127.0.0.1:${EDITOR_PORT}/api/map`,
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
});
