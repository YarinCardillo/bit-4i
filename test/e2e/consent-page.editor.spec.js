// The agent's consent page, and the "check your mail" page before it, read as the log in does: no card, bare field, button under the form.
import { test, expect } from '@playwright/test';
import { createHash } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startGameServer, joinWithInvite } from '../support/game-server.js';

const CALLBACK = 'http://127.0.0.1:43111/callback';
const SHOTS = process.env.BIT4I_CONSENT_SHOTS ?? join(tmpdir(), 'consent-shots');
const VIEWPORTS = { phone: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } };

test.use({ locale: 'en-US', extraHTTPHeaders: { authorization: '' } });

let server;
test.beforeAll(async () => { server = await startGameServer(); mkdirSync(SHOTS, { recursive: true }); });
test.afterAll(async () => { await server.stop(); });

async function authorizeUrl() {
  const { client_id } = await (await fetch(server.base + '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', client_name: 'Claude' }) })).json();
  return server.base + '/authorize?' + new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code',
    code_challenge: createHash('sha256').update('v').digest('base64url'), code_challenge_method: 'S256', resource: server.base + '/mcp', state: 's' });
}

// The button sits under the form, on its left edge.
async function expectButtonUnderTheForm(page) {
  const box = await page.getByRole('button').boundingBox();
  const field = await page.locator('.login-input').boundingBox();
  expect(box.height).toBe(48);
  expect(box.x).toBe(field.x);
  expect(box.y).toBeGreaterThan(field.y + field.height);
}

for (const [view, viewport] of Object.entries(VIEWPORTS)) {
  test(`ConsentPage_HasTheLogInAnatomy_${view}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, locale: 'en-US' });
    const page = await context.newPage();
    try {
      await joinWithInvite(page, await server.createInviteLink(), 'Mara Rossi', `mara-${view}@firm.test`);
      await page.goto(await authorizeUrl());
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Allow this site to read your digest and choose actions for your agent?');
      await expect(page.locator('.consent-destination')).toHaveText(new URL(CALLBACK).origin);
      await expect(page.locator('.consent-client')).toHaveText('Claude');
      await expect(page.locator('.page-sheet, .group, .text-input')).toHaveCount(0);
      const name = page.getByLabel('Your agent\'s name (optional)');
      await expect(name).toBeFocused();
      await expect(name).toHaveValue('Mara\'s Claude');
      await expect(name).toHaveAttribute('maxlength', '24');
      await expect(name).toHaveCSS('border-top-width', '0px');
      await expect(name).toHaveCSS('border-bottom-width', '0px');
      await expect(name).toHaveCSS('outline-style', 'none');
      await expect(name).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expectButtonUnderTheForm(page);
      const warning = await page.getByText('Approve only connections').boundingBox();
      const label = await page.locator('.login-label').boundingBox();
      expect(label.y - warning.y - warning.height).toBe(24);
      await page.screenshot({ path: join(SHOTS, `${view}-consent.png`) });

      // Enter sends it: the browser goes back to the agent with a code.
      const callback = page.waitForRequest(request => request.url().startsWith(CALLBACK));
      await name.press('Enter');
      expect(new URL((await callback).url()).searchParams.get('code')).toBeTruthy();
    } finally {
      await context.close();
    }
  });

  // Email sign-in needs an instance that mails links, which this server is not: the page gets the data such a server sends.
  test(`SignInSentPage_HasTheLogInAnatomy_${view}`, async ({ browser }) => {
    const context = await browser.newContext({ viewport, locale: 'en-US' });
    const page = await context.newPage();
    try {
      await page.goto(server.base + '/');
      await expect(page.getByLabel('Work email')).toBeFocused();
      await page.screenshot({ path: join(SHOTS, `${view}-login.png`) });
      const data = { page: 'text', key: 'sent', labels: { sent: { en: 'If your domain is allowed, you’ll receive a link valid for 15 minutes. Open it in this browser.' } } };
      await page.route('**/nobody-serves-this', async route => {
        const response = await route.fetch();
        const body = (await response.text()).replace(/(id="page-data"[^>]*>)[^<]*/, (_, open) => open + JSON.stringify(data));
        await route.fulfill({ response, body });
      });
      await page.goto(server.base + '/nobody-serves-this');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(data.labels.sent.en);
      await expect(page.locator('.page-sheet')).toHaveCount(0);
      await expect(page.locator('.mark-field canvas')).toBeVisible();
      await page.screenshot({ path: join(SHOTS, `${view}-sent.png`) });
    } finally {
      await context.close();
    }
  });
}
