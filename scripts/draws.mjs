// BIT4I_CHROMIUM selects a Chromium executable. By default Playwright selects its own.
// BIT4I_BROWSER_LOCK optionally reserves a new lock directory. A held path fails immediately.
import { chromium } from '@playwright/test';
import { realpathSync } from 'node:fs';
import { mkdir, mkdtemp, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, preview } from 'vite';
import { installFakeFrames } from '../test/support/page-hooks.js';

const CEILING = 300;
const HOURS = ['12:00', '21:00'];
const VIEWPORT = { width: 4080, height: 2280 };
const WIDE_DENSITY = 12;
const SETTLE_FRAMES = 24;
const FRAME_MS = 100;
const FIXTURE_DATE = '2026-12-14';
// The TV films the whole office from 17 s into its 38 s cycle to 25 s (framingAt in map-screen.js); sample inside it.
const WIDE_PHASE_SECONDS = 18;

/** Resolve the Chromium launch options and optional lock directory for a draw run. */
export function drawOptions(env = process.env, platform = process.platform) {
  const isMetal = platform === 'darwin';
  return {
    lock: env.BIT4I_BROWSER_LOCK || undefined,
    launch: {
      executablePath: env.BIT4I_CHROMIUM || undefined,
      headless: true,
      args: isMetal ? ['--use-angle=metal'] : ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
      ...(isMetal && { ignoreDefaultArgs: ['--enable-unsafe-swiftshader'] }),
    },
  };
}

/** The budget is fewer than CEILING draws: a peak at the ceiling already fails. */
export function isOverBudget(peaks) {
  return Object.values(peaks).some(peak => peak >= CEILING);
}

/** The close-up peaks are budgeted; the whole-office TV peaks are printed for information and never fail the run. */
export function drawsReport(peaks, wide) {
  const list = values => Object.entries(values).map(([name, peak]) => `${name} ${peak}`).join(' / ');
  return {
    json: { ...peaks, wide, ceiling: CEILING },
    line: `${list(peaks)} (fewer than ${CEILING}); whole-office TV, informational, not budgeted: ${list(wide)}`,
    isOver: isOverBudget(peaks)
  };
}

/** Run a measurement while holding an exclusive directory lock, if requested. */
export async function withBrowserLock(lock, run) {
  if (!lock) return run();
  try {
    await mkdir(lock);
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error('BIT4I_BROWSER_LOCK is already held: ' + lock, { cause: error });
    }
    throw error;
  }
  try {
    return await run();
  } finally {
    await rmdir(lock);
  }
}

/**
 * Measure the widest desktop view at a fixed time with the office folder's map and TV. Reduced motion keeps the TV close up;
 * isWide measures a live TV update while it films the whole office.
 */
async function measure(browser, origin, hour, isWide) {
  const page = await browser.newPage({
    viewport: VIEWPORT,
    deviceScaleFactor: 1,
    reducedMotion: isWide ? 'no-preference' : 'reduce',
    timezoneId: 'Europe/Paris',
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => {
    if (/THREE.WebGLProgram|Shader Error|Render warm-up unavailable/.test(message.text())) errors.push(message.text());
  });
  try {
    const clock = `${FIXTURE_DATE}T${hour}`;
    await page.route('**/api/map', route => route.fulfill({ status: 404 }));
    await page.addInitScript(installFakeFrames);
    await page.addInitScript(fixed => {
      const RealDate = globalThis.Date;
      globalThis.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [fixed])); }
        static now() { return fixed; }
      };
    }, Date.parse(`${clock}:00+01:00`));
    await page.goto(`${origin}?debug&clock=${clock}&weather=clear&screen=on`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => globalThis.__dbg?.viewer.clockState, null, { polling: 100, timeout: 30_000 });
    const peak = await page.evaluate(({ isNight, density, frames, frameMs, wideSeconds }) => {
      const { viewer, renderer, controls, scene } = globalThis.__dbg;
      const { rig } = viewer;
      const { info } = renderer;
      if (info.autoReset) throw new Error('Expected whole-frame draw counters');
      if (viewer.isNight !== isNight) throw new Error('Unexpected clock state');
      const screen = scene.getObjectByName('map-screen');
      if (!screen) throw new Error('Expected the TV in the scene');

      viewer.setPinsVisible(false);
      rig.cancelGlide();
      const glass = scene.getObjectByName('roof-glass');
      if (glass) {
        glass.computeBoundingBox();
        rig.setPose(glass.boundingBox.getCenter(controls.target.clone()).setY(0));
      } else {
        viewer.tour.focusOverview();
      }
      rig.pixelArt.setDensity(density, false);
      if (wideSeconds) globalThis.__dbg.advance(wideSeconds);

      // The TV can draw before or after the scene pass. Include draws cleared by a
      // mid-frame counter reset, as well as draws still in the counter at frame end.
      const reset = info.reset;
      let callsBeforeReset = 0;
      info.reset = () => {
        callsBeforeReset += info.render.calls;
        reset();
      };
      let peak = 0;
      try {
        for (let frame = 0; frame < frames; frame++) {
          reset();
          callsBeforeReset = 0;
          globalThis.__step(1, frameMs);
          peak = Math.max(peak, callsBeforeReset + info.render.calls);
        }
      } finally {
        info.reset = reset;
      }
      if (!peak) throw new Error('No rendered frames to measure');
      if (!screen.visible) throw new Error('The TV did not draw during the measurement');
      return peak;
    }, { isNight: hour === '21:00', density: WIDE_DENSITY, frames: SETTLE_FRAMES, frameMs: FRAME_MS, wideSeconds: isWide ? WIDE_PHASE_SECONDS : 0 });
    if (errors.length) throw new Error(errors.join('\n'));
    return peak;
  } finally {
    await page.close();
  }
}

async function runDraws(launch) {
  const outDir = await mkdtemp(join(tmpdir(), 'bit4i-draws-'));
  const buildOptions = { build: { outDir }, logLevel: 'error' };
  try {
    await build(buildOptions);
    const server = await preview({
      ...buildOptions,
      preview: { host: '127.0.0.1', port: 0, open: false },
    });
    try {
      const browser = await chromium.launch(launch);
      try {
        const peaks = {}, wide = {};
        for (const hour of HOURS) {
          peaks[hour] = await measure(browser, server.resolvedUrls.local[0], hour, false);
          wide[hour] = await measure(browser, server.resolvedUrls.local[0], hour, true);
        }
        const report = drawsReport(peaks, wide);
        console.log(JSON.stringify(report.json));
        console.log(report.line);
        if (report.isOver) process.exitCode = 1;
      } finally {
        await browser.close();
      }
    } finally {
      await server.close();
    }
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { launch, lock } = drawOptions();
  await withBrowserLock(lock, () => runDraws(launch));
}
