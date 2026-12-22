// The map editor on the admin address: its page and its built assets must both come from that listener.
import { test, expect } from '@playwright/test';
import { startGameServer, joinWithInvite } from '../support/game-server.js';

// Same warm-up allowance as the loading spec: the map renders after about 50 s on the test server.
const LEAVE_TIMEOUT_MS = 90_000;

test.use({ locale: 'en-US', extraHTTPHeaders: { authorization: '' } });

test('AdminListener_SignedInEditor_ReachesTheMap', async ({ page }) => {
  test.setTimeout(180_000);
  const server = await startGameServer();
  try {
    await page.goto(server.admin + '/admin');
    await page.getByLabel('Administration token').fill(server.adminToken);
    await page.getByRole('button', { name: 'Sign in' }).click();
    // The editor opens in Italian here: the check below looks for its Italian label.
    await page.evaluate(() => localStorage.setItem('bit4i.language', 'it'));
    await page.getByRole('link', { name: 'Edit the map' }).click();
    await expect(page).toHaveURL(server.admin + '/');
    await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: LEAVE_TIMEOUT_MS });
    await expect(page.getByRole('button', { name: 'Modifica', exact: true })).toBeVisible();
  } finally {
    await server.stop();
  }
});

test('AdminInvites_Durations_FollowTheServersDefaultAndMaximum', async ({ page }) => {
  const server = await startGameServer();
  try {
    await page.goto(server.admin + '/admin');
    await page.getByLabel('Administration token').fill(server.adminToken);
    await page.getByRole('button', { name: 'Sign in' }).click();
    const durations = page.getByRole('group', { name: 'Valid for' }).getByRole('radio');
    await expect(durations).toHaveText(['1 day', '7 days', '30 days', '90 days']);
    await expect(durations.and(page.locator('[aria-checked="true"]'))).toHaveText('7 days');

    await page.route('**/admin/api/state', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, json: { ...await response.json(), defaultDays: 1, maxDays: 30 } });
    });
    await page.reload();
    await expect(durations).toHaveText(['1 day', '7 days', '30 days']);
    await expect(durations.and(page.locator('[aria-checked="true"]'))).toHaveText('1 day');
  } finally {
    await server.stop();
  }
});

test('AdminToast_LongMessageOnAPhone_StaysInItsBoxAtTheBottomEdge', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ colorScheme: 'dark' });
  const server = await startGameServer();
  try {
    // One account and a taken address, answered in the browser: the server's 409 has its own unit test.
    await page.route('**/admin/api/state', async route => {
      const response = await route.fetch();
      if (!response.ok()) return route.fulfill({ response });
      await route.fulfill({ response, json: { ...await response.json(), accounts: [{ id: 'a', name: 'Mara Rossi', createdAt: 0, agents: [] }] } });
    });
    await page.route('**/admin/accounts/a/email', route => route.fulfill({ status: 409, json: { error: 'emailTaken' } }));
    await page.goto(server.admin + '/admin');
    await page.getByLabel('Administration token').fill(server.adminToken);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.getByRole('button', { name: 'Add email' }).click();
    await page.locator('input[type=email]').fill('mara@firm.test');
    await page.getByRole('button', { name: 'Save' }).click();
    const toast = page.locator('[data-sonner-toast]');
    await expect(toast).toHaveText('Address already used by another account');
    await toast.evaluate(el => Promise.all(el.getAnimations().map(animation => animation.finished)));
    const box = await toast.evaluate(el => {
      const title = el.querySelector('[data-title]');
      const { left, right, bottom } = el.getBoundingClientRect();
      return { left, right, bottom, overflow: el.scrollWidth - el.clientWidth, lines: Math.round(title.offsetHeight / parseFloat(getComputedStyle(title).lineHeight)) };
    });
    expect(box.overflow, 'text stays in its box').toBeLessThanOrEqual(0);
    expect(box.left).toBeGreaterThanOrEqual(0);
    expect(box.right).toBeLessThanOrEqual(390);
    expect(box.lines).toBe(1);
    expect(844 - box.bottom, 'no bottom bar on this page: the toast sits at the edge').toBeLessThanOrEqual(24);
  } finally {
    await server.stop();
  }
});

const LONG_ACCOUNT = { id: 'gAbcdef123456', name: 'Aleksandra Wiśniewska-Kowalczyk Montgomery', createdAt: 0, lastSignInAt: 0, buzz: 12840,
  email: 'bartholomew.fitzgerald@northwind-industries-holdings.example.com', agents: ['Claude', 'ChatGPT'] };

// 44 px under a finger, shadcn's own 32 px under a mouse.
for (const [width, hasTouch, minTarget] of [[1440, false, 32], [390, true, 44]]) {
  test.describe(() => {
  test.use({ hasTouch, isMobile: hasTouch });
  test(`AdminAccounts_LongNameAt${width}_HasOneRowMenuByKeyboardAndStaysInsideThePage`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const server = await startGameServer();
    try {
      await page.route('**/admin/api/state', async route => {
        const response = await route.fetch();
        if (!response.ok()) return route.fulfill({ response });
        await route.fulfill({ response, json: { ...await response.json(), accounts: [LONG_ACCOUNT] } });
      });
      await page.goto(server.admin + '/admin');
      await page.getByLabel('Administration token').fill(server.adminToken);
      await page.getByRole('button', { name: 'Sign in' }).click();
      const more = page.getByRole('button', { name: `Actions for ${LONG_ACCOUNT.name}` });
      expect((await more.boundingBox()).height).toBeGreaterThanOrEqual(minTarget);
      await more.press('Enter');
      await expect(page.getByRole('menuitem')).toHaveText(['New sign-in link', 'Change email', 'Revoke']);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('menu')).toHaveCount(0);
      await expect(more).toBeFocused();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    } finally {
      await server.stop();
    }
  });
  });
}

for (const width of [1440, 900]) {
  test(`AdminAccounts_At${width}_EveryColumnButTheAccountIsReadableInFull`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    const server = await startGameServer();
    try {
      await page.route('**/admin/api/state', async route => {
        const response = await route.fetch();
        if (!response.ok()) return route.fulfill({ response });
        const agents = ['Claude Code (mara-laptop-studio)', 'Claude'];
        await route.fulfill({ response, json: { ...await response.json(), accounts: [{ ...LONG_ACCOUNT, name: 'Mara Rossi', email: 'mara.rossi@firm.test', agents, lastSignInAt: Date.UTC(2026, 11, 21, 22, 37) }] } });
      });
      await page.goto(server.admin + '/admin');
      await page.getByLabel('Administration token').fill(server.adminToken);
      await page.getByRole('button', { name: 'Sign in' }).click();
      const row = page.getByRole('row').filter({ hasText: 'Mara Rossi' });
      await expect(row).toContainText('Claude Code (mara-laptop-studio)');
      const cut = await row.evaluate(el => [...el.querySelectorAll('td, td *')].filter(node => node.scrollWidth > node.clientWidth && getComputedStyle(node).overflow === 'hidden').map(node => node.textContent));
      expect(cut).toEqual([]);
    } finally {
      await server.stop();
    }
  });
}

test('AdminPage_CreateCopyAndRevoke_WorksThroughTheMenuAndItsConfirm', async ({ page, context, browser }) => {
  const server = await startGameServer();
  try {
    const guest = await (await browser.newContext({ locale: 'en-US' })).newPage();
    await joinWithInvite(guest, await server.createInviteLink(), 'Mara Rossi', 'mara@firm.test');
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(server.admin + '/admin');
    await page.getByLabel('Administration token').fill(server.adminToken);
    await page.getByRole('button', { name: 'Sign in' }).click();

    await page.getByRole('radio', { name: '7 days' }).click();
    await page.getByRole('button', { name: 'Create link' }).click();
    const link = page.getByRole('textbox', { name: 'Link', exact: true });
    await expect(link).toHaveValue(/\/invite\/[\w-]+$/);
    await page.getByRole('button', { name: 'Copy link' }).click();
    await expect(page.getByText('Link copied')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(await link.inputValue());

    const more = page.getByRole('button', { name: 'Actions for Mara Rossi' });
    await more.click();
    await page.getByRole('menuitem', { name: 'Revoke' }).click();
    const confirm = page.getByRole('alertdialog', { name: 'Revoke Mara Rossi?' });
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    await expect(more).toBeFocused();
    await more.click();
    await page.getByRole('menuitem', { name: 'Revoke' }).click();
    await confirm.getByRole('button', { name: 'Revoke' }).click();
    await expect(more).toHaveCount(0);
    await expect(page.getByRole('row', { name: /Mara Rossi/ })).toContainText('Revoked');
  } finally {
    await server.stop();
  }
});
