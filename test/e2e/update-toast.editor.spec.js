import { test, expect } from '@playwright/test';

const notice = page => page.getByText('Nuova versione disponibile', { exact: true });
const updateButton = page => page.getByRole('button', { name: 'Aggiorna', exact: true });
const versionResponse = response => new URL(response.url()).pathname === '/version.json';

async function openWithPublication(page, request, query = '') {
  const { id } = await (await request.get('/version.json')).json();
  expect(id).toBeTruthy();
  let published = id;
  await page.route('**/version.json', route => route.fulfill({ json: { id: published } }));
  await Promise.all([
    page.waitForResponse(versionResponse),
    page.goto('/' + query)
  ]);
  await expect(notice(page)).toBeHidden();

  return async (event = 'visibilitychange') => {
    published = id + '-published';
    await page.evaluate(type => {
      if (type === 'pageshow') window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
      else document.dispatchEvent(new Event('visibilitychange'));
    }, event);
    await expect(notice(page)).toBeVisible();
    await expect(updateButton(page)).not.toBeFocused();
  };
}

async function dismissUpdate(page, click = () => updateButton(page).click()) {
  const confirmation = page.waitForEvent('dialog').then(async dialog => {
    const type = dialog.type();
    const message = dialog.message();
    await dialog.dismiss();
    expect(type).toBe('confirm');
    expect(message).toContain('modifiche non salvate');
  });
  await Promise.all([confirmation, click()]);
  await expect(notice(page)).toBeVisible();
}

test('a published build reloads the clean editor and keeps its saved settings and cookie', async ({ page, request }) => {
  const publish = await openWithPublication(page, request);
  const settings = page.getByRole('button', { name: 'Vista', exact: true });
  await settings.click();
  const night = page.getByRole('radio', { name: 'Notte', exact: true });
  await night.click();
  await expect(night).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('dialog', { name: 'Vista' }).getByRole('button', { name: 'Chiudi' }).click();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('bit-4i.view'))?.lightMode)).toBe('night');
  await page.context().addCookies([{ name: 'update-session-fixture', value: 'session', url: page.url(), httpOnly: true }]);

  await publish('pageshow');
  const dialogs = [];
  page.on('dialog', async dialog => {
    dialogs.push(dialog.message());
    await dialog.accept();
  });
  const url = page.url();
  await Promise.all([
    page.waitForEvent('framenavigated', frame => frame === page.mainFrame()),
    updateButton(page).click()
  ]);
  expect(page.url()).toBe(url);
  expect(await page.evaluate(() => performance.getEntriesByType('navigation')[0].type)).toBe('reload');
  expect(dialogs).toEqual([]);
  await settings.click();
  await expect(night).toHaveAttribute('aria-checked', 'true');
  expect(await page.context().cookies()).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: 'update-session-fixture', value: 'session', httpOnly: true })
  ]));
});

test('cancelling an update preserves an in-flight map edit and keeps Aggiorna available', async ({ page, request }) => {
  const publish = await openWithPublication(page, request, '?debug&draw=off');
  const { rev } = await (await request.get('/api/map')).json();
  const releaseWrite = Promise.withResolvers();
  await page.route('**/api/map/ops', async route => {
    await releaseWrite.promise;
    await route.fulfill({ json: { rev: rev + 1 } });
  });
  try {
    const [, id] = await Promise.all([
      page.waitForRequest('**/api/map/ops'),
      page.evaluate(() => {
        const { store } = window.__dbg.editor;
        const desk = store.map.zones.flatMap(zone => zone.blocks).find(block => block.kind === 'desk');
        store.commit([{ op: 'update', id: desk.id, set: { label: 'Unsaved desk' } }]);
        return desk.id;
      })
    ]);

    await publish();
    await dismissUpdate(page);
    expect(await page.evaluate(id => window.__dbg.editor.store.entry(id).label, id)).toBe('Unsaved desk');
    await expect(updateButton(page)).toBeEnabled();
  } finally {
    releaseWrite.resolve();
  }
  await expect(page.getByRole('status').filter({ hasText: 'Salvato' })).toBeVisible();
  await expect(notice(page)).toBeVisible();
});

test('cancelling an update preserves an uncommitted inspector field', async ({ page, request }) => {
  const publish = await openWithPublication(page, request, '?debug&draw=off');
  await page.getByRole('button', { name: 'Modifica', exact: true }).click();
  await page.evaluate(() => {
    const { store, selection } = window.__dbg.editor;
    const desk = store.map.zones.flatMap(zone => zone.blocks).find(block => block.kind === 'desk');
    selection.set([desk.id]);
  });
  await page.getByRole('button', { name: 'Proprietà', exact: true }).click();
  const name = page.getByRole('textbox', { name: 'Nome', exact: true });
  await name.fill('Uncommitted desk name');
  await publish();

  // Keep the text field focused so it cannot commit on blur before the reload guard checks it.
  await dismissUpdate(page, () => updateButton(page).evaluate(button => button.click()));
  await expect(name).toHaveValue('Uncommitted desk name');
  await expect(page.getByRole('status').filter({ hasText: 'Salvato' })).toBeVisible();

  const confirmed = page.waitForEvent('dialog').then(dialog => dialog.accept());
  await Promise.all([
    confirmed,
    page.waitForEvent('framenavigated', frame => frame === page.mainFrame()),
    updateButton(page).evaluate(button => { setTimeout(() => button.click(), 0); })
  ]);
  await expect(name).toBeHidden();
});

test('a TV reloads by itself for a published build, with no update toast', async ({ page, request }) => {
  const { id } = await (await request.get('/version.json')).json();
  let published = id;
  // The new build is announced once: the reloaded page would otherwise keep reloading.
  await page.route('**/version.json', route => {
    const served = published;
    published = id;
    return route.fulfill({ json: { id: served } });
  });
  await Promise.all([page.waitForResponse(versionResponse), page.goto('/?debug&draw=off&tv=1')]);
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });

  published = id + '-published';
  await Promise.all([
    page.waitForEvent('framenavigated', { predicate: frame => frame === page.mainFrame(), timeout: 15_000 }),
    page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  ]);
  await expect.poll(() => page.evaluate(() => performance.getEntriesByType('navigation')[0].type)).toBe('reload');
  await expect(notice(page)).toBeHidden();
});

test('a TV still on the old build after reloading waits minutes before reloading for the same id', async ({ page, request }) => {
  const { id } = await (await request.get('/version.json')).json();
  let published = id;
  await page.route('**/version.json', route => route.fulfill({ json: { id: published } }));
  await page.clock.install();
  await Promise.all([page.waitForResponse(versionResponse), page.goto('/?debug&draw=off&tv=1')]);
  await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: 90_000 });

  let loads = 0;
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) loads++; });
  // The release is half done: the new id is announced, the page served is still the old build.
  published = id + '-published';
  const recheck = () => Promise.all([
    page.waitForResponse(versionResponse),
    page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
  ]);
  const reloadedPageChecked = page.waitForEvent('framenavigated').then(() => page.waitForResponse(versionResponse));
  await recheck();
  await reloadedPageChecked;
  await page.waitForTimeout(3_000);
  expect(loads).toBe(1);

  await page.clock.fastForward('01:00');
  await recheck();
  await page.waitForTimeout(2_000);
  expect(loads).toBe(1);

  await page.clock.fastForward('05:00');
  await expect.poll(() => loads, { timeout: 15_000 }).toBe(2);
});
