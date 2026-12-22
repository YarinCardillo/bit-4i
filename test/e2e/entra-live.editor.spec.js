// /entra follows the agent: the open page says when it connects and offers the map, and a returning person is welcomed back.
// Shots of every state go to BIT4I_ENTRA_SHOTS when set.
import { test, expect } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { confirmAddress, startGameServer, joinWithInvite } from '../support/game-server.js';

const CALLBACK = 'http://127.0.0.1:43111/callback';
// The page asks every 3 s; two rounds and a margin.
const CONNECT_TIMEOUT_MS = 10_000;

test.use({ locale: 'en-US', extraHTTPHeaders: { authorization: '' } });

/** A scripted agent: registers, is approved in the person's own browser, exchanges the code. */
async function connectAgent(server, context, name) {
  const { client_id } = await (await fetch(server.base + '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', client_name: 'Claude' }) })).json();
  const verifier = randomBytes(32).toString('base64url');
  const resource = server.base + '/mcp';
  const consent = await context.newPage();
  const callback = consent.waitForRequest(request => request.url().startsWith(CALLBACK));
  await consent.goto(server.base + '/authorize?' + new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource, state: 's' }));
  await consent.getByLabel('Your agent\'s name').fill(name);
  await consent.getByRole('button', { name: 'Allow' }).click();
  const code = new URL((await callback).url()).searchParams.get('code');
  await consent.close();
  const res = await fetch(server.base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code',
    client_id, redirect_uri: CALLBACK, resource, code, code_verifier: verifier }) });
  expect(res.status).toBe(200);
}

test('Entra_AgentConnects_OpenPageSaysSoAndOffersTheMap_ThenAReturningLinkWelcomesBack', async ({ browser }) => {
  test.setTimeout(120_000);
  const server = await startGameServer();
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US' });
  try {
    const page = await context.newPage();
    await joinWithInvite(page, await server.createInviteLink(), 'Mara Rossi', 'mara@firm.test');
    const status = page.getByRole('status');
    await expect(status).toHaveText('Waiting for your agent');
    const map = page.getByRole('link', { name: 'Go to the map' });
    await expect(map).toHaveAttribute('href', '/');
    await expect(map).not.toHaveClass(/is-primary/);

    await connectAgent(server, context, 'Nilo');
    await expect(status).toHaveText('Nilo is connected', { timeout: CONNECT_TIMEOUT_MS });
    await expect(map).toHaveClass(/is-primary/);
    await page.reload();
    await expect(status).toHaveText('Nilo is connected');
    await map.click();
    await page.waitForURL(url => url.pathname === '/');

    // The same person, signing in again from another device with a mailed link.
    await confirmAddress(server);
    const other = await (await browser.newContext({ locale: 'en-US' })).newPage();
    await other.goto(server.base + '/invite-needed');
    await other.getByLabel('Work email').fill('mara@firm.test');
    await other.getByRole('button', { name: 'Send link' }).click();
    await expect.poll(async () => (await server.mails()).length).toBe(2);
    const link = new RegExp(`${server.base}/invito/[\\w-]+`).exec((await server.mails())[1].text)[0];
    // A browser that did not ask and says a machine drives it, like a mail scanner, is welcomed but not signed in.
    const scanner = await (await browser.newContext({ locale: 'en-US' })).newPage();
    await scanner.goto(link);
    await expect(scanner.getByRole('heading', { level: 1 })).toHaveText('Welcome back, Mara');
    await expect(scanner.getByText('Your agent: Nilo')).toBeVisible();
    // The browser that asked goes straight in: the link was not spent.
    await other.goto(link);
    await other.waitForURL(url => url.pathname === '/');
  } finally {
    await context.close();
    await server.stop();
  }
});
