// The start of a page while the server is being released: nobody has to touch it.
import { test, expect } from '@playwright/test';

const LEAVE_TIMEOUT_MS = 90_000;
const loading = page => page.locator('.loading-screen');
const reload = page => loading(page).getByRole('button', { name: 'Ricarica', exact: true });

/** Answers /api/map as a server in the middle of a release for `failures` times: down, the version before, unreachable. */
async function release(page, failures) {
  const seen = { asked: 0, folder: 0 };
  await page.route('**/office-folder.json', route => { seen.folder++; return route.continue(); });
  await page.route('**/api/map', async route => {
    if (++seen.asked > failures) return route.continue();
    if (seen.asked % 3 === 1) return route.fulfill({ status: 502, body: 'Bad gateway' });
    if (seen.asked % 3 === 0) return route.abort();
    return route.fulfill({ json: { ...await (await route.fetch()).json(), office: undefined } });
  });
  return seen;
}

for (const [name, url] of [['page', '/?debug'], ['TV', '/?tv=1&debug']]) {
  test(`the map fails three times, then answers: the ${name} opens by itself`, async ({ page }) => {
    const seen = await release(page, 3);
    await page.goto(url);
    await expect.poll(() => seen.asked, { timeout: 30_000 }).toBeGreaterThan(1);
    await expect(loading(page)).toBeVisible();
    await expect(loading(page)).toHaveCount(0, { timeout: LEAVE_TIMEOUT_MS });
    expect(await page.evaluate(() => Boolean(window.__dbg?.viewer))).toBe(true);
    expect(seen).toEqual({ asked: 4, folder: 0 });
  });
}

test('after a minute without the map the page offers Reload and goes on asking; a TV only goes on', async ({ page, context }) => {
  const tv = await context.newPage();
  for (const [screen, url, buttons] of /** @type {const} */ ([[page, '/', 1], [tv, '/?tv=1', 0]])) {
    let isBack = false, asked = 0;
    await screen.clock.install();
    await screen.route('**/api/map', route => { asked++; return isBack ? route.continue() : route.fulfill({ status: 503 }); });
    await screen.goto(url);
    await expect.poll(() => asked).toBeGreaterThan(0);
    await expect(reload(screen)).toHaveCount(0);
    await screen.clock.fastForward(61_000);
    await expect(reload(screen)).toHaveCount(buttons);
    const before = asked;
    await expect.poll(() => asked, { timeout: 15_000 }).toBeGreaterThan(before);
    isBack = true;
    await expect(loading(screen)).toHaveCount(0, { timeout: LEAVE_TIMEOUT_MS });
    await screen.close(); // a map left open draws on, and starves the next page where the CPU does the drawing
  }
});

test('a TV whose start fails reloads by itself', async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    if (sessionStorage.getItem('hasFailed')) return;
    sessionStorage.setItem('hasFailed', '1');
    const getContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...args) { return kind.includes('webgl') ? null : getContext.call(this, kind, ...args); };
  });
  await page.goto('/?tv=1');
  await expect(loading(page).getByRole('status')).toHaveText('Impossibile aprire la mappa in questo browser.', { timeout: 30_000 });
  const reloaded = page.waitForEvent('load');
  await page.clock.fastForward(31_000);
  await reloaded;
  await expect(loading(page)).toHaveCount(0, { timeout: LEAVE_TIMEOUT_MS });
});

test('a page still waiting for its map reloads when the server has another version', async ({ page }) => {
  let loads = 0, isBack = false;
  page.on('load', () => { loads++; });
  await page.clock.install();
  await page.route('**/api/map', route => (isBack ? route.continue() : route.fulfill({ status: 503 })));
  await page.goto('/');
  await expect.poll(() => loads).toBe(1);
  await page.route('**/version.json', route => route.fulfill({ json: { id: 'the version before' } }));
  await page.clock.fastForward(31_000);
  await expect.poll(() => loads, { timeout: 15_000 }).toBe(2);
  isBack = true;
  await expect(loading(page)).toHaveCount(0, { timeout: LEAVE_TIMEOUT_MS });
});
