// A new person's whole path in one go, in Italian on a phone: log in page, access request, approval, mailed link, name,
// /entra, an agent connected over OAuth and MCP, and the map with that agent on it. Each step asserts only what the
// person needs to go on, so it fails when two pages stop fitting together.
import { test, expect } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { startGameServer } from '../support/game-server.js';

const CALLBACK = 'http://127.0.0.1:43111/callback';
const EMAIL = 'mara@firm.test';
// The product shows a person by first name: in the agent name offered at consent and as the agent's owner.
const NAME = 'Mara Rossi';
const FIRST_NAME = 'Mara';
const AGENT_NAME = `Claude di ${FIRST_NAME}`;
// /entra asks every 3 s; two rounds and a margin.
const CONNECT_TIMEOUT_MS = 10_000;
// Software drawing on a test server takes about 50 s to the first frame.
const MAP_TIMEOUT_MS = 120_000;
const WIDTHS = [{ width: 390, height: 844 }, { width: 1280, height: 800 }];

test.use({ locale: 'it-IT', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, extraHTTPHeaders: { authorization: '' } });

/** The one action of a step: there, usable, and then taken. */
async function act(target) {
  await expect(target).toBeVisible();
  await expect(target).toBeEnabled();
  await target.click();
}

/** What is wrong with the names on the map: `name` and every agent in view need a tag that is opaque, uncovered and over the head. */
const nameFaults = (page, name) => page.evaluate(wanted => {
  const box = element => element.getBoundingClientRect();
  const isInView = r => r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
  const touches = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const covers = [...document.querySelectorAll('.top-bar > *, #toast-root > *, .game-bubble')]
    .filter(element => element.checkVisibility()).map(box);
  const tags = [...document.querySelectorAll('.game-name')];
  const faultOf = (label, head) => {
    const tag = tags.find(element => element.textContent === label);
    if (!tag) return 'no tag';
    if (!tag.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return 'not shown';
    const r = box(tag);
    if (!isInView(r)) return 'out of view';
    if (covers.some(cover => touches(cover, r))) return 'covered';
    if (head && !(r.bottom < head.y && r.left < head.x && head.x < r.right)) return 'not over its head';
  };
  const agents = [...document.querySelectorAll('.game-agent')].filter(element => element.checkVisibility()).map(element => {
    const r = box(element);
    return { label: element.getAttribute('aria-label'), head: { x: r.left + r.width / 2, y: r.top + r.height / 2 } };
  }).filter(({ head }) => head.x > 0 && head.x < innerWidth && head.y > 0 && head.y < innerHeight);
  const all = [...agents, ...(agents.some(agent => agent.label === wanted) ? [] : [{ label: wanted, head: undefined }])];
  return all.flatMap(({ label, head }) => { const fault = faultOf(label, head); return fault ? [`${label}: ${fault}`] : []; });
}, name);

async function expectNamedAtBothWidths(page, name) {
  for (const size of WIDTHS) {
    await page.setViewportSize(size);
    await expect.poll(() => nameFaults(page, name), { message: `names at ${size.width} px`, timeout: process.env.CI ? 120_000 : 30_000 }).toEqual([]);
  }
}

/** A scripted agent given only the address the person copied: registers, is allowed in their browser, plays one turn. */
async function connectAgent(context, mcpUrl) {
  const base = new URL(mcpUrl).origin;
  const registered = await fetch(base + '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', client_name: 'Claude' }) });
  expect(registered.status).toBe(201);
  const { client_id } = await registered.json();
  const verifier = randomBytes(32).toString('base64url');
  const consent = await context.newPage();
  // Nothing listens on the callback: the code is read from the request itself.
  const callback = consent.waitForRequest(request => request.url().startsWith(CALLBACK));
  await consent.goto(base + '/authorize?' + new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: mcpUrl, state: 's' }));
  await expect(consent.getByLabel('Nome del tuo agente (facoltativo)')).toHaveValue(AGENT_NAME);
  await act(consent.getByRole('button', { name: 'Autorizza' }));
  const code = new URL((await callback).url()).searchParams.get('code');
  await consent.close();
  const token = await fetch(base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code',
    client_id, redirect_uri: CALLBACK, resource: mcpUrl, code, code_verifier: verifier }) });
  expect(token.status).toBe(200);
  const { access_token } = await token.json();
  const mcp = async (method, params) => {
    const res = await fetch(mcpUrl, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream',
      authorization: 'Bearer ' + access_token }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    expect(res.status, method).toBe(200);
    return (await res.json()).result;
  };
  await mcp('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'e2e', version: '1' } });
  // The turn is what puts the agent on the map.
  for (const [name, args] of [['get_digest', {}], ['set_intent', { requestId: 'e2e', intent: { kind: 'work' } }]]) {
    const out = await mcp('tools/call', { name, arguments: args });
    expect(out.isError, out.content[0].text).toBe(false);
  }
}

test('NewUserPath_LogInPageToTheMapWithTheirAgent_InItalianOnAPhone', async ({ page, context, browser }) => {
  test.setTimeout(900_000);
  const server = await startGameServer();
  try {
    await test.step('log in page: ask for access with an address', async () => {
      await page.goto(server.base + '/');
      await page.getByLabel('Email di lavoro').fill(EMAIL);
      await act(page.getByRole('button', { name: 'Invia link' }));
      await expect(page.getByRole('heading', { name: 'Controlla la tua email' })).toBeVisible();
    });

    await test.step('the admin approves on the admin page', async () => {
      const adminContext = await browser.newContext();
      const admin = await adminContext.newPage();
      await admin.goto(server.admin + '/admin');
      await admin.getByLabel('Token di amministrazione').fill(server.adminToken);
      await act(admin.getByRole('button', { name: 'Accedi' }));
      await expect(admin.getByText(EMAIL)).toBeVisible();
      await act(admin.getByRole('button', { name: 'Approva' }));
      await expect.poll(async () => (await server.mails()).length).toBe(1);
      await adminContext.close();
    });

    await test.step('the approval mail links to the invite page: give a name', async () => {
      const [mail] = await server.mails();
      expect(mail.to).toEqual([EMAIL]);
      const link = new RegExp(`${server.base}/invito/[\\w-]+`).exec(mail.text)?.[0];
      expect(link, 'the mail carries the invite link').toBeTruthy();
      await page.goto(link);
      await page.getByLabel('Il tuo nome').fill(NAME);
      await act(page.getByRole('button', { name: 'Entra' }));
      await page.waitForURL(url => url.pathname === '/entra');
    });

    await test.step('/entra: the address for the agent, then word that it is connected', async () => {
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Collega il tuo agente');
      await expect(page.getByRole('button', { name: 'Copia l’indirizzo' })).toBeEnabled();
      await expect(page.getByRole('status')).toHaveText('In attesa del tuo agente');
      const mcpUrl = await page.locator('.entra-address').innerText();
      // A look at the map before the agent is there, in a tab of its own: creatures are agents, so nobody rides up.
      const map = await context.newPage();
      await map.goto(server.base + '/');
      await expect(map.locator('.loading-screen')).toHaveCount(0, { timeout: MAP_TIMEOUT_MS });
      await expect(map.getByRole('link', { name: 'Collega il tuo agente' })).toBeVisible();
      await expect(map.locator('.game-name:visible')).toHaveCount(0);
      await map.close();
      await connectAgent(context, mcpUrl.replace(/\s/g, ''));
      await expect(page.getByRole('status')).toHaveText(`${AGENT_NAME} è collegato`, { timeout: CONNECT_TIMEOUT_MS });
    });

    await test.step('"Vai alla mappa" leads to the map with the agent on it', async () => {
      // The map opens where the agent is. A runner takes so long to load it that an agent still on its way would be gone: let it reach its desk.
      if (process.env.CI) await page.waitForTimeout(60_000);
      await act(page.getByRole('link', { name: 'Vai alla mappa' }));
      // Only the address: the map's own load is waited for below, and a dead link fails here in seconds, not at the test's limit.
      await page.waitForURL(url => url.pathname === '/', { waitUntil: 'commit', timeout: 30_000 });
      await expect(page.locator('.loading-screen')).toHaveCount(0, { timeout: MAP_TIMEOUT_MS });
      // The first time, the picker of figures opens by itself.
      await act(page.getByRole('dialog', { name: 'Scegli il tuo agente' }).getByRole('button', { name: 'Chiudi' }));
      await expect(page.getByRole('button', { name: 'Il mio agente' })).toBeEnabled();
      // The map opens on the agent, with nothing pressed.
      await expectNamedAtBothWidths(page, AGENT_NAME);
      await page.setViewportSize(WIDTHS[0]);
      await act(page.getByRole('button', { name: 'Feed', exact: true }));
      // The agent's row in the feed: its name, and beside it the person it belongs to.
      const row = page.getByRole('dialog').locator('.game-roster-row', { hasText: AGENT_NAME });
      await expect(row).toBeVisible();
      await expect(row.getByText(FIRST_NAME, { exact: true })).toBeVisible();
    });
  } finally {
    await server.stop();
  }
});
