// The path of a new player, end to end: invite link, name, the map, then an agent connected over OAuth (dynamic
// registration, PKCE, consent in the browser session) and MCP (initialize, get_digest, a work turn), and the
// player listed under "Players present" in the Feed panel with the name the agent shows in the game.
import { test, expect } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { joinWithInvite, startGameServer } from '../support/game-server.js';

// Headless drawing on the test server warms up for about 50 s before the map renders; 90 s leaves a margin.
const LEAVE_TIMEOUT_MS = 90_000;
const CALLBACK = 'http://127.0.0.1:43111/callback';

test.use({ locale: 'en-US', extraHTTPHeaders: { authorization: '' } });

async function mcp(base, token, method, params = {}) {
  const res = await fetch(base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
    authorization: 'Bearer ' + token }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  expect(res.status, method).toBe(200);
  return (await res.json()).result;
}

test('NewPlayer_InviteToAgentWorking_ShowsTheAgentNameInPlayersPresent', async ({ page, context }) => {
  test.setTimeout(240_000);
  const server = await startGameServer();
  try {
    // Accept the invite, then visit the map as the new player.
    await joinWithInvite(page, await server.createInviteLink(), 'Mara Rossi', 'mara@firm.test');
    await page.goto(server.base + '/');
    await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: LEAVE_TIMEOUT_MS });
    await expect(page.getByRole('button', { name: 'Feed', exact: true })).toBeVisible();

    // The agent: dynamic registration, PKCE, and the consent page in the player's own browser session.
    const registered = await fetch(server.base + '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }) });
    expect(registered.status).toBe(201);
    const { client_id } = await registered.json();
    const verifier = randomBytes(32).toString('base64url');
    const resource = server.base + '/mcp';
    const consent = await context.newPage();
    // The loopback address answers nothing: the request itself, with the code in its query, is what the agent would receive.
    const callback = consent.waitForRequest(request => request.url().startsWith(CALLBACK)).then(request => new URL(request.url()));
    await consent.goto(server.base + '/authorize?' + new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource, state: 's' }));
    await consent.getByRole('button', { name: 'Allow' }).click();
    const code = (await callback).searchParams.get('code');
    expect(code).toBeTruthy();
    const tokens = await (await fetch(server.base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code',
      client_id, redirect_uri: CALLBACK, resource, code, code_verifier: verifier }) })).json();

    const token = tokens.access_token;
    expect((await mcp(server.base, token, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } })).capabilities.tools).toBeTruthy();
    const digest = await mcp(server.base, token, 'tools/call', { name: 'get_digest', arguments: {} });
    expect(digest.isError, digest.content[0].text).toBe(false);
    const turn = await mcp(server.base, token, 'tools/call', { name: 'set_intent', arguments: { requestId: 'e2e', intent: { kind: 'work' } } });
    expect(turn.isError, turn.content[0].text).toBe(false);

    // The roster names the agent the way it shows in the game ("Agent N"), never the start of an agent id.
    await page.getByRole('button', { name: 'Feed', exact: true }).click();
    const dialog = page.getByRole('dialog');
    const agents = dialog.locator('.game-section', { has: page.getByRole('heading', { name: 'Agents present' }) });
    await expect(agents).toContainText(/Agent \d+/);
  } finally {
    await server.stop();
  }
});
