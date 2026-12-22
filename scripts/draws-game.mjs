// Peak draw calls with the live game: a real game server, agents signed in and at work, the roof-glass
// framing of `npm run draws`. Reports the peak and the mean CPU time of the render calls per frame at 0, 10 and 30 agents, and
// exits non-zero when any phase reaches the 300 draw ceiling.
// BIT4I_CHROMIUM selects a Chromium executable. By default Playwright selects its own.
import { chromium } from '@playwright/test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { installFakeFrames } from '../test/support/page-hooks.js';
import { drawOptions } from './draws.mjs';

const CEILING = 300;
const AGENT_COUNTS = [0, 10, 30];
const HOURS = ['12:00', '21:00'];
const VIEWPORT = { width: 4080, height: 2280 };
const WIDE_DENSITY = 12;
const SETTLE_FRAMES = 24;
const FRAME_MS = 100;
const FIXTURE_DATE = '2026-12-14';
const SPAWN_STEPS = 6;
const ROOT = fileURLToPath(new URL('..', import.meta.url));

/** The environment for the temporary server: no deployment setting reaches it. Only the browser choice stays. */
export function isolatedServerEnv(env) {
  const kept = new Set(['BIT4I_CHROMIUM', 'BIT4I_BROWSER_LOCK']);
  return Object.fromEntries(Object.entries(env).filter(([key]) => !key.startsWith('BIT4I_') || kept.has(key)));
}

/** One init script: the real clock is kept before the fake frames replace it. */
export function clockInitScript() {
  return `globalThis.__realNow = performance.now.bind(performance);\n(${installFakeFrames.toString()})();`;
}

async function measure(browser, base, hour, agents) {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 1, reducedMotion: 'reduce', timezoneId: 'Europe/Paris' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  try {
    const clock = `${FIXTURE_DATE}T${hour}`;
    await page.addInitScript(clockInitScript()); // the real clock is kept for the CPU timing
    await page.addInitScript(fixed => {
      const RealDate = globalThis.Date;
      globalThis.Date = class extends RealDate {
        constructor(...args) { super(...(args.length ? args : [fixed])); }
        static now() { return fixed; }
      };
    }, Date.parse(`${clock}:00+01:00`));
    await page.goto(`${base}/?debug&clock=${clock}&weather=clear&screen=on`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => globalThis.__dbg?.viewer.clockState, null, { polling: 100, timeout: 60_000 });
    await page.waitForSelector('.game-nav button', { timeout: 30_000 });
    await page.click('.game-nav button'); // the Feed panel, as a player has it
    // The viewer applies the server's snapshot on its own schedule: step frames until every agent has a rig
    // in the scene and the crowd draws instances, so a row never measures an empty scene.
    await page.waitForFunction(expected => {
      globalThis.__step(1, 100);
      const { scene } = globalThis.__dbg;
      const rigs = scene.children.filter(o => o.name.startsWith('agent:')).length;
      const instances = (scene.getObjectByName('creature-crowd')?.children ?? []).reduce((sum, m) => sum + (m.visible ? m.count : 0), 0);
      return rigs === expected && (expected === 0 || instances > 0);
    }, agents, { polling: 100, timeout: 60_000 });
    const result = await page.evaluate(async ({ density, frames, frameMs, spawnSteps }) => {
      const { viewer, renderer, controls, scene } = globalThis.__dbg;
      const { rig } = viewer;
      const { info } = renderer;
      const game = await (await fetch('/api/game')).json();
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
      globalThis.__step(spawnSteps, frameMs); // let the creatures spawn
      // Include draws cleared by a mid-frame counter reset, as `npm run draws` does.
      const reset = info.reset;
      let callsBeforeReset = 0;
      info.reset = () => { callsBeforeReset += info.render.calls; reset(); };
      // CPU time of the renderer's own calls, which the draw count drives. The step itself waits a frame.
      const render = renderer.render;
      let peak = 0, renderMs = 0;
      renderer.render = function (...args) {
        const started = globalThis.__realNow();
        render.apply(this, args);
        renderMs += globalThis.__realNow() - started;
      };
      try {
        for (let frame = 0; frame < frames; frame++) {
          reset();
          callsBeforeReset = 0;
          globalThis.__step(1, frameMs);
          peak = Math.max(peak, callsBeforeReset + info.render.calls);
        }
      } finally {
        info.reset = reset;
        renderer.render = render;
      }
      return { peak, cpuRenderMs: Math.round(renderMs / frames * 10) / 10, present: game.creatures.filter(c => c.isPresent).length };
    }, { density: WIDE_DENSITY, frames: SETTLE_FRAMES, frameMs: FRAME_MS, spawnSteps: SPAWN_STEPS });
    if (errors.length) throw new Error(errors.join('\n'));
    return result;
  } finally {
    await page.close();
  }
}

async function run() {
  const dataDir = await mkdtemp(join(tmpdir(), 'bit4i-draws-game-data-'));
  const dist = await mkdtemp(join(tmpdir(), 'bit4i-draws-game-dist-'));
  const cleanups = [];
  let server, browser;
  try {
    await build({ root: ROOT, build: { outDir: dist, emptyOutDir: true }, logLevel: 'error' });
    const config = join(dataDir, 'instance.mjs');
    await writeFile(config, `export const secret = 'draws-game-secret';
export const issuerUrl = 'https://game.test';
export const sendLink = (email, url) => globalThis.bit4iSend(email, url);
export const instance = { allowedDomains: ['blue.test', 'red.test'], zone: 'Europe/Paris', location: { lat: 48, lon: 2 } };
`);
    const clean = isolatedServerEnv(process.env);
    for (const key of Object.keys(process.env)) if (!(key in clean)) delete process.env[key];
    Object.assign(process.env, { BIT4I_INSTANCE: config, BIT4I_ADMIN_TOKEN: 'draws-game-admin-token', BIT4I_DATA: dataDir,
      BIT4I_DIST: dist, BIT4I_PORT: '0', BIT4I_HOST: '127.0.0.1', BIT4I_WEATHER_URL: '', BIT4I_TRUST_PROXY: '1' });
    ({ server } = await import('../server/server.js'));
    const { connector } = await import('../test/unit/agent-fixture.js');
    const client = await connector({ after: f => cleanups.push(f) }, undefined, { owner: server });
    globalThis.bit4iSend = client.deliverLink;
    // Each agent signs in from its own address, so no sign-in rate limit applies.
    let caller = 1;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (url, options = {}) => realFetch(url, String(url).startsWith(client.base)
      ? { ...options, headers: { ...options.headers, 'x-forwarded-for': '192.0.2.' + (caller % 250 + 1) } } : options);
    let seeded = 0;
    async function seedTo(count) {
      for (; seeded < count; seeded++) {
        caller = seeded + 1;
        const tokens = await client.login(`agent${seeded}@${seeded % 2 ? 'red' : 'blue'}.test`);
        const result = await client.rpc(tokens.access_token, 'tools/call', { name: 'set_intent', arguments: { requestId: 'work' + seeded, intent: { kind: 'work' } } });
        if (result.isError) throw new Error('set_intent failed: ' + JSON.stringify(result));
      }
    }
    browser = await chromium.launch(drawOptions().launch);
    const rows = [];
    for (const agents of AGENT_COUNTS) {
      await seedTo(agents);
      for (const hour of HOURS) {
        const row = { agents, hour, ...await measure(browser, client.base, hour, agents) };
        if (row.present !== agents) throw new Error(`Expected ${agents} present agents, saw ${row.present}`);
        rows.push(row);
        console.log(JSON.stringify(row));
      }
    }
    const over = rows.filter(row => row.peak >= CEILING);
    for (const row of over) console.error(`${row.agents} agents at ${row.hour}: ${row.peak} draws (ceiling ${CEILING})`);
    process.exitCode = over.length ? 1 : 0;
  } finally {
    await browser?.close();
    for (const cleanup of cleanups) await cleanup();
    await rm(dataDir, { recursive: true, force: true });
    await rm(dist, { recursive: true, force: true });
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await run();
  process.exit(process.exitCode ?? 0); // the game server keeps timers alive
}
