import { test, expect } from '@playwright/test';
import { installFakeFrames } from '../support/page-hooks.js';

const URL = '/?debug&agents=1&demo=1&clock=2026-12-09T10:30'; // demo: the four invented agents, as the server has none

test('all four agent species are drawn as Germogli, without downloading models', async ({ page }) => {
  const modelRequests = [];
  page.on('request', request => {
    if (request.url().includes('/models/creature/')) modelRequests.push(request.url());
  });
  await page.route('**/api/agents', route => route.fulfill({ json: [] }));
  await page.goto(`${URL}&draw=off`);
  await page.waitForFunction(() => window.__dbg?.agents?.list().length === 4);
  expect(await page.evaluate(() => window.__dbg.scene.children.filter(node => node.name === 'agent')
    .map(figure => Boolean(figure.getObjectByName('ear_l') && figure.getObjectByName('arm_l'))))).toEqual(Array(4).fill(true));
  expect(modelRequests).toEqual([]);
});

/** Init script: the same random numbers in every run, so the agents start, walk and meet in the same places. */
function installFixedRandom() {
  let state = 1;
  Math.random = () => {
    state = Math.imul(state, 48271) % 0x7fffffff;
    if (state < 0) state += 0x7fffffff;
    return state / 0x7fffffff;
  };
}

async function open(page, url = URL) {
  await page.addInitScript(installFakeFrames);
  await page.addInitScript(installFixedRandom);
  await page.goto(url);
  await page.waitForFunction(() => window.__dbg?.agents?.list().length, null, { polling: 100 });
  await page.evaluate(() => {
    const { agents, viewer } = window.__dbg;
    const { render } = viewer.rig;
    window.agentOf = id => agents.list().find(agent => agent.id === id);
    /** Runs the map until the check holds, drawing only the last frame; returns the seconds it took. */
    window.until = async (check, seconds = 120) => {
      let frames = 0;
      viewer.rig.render = () => {};
      while (!check() && frames < seconds * 20) {
        window.__step(1, 50);
        frames++;
        for (let i = 0; i < 5; i++) await null;
      }
      viewer.rig.render = render;
      window.__step(1, 50);
      return frames / 20;
    };
  });
}

/** Under a loaded CI machine the stubbed list can take longer than the 10 s the app waits for it: these tests are
 * about what the map shows, not about that timeout, so they give it more room. */
const patientRequests = page => page.addInitScript(() => {
  const timeout = AbortSignal.timeout.bind(AbortSignal);
  AbortSignal.timeout = ms => timeout(ms * 30);
});

/** The label boxes on screen, and whether any two of them touch. */
const labels = page => page.evaluate(() => {
  const boxes = [...document.querySelectorAll('.agent-tag, .agent-bubble')]
    .filter(element => !element.hidden && element.style.visibility !== 'hidden')
    .map(element => element.getBoundingClientRect());
  const hasOverlap = boxes.some((a, i) => boxes.slice(i + 1).some(b => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
  const isInside = boxes.every(box => box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight);
  return { count: boxes.length, hasOverlap, isInside, bubbles: [...document.querySelectorAll('.agent-bubble:not([hidden])')].map(({ textContent }) => textContent) };
});

test('the demo agents are busy, and a conversation happens in one place', async ({ page }) => {
  await open(page);
  expect(await page.evaluate(() => window.__dbg.agents.list().length)).toBe(4);
  await page.evaluate(async () => {
    const { agents } = window.__dbg;
    const [, , a, b] = agents.list(); // the first demo talk is between the other two
    window.pair = [a.id, b.id];
    window.places = [];
    // The demo talks go on meanwhile: only this meeting's lines count.
    agents.events.addEventListener('line', ({ text }) => {
      if (text.includes('Hello')) window.places.push(window.pair.map(id => window.agentOf(id).position).map(({ x, z }) => ({ x, z })));
    });
    agents.meet(a.id, b.id).then(async meeting => {
      await meeting.say(a.id, '<b>Hello</b>');
      await meeting.say(b.id, 'Hello to you');
      agents.events.addEventListener('meetend', () => { window.isOver = true; });
      meeting.end();
    });
    await window.until(() => window.agentOf(a.id).text === '<b>Hello</b>');
    const { rig } = window.__dbg.viewer;
    rig.setPose(rig.controls.target.clone().copy(a.position));
    window.__step(1, 50);
  });
  const shown = await labels(page);
  expect(shown).toMatchObject({ hasOverlap: false, isInside: true });
  expect(shown.count).toBeGreaterThanOrEqual(3);
  expect(shown.bubbles).toContain('<b>Hello</b>');
  const end = await page.evaluate(async () => {
    await window.until(() => window.isOver);
    const { places, pair } = window;
    return { places, activities: pair.map(id => window.agentOf(id).activity) };
  });
  expect(end.places.length).toBe(2);
  expect(end.places[1]).toEqual(end.places[0]);
  const [[a, b]] = end.places;
  expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeCloseTo(1.1, 1);
  // Both leave at once.
  for (const activity of end.activities) expect(['talk', 'listen']).not.toContain(activity);
});

test('an order sends the agent to eat at a run and an announcement shows to everybody', async ({ page }) => {
  await open(page);
  const result = await page.evaluate(async () => {
    const { agents } = window.__dbg;
    const { id } = agents.list()[1];
    let isDone = false;
    agents.order(id, 'eat', { pace: 'run' }).then(() => { isDone = true; });
    // Queued behind the meal: asked afterwards, it would wait out a demo talk that had claimed the agent meanwhile.
    agents.announce(id, 'To everyone');
    await window.until(() => window.agentOf(id).activity === 'eat');
    const { activity } = window.agentOf(id);
    await window.until(() => isDone);
    const after = window.agentOf(id).activity;
    await window.until(() => window.agentOf(id).text === 'To everyone', 60);
    return { activity, after, isLoud: Boolean(document.querySelector('.agent-bubble.is-loud:not([hidden])')) };
  });
  expect(result.activity).toBe('eat');
  expect(result.after).not.toBe('eat');
  expect(result.isLoud).toBe(true);
  expect(await labels(page)).toMatchObject({ hasOverlap: false, isInside: true });
});

test('reduced motion moves agents without walking, and the map has none without the flag', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await open(page);
  const { walks, heights } = await page.evaluate(async () => {
    let walks = 0;
    const heights = new Set();
    await window.until(() => {
      for (const { activity, position } of window.__dbg.agents.list()) {
        if (activity === 'walk') walks++;
        heights.add(position.y.toFixed(2));
      }
      return false;
    }, 60);
    return { walks, heights: [...heights].sort() };
  });
  expect(walks).toBe(0);
  expect(heights.every(height => ['0.00', '0.19'].includes(height))).toBe(true);
  await page.goto('/?debug');
  await page.waitForFunction(() => window.__dbg, null, { polling: 100 });
  expect(await page.evaluate(() => Boolean(window.__dbg.agents || window.__dbg.scene.getObjectByName('agent')))).toBe(false);
});

test('a list the server fails to give shows no agents, not invented ones in their place', async ({ page }) => {
  let asked = 0;
  await page.route('**/api/agents', route => { asked++; return route.fulfill({ status: 500, json: { error: 'down' } }); });
  await page.goto('/?debug&agents=1&draw=off');
  await page.waitForFunction(() => window.__dbg?.editor, null, { polling: 100 });
  await expect.poll(() => asked).toBeGreaterThan(0);
  await page.waitForTimeout(1000); // the answer is handled in the next tasks
  expect(await page.evaluate(() => window.__dbg.agents.list())).toEqual([]);
});

test('a list with broken entries still shows the map and the agents that can be shown', async ({ page }) => {
  const name = 'A name far too long for a tag '.repeat(8);
  await page.route('**/api/agents', route => route.fulfill({ json: [null, { name: 'nobody' }, { id: 'x', name, job: 'sales' }] }));
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await patientRequests(page);
  await page.goto('/?debug&agents=1&draw=off');
  await page.waitForFunction(() => window.__dbg?.agents?.list().length === 1 && window.__dbg.editor, null, { polling: 100 });
  const tag = page.locator('.agent-tag');
  await expect(tag).toHaveText(name);
  expect(await tag.evaluate(element => element.offsetWidth)).toBeLessThanOrEqual(200);
  expect(errors).toEqual([]);
});

test('the map opens while the list of agents is still on its way', async ({ page }) => {
  let answer;
  const asked = new Promise(resolve => { answer = resolve; });
  await page.route('**/api/agents', async route => { await asked; await route.fulfill({ json: [{ id: 'late', name: 'Late', job: 'code' }] }); });
  await patientRequests(page);
  await page.goto('/?debug&agents=1&draw=off');
  await page.waitForFunction(() => window.__dbg?.editor, null, { polling: 100 });
  expect(await page.evaluate(() => window.__dbg.agents.list())).toEqual([]);
  answer();
  await page.waitForFunction(() => window.__dbg.agents.list()[0]?.id === 'late', null, { polling: 100 });
});
