// The whole path of a brand-new human, in Italian, on a phone and on a desktop: invite link, name, the guide at /entra
// with the MCP address, an agent connecting over OAuth and MCP, and the agent walking in the game for that human.
// A shot of every step goes to BIT4I_FLOW_SHOTS (default /tmp/new-user-flow-shots).
import { test, expect } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { confirmAddress, startGameServer } from '../support/game-server.js';

// Headless drawing on the test server warms up for about 50 s before the map renders; 90 s leaves a margin.
const LEAVE_TIMEOUT_MS = 90_000;
const CALLBACK = 'http://127.0.0.1:43111/callback';
const SHOTS = process.env.BIT4I_FLOW_SHOTS ?? join(tmpdir(), 'new-user-flow-shots');
const VIEWPORTS = { phone: { width: 390, height: 844 }, desktop: { width: 1126, height: 800 } };

test.use({ locale: 'it-IT', extraHTTPHeaders: { authorization: '' } });

async function mcp(base, token, method, params = {}) {
  const res = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  expect(res.status, method).toBe(200);
  return (await res.json()).result;
}

for (const [view, viewport] of Object.entries(VIEWPORTS)) {
  test(`NewUserFlow_InviteToAgentWalking_${view}`, async ({ browser }) => {
    test.setTimeout(300_000);
    mkdirSync(SHOTS, { recursive: true });
    const server = await startGameServer();
    const context = await browser.newContext({ viewport, locale: 'it-IT' });
    const page = await context.newPage();
    let n = 0;
    const shot = (name) => page.screenshot({ path: join(SHOTS, `${view}-${String(++n).padStart(2, '0')}-${name}.png`), fullPage: true });
    const noOverflow = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    try {
      // 1. The invite page: it says what to do (a name, then Entra) in Italian.
      await page.goto(await server.createInviteLink());
      await shot('invite');
      await noOverflow();
      console.log('STEP invite:', JSON.stringify(await page.locator('body').innerText()));
      await page.getByLabel('Il tuo nome').fill('Mara Rossi');
      await page.getByLabel('Email di lavoro').fill('mara@firm.test');
      await page.getByRole('button', { name: 'Entra' }).click();

      // 2. Joined: the human lands on the guide, which names the next action.
      await page.waitForURL(url => url.pathname === '/entra');
      await shot('entra');
      await noOverflow();
      console.log('STEP entra:', JSON.stringify(await page.locator('body').innerText()));
      const mcpUrl = server.base + '/mcp';
      await expect(page.locator('code', { hasText: mcpUrl }).first()).toBeVisible();

      // 3. The agent connects with that address.
      const registered = await fetch(server.base + '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', client_name: 'Claude' }) });
      expect(registered.status).toBe(201);
      const { client_id } = await registered.json();
      const verifier = randomBytes(32).toString('base64url');
      const consent = await context.newPage();
      await consent.setViewportSize(viewport);
      const callback = consent.waitForRequest(request => request.url().startsWith(CALLBACK)).then(request => new URL(request.url()));
      await consent.goto(server.base + '/authorize?' + new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code',
        code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: mcpUrl, state: 's' }));
      await consent.screenshot({ path: join(SHOTS, `${view}-${String(++n).padStart(2, '0')}-consent.png`), fullPage: true });
      console.log('STEP consent:', JSON.stringify(await consent.locator('body').innerText()));
      await consent.getByRole('button', { name: /Consenti|Autorizza/ }).click();
      const code = (await callback).searchParams.get('code');
      expect(code).toBeTruthy();
      await consent.close();
      const tokens = await (await fetch(server.base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code',
        client_id, redirect_uri: CALLBACK, resource: mcpUrl, code, code_verifier: verifier }) })).json();
      const token = tokens.access_token;
      expect((await mcp(server.base, token, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } })).capabilities.tools).toBeTruthy();
      const tools = (await mcp(server.base, token, 'tools/list')).tools.map(tool => tool.name);
      expect(tools).toEqual(expect.arrayContaining(['get_digest', 'set_intent']));
      const digest = await mcp(server.base, token, 'tools/call', { name: 'get_digest', arguments: {} });
      expect(digest.isError, digest.content[0].text).toBe(false);
      const turn = await mcp(server.base, token, 'tools/call', { name: 'set_intent', arguments: { requestId: 'e2e', intent: { kind: 'work' } } });
      expect(turn.isError, turn.content[0].text).toBe(false);

      // 4. The game: the human's agent is there, with its controls.
      await page.goto(server.base + '/');
      await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: LEAVE_TIMEOUT_MS });
      // The first time, the picker of figures opens by itself, over the controls on a phone.
      await page.getByRole('dialog', { name: 'Scegli il tuo agente' }).getByRole('button', { name: 'Chiudi' }).click({ timeout: LEAVE_TIMEOUT_MS });
      await expect(page.getByRole('button', { name: 'Il mio agente' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Segui' })).toBeVisible();
      await shot('game');
      await page.getByRole('button', { name: 'Il mio agente' }).click();
      await page.waitForTimeout(1500);
      await shot('game-my-agent');
    } finally {
      await context.close();
      await server.stop();
    }
  });
}

test('NewUserFlow_DeadEndPages_OfferTheWayOn', async ({ browser }) => {
  test.setTimeout(120_000);
  mkdirSync(SHOTS, { recursive: true });
  const server = await startGameServer();
  try {
    const link = await server.createInviteLink();
    const joined = await browser.newContext({ viewport: VIEWPORTS.phone, locale: 'it-IT' });
    const first = await joined.newPage();
    await first.goto(link);
    await first.getByLabel('Il tuo nome').fill('Mara Rossi');
    await first.getByLabel('Email di lavoro').fill('mara@firm.test');
    await first.getByRole('button', { name: 'Entra' }).click();
    await first.waitForURL(url => url.pathname === '/entra');
    await confirmAddress(server);

    // The same link opened again (another device, a reload from history): spent, and the page says where to go.
    const stranger = await browser.newContext({ viewport: VIEWPORTS.phone, locale: 'it-IT' });
    const spent = await stranger.newPage();
    await spent.goto(link);
    await expect(spent.getByText('Questo link non è valido')).toBeVisible();
    await spent.screenshot({ path: join(SHOTS, 'phone-spent-invite.png'), fullPage: true });
    await expect(spent.getByRole('link', { name: 'Vai alla mappa' })).toHaveAttribute('href', '/');

    // The agent's consent page in a browser with no session: the page asks who they are, and the link they get leads back here.
    const { client_id } = await (await fetch(server.base + '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }) })).json();
    await spent.goto(server.base + '/authorize?' + new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code',
      code_challenge: createHash('sha256').update('v').digest('base64url'), code_challenge_method: 'S256', resource: server.base + '/mcp', state: 's' }));
    await expect(spent.getByText('Prima entra tu.')).toBeVisible();
    await spent.screenshot({ path: join(SHOTS, 'phone-consent-no-session.png'), fullPage: true });
    await spent.getByLabel('Email di lavoro').fill('mara@firm.test');
    await spent.getByRole('button', { name: 'Invia link' }).click();
    await expect.poll(async () => (await server.mails()).length).toBe(2);
    await spent.goto(new RegExp(`${server.base}/invito/[\\w-]+`).exec((await server.mails())[1].text)[0]);
    await expect(spent.getByRole('button', { name: 'Autorizza' })).toBeVisible();
    expect(new URL(spent.url()).pathname).toBe('/authorize');
  } finally {
    await server.stop();
  }
});
