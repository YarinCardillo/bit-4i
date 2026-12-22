// Invite links, the admin page, the agent consent for an invited account, and the invite-only viewer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer as createHttpServer } from 'node:http';
import { connect as openSocket } from 'node:net';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AuthSnapshotReplacedError, createAuthMemoryStore } from '../../server/auth-store.js';
import { signedInBrowserActor } from '../../server/owner-auth.js';
import { createInviteBook } from '../../server/invites.js';
import { AUTHOR } from '../../src/editor/api.js';
import { game, start } from './agent-fixture.js';
import { pageData } from '../support/page-data.js';

const ADMIN_TOKEN = 'admin-token-for-tests-only';
const adminState = async (h, session) => (await h.send('/admin/api/state', { headers: { cookie: session.cookie } })).json();
const PUBLIC = 'https://game.example';
const DAY = 86_400_000;
const loopback = 'http://127.0.0.1:43111/callback';

/** An owner-auth app with no mail delivery, the way an invite-only instance runs. */
async function harness(t, { store = createAuthMemoryStore(), sendLink, playerPoints, onConnectionChange, agentOf, secret = randomBytes(32), tvStream, trustProxy } = {}) {
  const { createOwnerAuth, authenticate } = await import('../../server/owner-auth.js');
  const g = game();
  g.services.instance.allowedDomains = sendLink ? ['example.test'] : [];
  let at = start;
  const app = createOwnerAuth({ instance: g.services.instance, issuerUrl: new URL(PUBLIC), secret,
    store, now: () => at, adminToken: ADMIN_TOKEN, sendLink, playerPoints, onConnectionChange, agentOf, tvStream, trustProxy });
  const server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  const adminServer = app.admin.listen(0, '127.0.0.1');
  await new Promise(resolve => adminServer.once('listening', resolve));
  t.after(() => { server.close(); adminServer.close(); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const adminBase = 'http://127.0.0.1:' + adminServer.address().port;
  // The admin page is reached on its own address, so its forms post from that origin.
  const send = (path, { body, headers = {} } = {}) => {
    const isAdminPath = path.startsWith('/admin');
    return fetch((isAdminPath ? adminBase : base) + path, { redirect: 'manual',
      headers: { origin: isAdminPath ? adminBase : PUBLIC, ...headers }, ...(body && { method: 'POST', body: new URLSearchParams(body) }) });
  };
  const cookieOf = res => res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  async function admin() {
    const res = await send('/admin/login', { body: { token: ADMIN_TOKEN } });
    assert.equal(res.status, 303);
    return { cookie: cookieOf(res) };
  }
  async function createInvite(session, days, extra = {}) {
    const res = await send('/admin/invites', { body: { ...(days && { days }), ...extra }, headers: { cookie: session.cookie } });
    assert.equal(res.status, 200);
    const html = await res.text();
    const token = /\/invite\/([\w-]+)/.exec(html)[1];
    return { token, html };
  }
  // Every new account takes its own address.
  let people = 0;
  const redeem = (token, name = 'Mara Rossi', path = '/invite/') => send(path + token, { body: { name, email: `p${++people}@example.test` } });
  return { g, app, base, adminBase, send, cookieOf, admin, createInvite, redeem, authenticate, tick: ms => { at += ms; }, store };
}

test('Invite_WorksOnceAndFailsTheSecondTime', async t => {
  const h = await harness(t);
  const { token, html } = await h.createInvite(await h.admin());
  assert.ok(html.includes(PUBLIC + '/invite/' + token), 'the full link is shown once');
  const form = await h.send('/invite/' + token);
  assert.equal(form.status, 200);
  // Chromium sends Origin: null from a no-referrer page, which the origin check would refuse.
  assert.equal(form.headers.get('referrer-policy'), 'same-origin');
  const first = await h.redeem(token);
  assert.equal(first.status, 303);
  assert.equal(first.headers.get('location'), '/join');
  assert.match(first.headers.get('set-cookie'), /^__Host-owner=[\w-]+; .*HttpOnly.*Secure/i);
  const second = await h.redeem(token);
  assert.equal(second.status, 404);
  const unknown = await h.redeem(randomBytes(32).toString('base64url'));
  assert.equal(await second.text(), await unknown.text(), 'used and unknown look the same');
});

test('Invite_TvLinkRedeemsWithOneGetAndOpensTvMode', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin(), undefined, { tv: '1' });
  const res = await h.send('/invite/' + token + '?tv=1');
  assert.equal(res.status, 303);
  // /tv shows the live picture when a render machine films it, and sends on to /?tv=1 otherwise.
  assert.equal(res.headers.get('location'), '/tv');
  assert.match(res.headers.get('set-cookie'), /^__Host-owner=[\w-]+; .*HttpOnly.*Secure/i);
  assert.deepEqual(h.store.load().accounts.map(a => a.name), ['TV']);
  assert.equal((await h.send('/invite/' + token + '?tv=1')).status, 404, 'the link still works only once');
});

test('TvInvite_NormalInviteWithTv_ShowsTheForm', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin());
  const res = await h.send('/invite/' + token + '?tv=1');
  assert.equal(res.status, 200);
  assert.equal(pageData(await res.text()).page, 'invite');
  assert.deepEqual(h.store.load().accounts, []);
  assert.equal((await h.redeem(token)).status, 303, 'the invite is still unused');
});

test('OldAddress_Invito_StillShowsAndRedeemsTheInvite', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin());
  assert.equal((await h.send('/invito/' + token)).status, 200);
  const joined = await h.redeem(token, 'Mara Rossi', '/invito/');
  assert.equal(joined.status, 303);
  assert.equal(joined.headers.get('location'), '/join');
});

test('TvInvite_TvInviteWithoutTv_ShowsTheForm', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin(), undefined, { tv: '1' });
  const res = await h.send('/invite/' + token);
  assert.equal(res.status, 200);
  assert.equal(pageData(await res.text()).page, 'invite');
  assert.deepEqual(h.store.load().accounts, []);
});

test('TvInvite_CreatedWithTv_StoresTheFlagAndListsIt', async t => {
  const h = await harness(t);
  const session = await h.admin();
  await h.createInvite(session, undefined, { tv: '1' });
  await h.createInvite(session);
  assert.deepEqual(h.store.load().invites.map(i => i.tv).sort(), [true, undefined]);
  // The admin is a client page: the TV flag reaches it in the state JSON.
  const state = await (await h.send('/admin/api/state', { headers: { cookie: session.cookie } })).json();
  assert.deepEqual(state.invites.map(i => i.tv).sort(), [false, true]);
});

const post = (h, token, body) => h.send('/invite/' + token, { body });

test('Invite_WithoutAValidEmail_CreatesNoAccountAndAsksAgain', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin());
  assert.equal(pageData(await (await h.send('/invite/' + token)).text()).askEmail, true);
  for (const email of [undefined, '', 'nope', 'a@b', 'x'.repeat(250) + '@c.test']) {
    const res = await post(h, token, { name: 'Mara', ...(email !== undefined && { email }) });
    assert.equal(res.status, 400, String(email).slice(0, 20));
    assert.deepEqual([pageData(await res.text())].map(data => [data.errorKey, data.name]), [['requestInvalid', 'Mara']]);
  }
  assert.deepEqual(h.store.load()?.accounts ?? [], []);
  assert.equal((await post(h, token, { name: 'Mara', email: ' Mara@Firm.test ' })).status, 303, 'the invite is still unused');
  assert.equal(h.store.load().accounts[0].email, 'mara@firm.test');
});

test('Invite_AddressOfAnotherAccount_IsRefusedAndStaysWithItsOwner', async t => {
  const h = await harness(t);
  const session = await h.admin();
  const first = await h.createInvite(session), second = await h.createInvite(session);
  await post(h, first.token, { name: 'Mara', email: 'mara@firm.test' });
  const res = await post(h, second.token, { name: 'Other', email: 'MARA@firm.test' });
  assert.equal(res.status, 400);
  assert.equal(pageData(await res.text()).errorKey, 'inviteEmailTaken');
  assert.deepEqual(h.store.load().accounts.map(account => [account.name, account.email]), [['Mara', 'mara@firm.test']]);
});

test('AdminApi_State_ListsAccountsWithoutAnEmailFirst', async t => {
  const h = await harness(t);
  const session = await h.admin();
  // Only the office screen, and accounts from before, have no address.
  const tv = await h.createInvite(session, undefined, { tv: '1' });
  await h.send('/invite/' + tv.token + '?tv=1');
  await h.redeem((await h.createInvite(session)).token);
  assert.deepEqual((await adminState(h, session)).accounts.map(account => account.name), ['TV', 'Mara Rossi']);
});

test('Invite_StoresOnlyItsHash', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin());
  await h.redeem(token);
  const saved = JSON.stringify(h.store.load());
  assert.ok(!saved.includes(token));
  assert.ok(saved.includes(createHash('sha256').update(token).digest('base64url')));
});

test('Invite_ExpiredFailsAndLooksLikeUnknown', async t => {
  const h = await harness(t);
  const session = await h.admin();
  const { token } = await h.createInvite(session, 1);
  const { token: week } = await h.createInvite(session);
  h.tick(DAY + 1);
  const expired = await h.redeem(token);
  assert.equal(expired.status, 404);
  assert.equal(await expired.text(), await (await h.redeem('x'.repeat(43))).text());
  assert.equal((await h.redeem(week)).status, 303, 'the default lasts 7 days');
  h.tick(7 * DAY);
  assert.equal((await h.send('/invite/' + week)).status, 404);
});

test('Invite_RevokedFails', async t => {
  const h = await harness(t);
  const session = await h.admin();
  const { token } = await h.createInvite(session);
  const id = (await adminState(h, session)).invites.find(invite => invite.state === 'open').id;
  assert.equal((await h.send(`/admin/invites/${id}/revoke`, { body: {}, headers: { cookie: session.cookie } })).status, 303);
  assert.equal((await h.redeem(token)).status, 404);
});

test('Admin_TokenIsCheckedAndSignInIsRateLimited', async t => {
  const h = await harness(t);
  const wrong = await h.send('/admin/login', { body: { token: ADMIN_TOKEN + 'x' } });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.headers.get('set-cookie'), null);
  assert.equal((await h.send('/admin/invites', { body: {} })).status, 401, 'no session, no invite');
  assert.equal((await h.send('/admin')).status, 200, 'the sign-in form');
  const ok = await h.send('/admin/login', { body: { token: ADMIN_TOKEN } });
  const cookie = ok.headers.get('set-cookie');
  assert.match(cookie, /^__Host-admin=[\w-]+; /);
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) assert.ok(cookie.includes(flag), flag);
  assert.equal((await h.send('/admin/invites', { body: {}, headers: { origin: 'https://evil.test', cookie: h.cookieOf(ok) } })).status, 403);
  for (let i = 0; i < 12; i++) await h.send('/admin/login', { body: { token: 'nope' + i } });
  assert.equal((await h.send('/admin/login', { body: { token: ADMIN_TOKEN } })).status, 429);
});

test('Invite_RedemptionIsRateLimited', async t => {
  const h = await harness(t);
  for (let i = 0; i < 25; i++) await h.send('/invite/' + randomBytes(32).toString('base64url'));
  const { token } = await h.createInvite(await h.admin());
  assert.equal((await h.send('/invite/' + token)).status, 429);
});

/** Approve the consent page whose HTML is html, the way its form posts: with the flow it was rendered for. */
const consentFrom = (h, owner, html, body = {}) => h.send('/consent', { body: { flow: pageData(html).flow ?? '', ...body }, headers: { cookie: owner } });

/** Redeem an invite and walk an agent's OAuth flow with the account cookie only. */
async function connect(h, name = 'Mara Rossi', agentName = 'Pixel', clientName) {
  const { token } = await h.createInvite(await h.admin());
  const owner = h.cookieOf(await h.redeem(token, name));
  const registered = await fetch(h.base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [loopback], token_endpoint_auth_method: 'none', client_name: clientName }) });
  assert.equal(registered.status, 201);
  const { client_id } = await registered.json();
  const verifier = randomBytes(32).toString('base64url');
  const resource = PUBLIC + '/mcp';
  const authorize = headers => h.send('/authorize?' + new URLSearchParams({ client_id, redirect_uri: loopback, response_type: 'code',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource, state: 's' }), { headers });
  return { owner, client_id, verifier, resource, authorize, name, agentName };
}

test('Consent_NameWithApostrophe_ReachesTheActorUnchanged', async t => {
  const h = await harness(t);
  for (const agentName of ["Nadia's Claude", 'Nadia’s Claude']) {
    const c = await connect(h, "Sean O'Neil", agentName);
    const done = await consentFrom(h, c.owner, await (await c.authorize({ cookie: c.owner })).text(), { name: agentName });
    const tokens = await (await h.send('/token', { body: { grant_type: 'authorization_code', client_id: c.client_id,
      redirect_uri: loopback, resource: c.resource, code: new URL(done.headers.get('location')).searchParams.get('code'), code_verifier: c.verifier } })).json();
    assert.equal(h.authenticate(tokens.access_token, h.g.services.instance).agentName, agentName);
  }
});

test('Consent_RefusedName_ShowsTheErrorAndKeepsTheFlow', async t => {
  const h = await harness(t);
  const c = await connect(h);
  const html = await (await c.authorize({ cookie: c.owner })).text();
  const refused = await consentFrom(h, c.owner, html, { name: 'Lu<i>sa' });
  assert.equal(refused.status, 400);
  const again = await refused.text();
  assert.deepEqual([pageData(again).nameError, pageData(again).name, pageData(again).action], [true, 'Lu<i>sa', '/consent']);
  assert.ok(!again.includes('Lu<i>sa'), 'the typed value is escaped in the page');
  assert.equal((await consentFrom(h, c.owner, again, { name: 'Luisa' })).status, 303);
});

test('Invite_RefusedName_ShowsTheErrorAndKeepsTheInvite', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin());
  const refused = await h.redeem(token, 'Mara <b>');
  assert.equal(refused.status, 400);
  assert.equal(pageData(await refused.text()).nameError, true);
  assert.equal((await h.redeem(token, "Sean O'Neil")).status, 303);
  assert.deepEqual(h.store.load().accounts.map(a => a.name), ["Sean O'Neil"]);
});

test('Consent_AccountCookieCompletesWithoutEmail', async t => {
  const h = await harness(t);
  const c = await connect(h);
  const page = await c.authorize({ cookie: c.owner });
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.equal(pageData(html).action, '/consent');
  const done = await consentFrom(h, c.owner, html, { name: c.agentName });
  assert.equal(done.status, 303);
  const callback = new URL(done.headers.get('location'));
  assert.equal(callback.origin + callback.pathname, loopback);
  assert.equal(callback.searchParams.get('state'), 's');
  const tokens = await (await h.send('/token', { body: { grant_type: 'authorization_code', client_id: c.client_id,
    redirect_uri: loopback, resource: c.resource, code: callback.searchParams.get('code'), code_verifier: c.verifier } })).json();
  const actor = h.authenticate(tokens.access_token, h.g.services.instance);
  assert.equal(actor.agentName, 'Pixel');
  assert.equal(actor.ownerFirstName, 'Mara');
  assert.equal((await consentFrom(h, c.owner, html)).status, 403, 'the flow is single use');
  // Revoking the account kills the tokens it holds.
  const session = await h.admin();
  const accounts = (await adminState(h, session)).accounts;
  assert.ok(accounts.some(account => account.name === 'Mara Rossi'));
  const id = accounts.find(account => !account.revoked).id;
  assert.equal((await h.send(`/admin/accounts/${id}/revoke`, { body: {}, headers: { cookie: session.cookie } })).status, 303);
  assert.throws(() => h.authenticate(tokens.access_token, h.g.services.instance));
  assert.equal((await h.send('/token', { body: { grant_type: 'refresh_token', client_id: c.client_id,
    refresh_token: tokens.refresh_token, resource: c.resource } })).status, 400);
  assert.equal((await c.authorize({ cookie: c.owner })).headers.get('content-type').includes('html'), true);
  assert.ok(!(await (await c.authorize({ cookie: c.owner })).text()).includes('action="/consent"'), 'a revoked account has no session');
});

test('Consent_WithoutSession_SignsThePersonInAndComesBack', async t => {
  const h = await harness(t);
  const c = await connect(h);
  const page = await c.authorize({});
  assert.deepEqual(pageData(await page.text()), { page: 'gate', forAgent: true, hasForm: true, resendSeconds: 60 });
  const next = page.headers.getSetCookie().find(cookie => cookie.startsWith('bit4i-next='));
  assert.match(next, /HttpOnly/);
  const { token } = await h.createInvite(await h.admin());
  const join = (invite, cookie, email) => h.send('/invite/' + invite, { body: { name: 'Mara', email }, headers: { cookie } });
  const back = await join(token, next.split(';')[0], 'back@example.test');
  const location = back.headers.get('location');
  assert.match(location, /^\/authorize\?/);
  const owner = back.headers.getSetCookie().find(cookie => cookie.startsWith('__Host-owner=')).split(';')[0];
  assert.equal(pageData(await (await h.send(location, { headers: { cookie: owner } })).text()).page, 'consent');
  const forged = 'bit4i-next=' + Buffer.from('https://evil.test/authorize?a').toString('base64url');
  assert.equal((await join((await h.createInvite(await h.admin())).token, forged, 'forged@example.test')).headers.get('location'), '/join');
  assert.equal((await h.send('/login', { body: { email: 'a@example.test' } })).status, 403);
});

test('ListedInvite_IsCheckedAgainWhenItIsOpened', () => {
  const book = createInviteBook(() => start, () => true);
  const { token } = book.createWelcome('luca@firm.test', 'en');
  assert.ok(book.open(token));
  // As left in the file by a refusal from before refusals ended the open links.
  book.snapshot().requests[0].status = 'rejected';
  assert.equal(book.open(token), undefined);
});

test('Registration_AcceptsLoopbackHttpAndHttpsOnly', async t => {
  const h = await harness(t);
  const register = uri => fetch(h.base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: 'none' }) });
  for (const ok of ['http://127.0.0.1:5000/cb', 'http://localhost:6000/oauth/callback', 'http://[::1]:7000/cb', 'https://claude.ai/api/mcp/auth_callback']) {
    assert.equal((await register(ok)).status, 201, ok);
  }
  for (const bad of ['http://example.com/cb', 'http://127.0.0.1.evil.test/cb', 'http://user@127.0.0.1:1/cb', 'http://localhost:1/cb#x']) {
    assert.equal((await register(bad)).status, 400, bad);
  }
});

/** A server process with the game on, the way the office machine runs it. */
async function serve(t, extra) {
  const dir = await mkdtemp(join(tmpdir(), 'bit4i-invite-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, 'dist'));
  await writeFile(join(dir, 'dist', 'index.html'), '<!DOCTYPE html><title>bit-4i</title><style>.btn{color:red}</style>');
  const config = join(dir, 'instance.mjs');
  await writeFile(config, "export const secret = 'test-only-instance-secret';\nexport const issuerUrl = 'https://private.invalid';\n");
  const proc = spawn(process.execPath, [new URL('../../server/server.js', import.meta.url).pathname], { stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, BIT4I_PORT: '0', BIT4I_DATA: join(dir, 'data'), BIT4I_DIST: join(dir, 'dist'), BIT4I_INSTANCE: config,
      BIT4I_ADMIN_TOKEN: ADMIN_TOKEN, ...extra } });
  t.after(() => proc.kill());
  const wantsAdmin = extra.BIT4I_ADMIN_PORT !== undefined;
  const { base, admin } = await new Promise((resolve, reject) => {
    let out = '';
    proc.stdout.on('data', chunk => {
      out += chunk;
      const base = /on (http:\/\/[\d.]+:\d+)/.exec(out)?.[1], admin = /admin page at (http:\/\/[\d.]+:\d+)/.exec(out)?.[1];
      if (base && (admin || !wantsAdmin)) resolve({ base, admin });
    });
    proc.on('exit', code => reject(new Error('server exited with ' + code)));
  });
  return { base, dir, admin };
}

test('WellKnown_UsesThePublicUrlAsIssuer', async t => {
  const { base } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC });
  const meta = await (await fetch(base + '/.well-known/oauth-authorization-server')).json();
  assert.equal(meta.issuer, PUBLIC + '/');
  for (const key of ['authorization_endpoint', 'token_endpoint', 'registration_endpoint']) assert.ok(meta[key].startsWith(PUBLIC + '/'), key);
  const resource = await (await fetch(base + '/.well-known/oauth-protected-resource/mcp')).json();
  assert.equal(resource.resource, PUBLIC + '/mcp');
  assert.deepEqual(resource.authorization_servers, [PUBLIC + '/']);
  const challenge = await fetch(base + '/mcp', { method: 'POST' });
  assert.equal(challenge.status, 401);
  assert.ok(challenge.headers.get('www-authenticate').includes(PUBLIC + '/.well-known/oauth-protected-resource/mcp'));
});

test('RequireInvite_ViewerNeedsASession', async t => {
  const { base, admin: adminBase } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_REQUIRE_INVITE: '1', BIT4I_ADMIN_PORT: '0' });
  const open = (path, headers = {}) => fetch(base + path, { redirect: 'manual', headers: { origin: PUBLIC, ...headers } });
  const closed = await open('/');
  assert.equal(closed.status, 401);
  const text = await closed.text();
  assert.equal(pageData(text).page, 'gate', 'the invite gate, not the viewer');
  for (const path of ['/api/map', '/api/game', '/api/events', '/api/weather', '/models/organico/desk.glb?v=abc', '/models/office/desk.glb?v=abc', '/tv-office/manifest.json', '/tv-office/12w/16-0-0-colour.png?v=abc']) assert.equal((await open(path)).status, 401, path);
  assert.equal((await open('/admin')).status, 404);
  assert.equal((await open('/.well-known/oauth-authorization-server')).status, 200);
  const admin = await fetch(adminBase + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: adminBase },
    body: new URLSearchParams({ token: ADMIN_TOKEN }) });
  const adminCookie = admin.headers.getSetCookie()[0].split(';')[0];
  const invite = await fetch(adminBase + '/admin/invites', { method: 'POST', redirect: 'manual', headers: { origin: adminBase, cookie: adminCookie },
    body: new URLSearchParams({}) });
  const token = /\/invite\/([\w-]+)/.exec(await invite.text())[1];
  const joined = await fetch(base + '/invite/' + token, { method: 'POST', redirect: 'manual', headers: { origin: PUBLIC },
    body: new URLSearchParams({ name: 'Mara', email: 'mara@example.test' }) });
  const cookie = joined.headers.getSetCookie()[0].split(';')[0];
  const page = await open('/', { cookie });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>bit-4i<\/title>/);
  assert.equal((await open('/api/map', { cookie })).status, 200);
});

test('RequireInvite_FollowLink_SurvivesTheSignIn', async t => {
  const { base, admin: adminBase } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_REQUIRE_INVITE: '1', BIT4I_ADMIN_PORT: '0' });
  const form = (url, fields, headers) => fetch(url, { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams(fields) });
  const admin = await form(adminBase + '/admin/login', { token: ADMIN_TOKEN }, { origin: adminBase });
  const adminHeaders = { origin: adminBase, cookie: admin.headers.getSetCookie()[0].split(';')[0] };
  const invite = async () => /\/invite\/([\w-]+)/.exec(await (await form(adminBase + '/admin/invites', {}, adminHeaders)).text())[1];
  const join = async cookie => form(base + '/invite/' + await invite(), { name: 'Mara', email: 'mara@example.test' }, { origin: PUBLIC, ...(cookie && { cookie }) });
  const account = (await join()).headers.getSetCookie()[0].split(';')[0];
  assert.ok(account);
  const { accounts } = await (await fetch(adminBase + '/admin/api/state', { headers: adminHeaders })).json();

  const gate = await fetch(base + '/?follow=me', { redirect: 'manual' });
  assert.equal(gate.status, 401);
  const follow = gate.headers.getSetCookie().find(cookie => cookie.startsWith('bit4i-follow='));
  assert.match(follow, /HttpOnly/);
  const { link } = await (await form(adminBase + `/admin/accounts/${accounts[0].id}/link`, {}, adminHeaders)).json();
  const back = await form(base + new URL(link).pathname, {}, { origin: PUBLIC, cookie: follow.split(';')[0] });
  assert.equal(back.headers.get('location'), '/?follow=me');
  assert.ok(back.headers.getSetCookie().some(cookie => cookie.startsWith('bit4i-follow=;')), 'spent once');
});

test('AdminToken_IsRefusedOnTheMainListenerAndAcceptedOnTheAdminOne', async t => {
  const { base, admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_REQUIRE_INVITE: '1', BIT4I_ADMIN_PORT: '0' });
  const bearer = { authorization: 'Bearer ' + ADMIN_TOKEN, 'content-type': 'application/json' };
  const routes = [['GET', '/api/map'], ['GET', '/api/comments'], ['GET', '/api/history'], ['POST', '/api/map/ops'], ['POST', '/api/history/1/restore']];
  for (const [method, path] of routes) {
    const res = await fetch(base + path, { method, headers: bearer, ...(method === 'POST' && { body: '{}' }) });
    assert.equal(res.status, 401, `${method} ${path} on the public port`);
  }
  const map = await fetch(admin + '/api/map', { headers: bearer });
  assert.equal(map.status, 200);
  assert.equal((await map.json()).canEdit, true);
  assert.equal((await fetch(admin + '/api/comments', { headers: bearer })).status, 200);
  assert.equal((await fetch(admin + '/api/history')).status, 401, 'no token, no access');
});

const TS_LOGIN = 'tailscale-user-login';
const OWNER_LOGIN = 'admin@tailnet.example';
const withLogins = { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_REQUIRE_INVITE: '1', BIT4I_ADMIN_PORT: '0', BIT4I_ADMIN_LOGINS: ` Other@tailnet.example, ${OWNER_LOGIN} ` };

test('AdminLogins_AllowedLoginOverLoopback_SignsInWithoutAToken', async t => {
  const { admin } = await serve(t, withLogins);
  const state = await fetch(admin + '/admin/api/state', { headers: { [TS_LOGIN]: OWNER_LOGIN.toUpperCase() } });
  assert.equal(state.status, 200);
  assert.equal((await state.json()).signIn, undefined, 'no token form for an allowed login');
  const made = await fetch(admin + '/admin/invites', { method: 'POST', headers: { origin: admin, [TS_LOGIN]: OWNER_LOGIN }, body: new URLSearchParams({}) });
  assert.equal(made.status, 200);
  assert.equal((await fetch(admin + '/api/map', { headers: { [TS_LOGIN]: OWNER_LOGIN } })).status, 200);
});

test('AdminLogins_AnotherLoginOrNone_IsRefused', async t => {
  const { admin } = await serve(t, withLogins);
  for (const headers of [{ [TS_LOGIN]: 'stranger@tailnet.example' }, {}]) {
    const state = await fetch(admin + '/admin/api/state', { headers });
    assert.equal(state.status, 401);
    assert.deepEqual(await state.json(), { signIn: 'login' }, 'no token form when logins are set');
    assert.equal((await fetch(admin + '/admin/invites', { method: 'POST', headers: { origin: admin, ...headers }, body: new URLSearchParams({}) })).status, 401);
    assert.equal((await fetch(admin + '/api/map', { headers })).status, 401);
  }
  const login = await fetch(admin + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: admin }, body: new URLSearchParams({ token: ADMIN_TOKEN }) });
  assert.equal(login.status, 404, 'the token form is only a fallback when no logins are set');
});

test('AdminLogins_HeaderOnTheMainListener_DoesNothing', async t => {
  const { base } = await serve(t, withLogins);
  const headers = { [TS_LOGIN]: OWNER_LOGIN, origin: PUBLIC };
  assert.equal((await fetch(base + '/api/map', { headers })).status, 401);
  assert.equal((await fetch(base + '/admin', { headers })).status, 404);
});

test('AdminLogins_BearerToken_StillWorksOnTheAdminListener', async t => {
  const { admin } = await serve(t, withLogins);
  const map = await fetch(admin + '/api/map', { headers: { authorization: 'Bearer ' + ADMIN_TOKEN } });
  assert.equal(map.status, 200);
  assert.equal((await map.json()).canEdit, true);
});

test('AdminListener_VersionJson_IsServedToTheSignedInEditor', async t => {
  const { dir, admin } = await serve(t, withLogins);
  await writeFile(join(dir, 'dist', 'version.json'), '{"id":"abc"}');
  const res = await fetch(admin + '/version.json', { headers: { [TS_LOGIN]: OWNER_LOGIN } });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { id: 'abc' });
});

test('AdminPage_IsTheBuiltClientShell_WithAStrictPolicy', async t => {
  const { dir, admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_PORT: '0' });
  await writeFile(join(dir, 'dist', 'admin.html'), '<!doctype html><title>admin shell</title><div id="admin-root"></div>');
  const page = await fetch(admin + '/admin');
  assert.equal(page.status, 200);
  assert.match(await page.text(), /admin shell/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(page.headers.get('cache-control'), 'no-store');
});

test('AdminApi_State_ListsWhatTheAdminNeedsAndNothingSecret', async t => {
  const { base, admin } = await serve(t, withLogins);
  const as = { [TS_LOGIN]: OWNER_LOGIN };
  await fetch(base + '/request-access', { method: 'POST', headers: { origin: PUBLIC }, body: new URLSearchParams({ email: 'mara@example.com' }) });
  const made = await fetch(admin + '/admin/invites', { method: 'POST', headers: { origin: admin, ...as }, body: new URLSearchParams({ days: '3' }) });
  const { link } = await made.json();
  assert.match(link, /^https:\/\/game\.example\/invite\/[\w-]{43}$/);
  await fetch(base + '/invite/' + link.split('/').pop(), { method: 'POST', redirect: 'manual', headers: { origin: PUBLIC }, body: new URLSearchParams({ name: 'Mara', email: 'mara@example.test' }) });
  const state = await (await fetch(admin + '/admin/api/state', { headers: as })).json();
  assert.deepEqual(state.requests.map(request => request.email), ['mara@example.com']);
  assert.deepEqual(state.invites.map(invite => [invite.state, invite.usedBy]), [['used', 'Mara']]);
  assert.deepEqual(state.accounts.map(account => [account.name, account.revoked]), [['Mara', false]]);
  assert.equal(state.canSignOut, false, 'a Tailscale sign-in has no session to end');
  assert.ok(!JSON.stringify(state).includes(link.split('/').pop()), 'no token leaves the book');
  assert.ok(!JSON.stringify(state).includes('"hash"'));
});

test('AdminApi_State_SignedOut_SaysHowToSignIn', async t => {
  const { admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_PORT: '0' });
  const res = await fetch(admin + '/admin/api/state');
  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { signIn: 'token' });
});

test('AdminListener_BuiltAssets_AreServedBeforeSignIn', async t => {
  const { dir, admin } = await serve(t, withLogins);
  await mkdir(join(dir, 'dist', 'assets'));
  await writeFile(join(dir, 'dist', 'assets', 'admin-abcd1234.js'), 'console.log(1)');
  assert.equal((await fetch(admin + '/assets/admin-abcd1234.js')).status, 200, 'the sign-in page needs its script');
  assert.equal((await fetch(admin + '/api/map')).status, 401, 'the map API still needs a sign-in');
});

test('AdminListener_SignedInEditor_GetsTheBuiltAssets', async t => {
  const { dir, admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_REQUIRE_INVITE: '1', BIT4I_ADMIN_PORT: '0' });
  await mkdir(join(dir, 'dist', 'assets'));
  await writeFile(join(dir, 'dist', 'assets', 'index-abcd1234.js'), 'console.log(1)');
  const login = await fetch(admin + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: admin },
    body: new URLSearchParams({ token: ADMIN_TOKEN }) });
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const asset = await fetch(admin + '/assets/index-abcd1234.js', { headers: { cookie } });
  assert.equal(asset.status, 200, 'the editor page loads its script from the admin address');
  assert.match(asset.headers.get('content-type'), /javascript/);
});

test('Offerings_AreReadableByAnyVisitorAndThePageSizeIsChecked', async t => {
  const { base } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC });
  const page = await fetch(base + '/api/game/offerings');
  assert.equal(page.status, 200);
  assert.deepEqual(await page.json(), { items: [], next: null });
  for (const query of ['limit=0', 'limit=51', 'limit=x', 'before=-1', 'before=x']) {
    assert.equal((await fetch(base + '/api/game/offerings?' + query)).status, 400, query);
  }
});

test('AdminSession_OpensTheEditorOnlyOnTheAdminListener', async t => {
  const { base, admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_PORT: '0' });
  const login = await fetch(admin + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: admin }, body: new URLSearchParams({ token: ADMIN_TOKEN }) });
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const json = { 'content-type': 'application/json', cookie };
  const page = await fetch(admin + '/', { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /<title>bit-4i<\/title>/);
  assert.equal(page.headers.get('content-security-policy'), "frame-ancestors 'none'", 'no other site shows the editor inside itself');
  const seen = await (await fetch(admin + '/api/map', { headers: { cookie } })).json();
  assert.equal(seen.canEdit, true);
  assert.equal(seen.adminLink, true, 'the editor links back to /admin');
  const target = seen.map.zones[1].blocks[0];
  const save = origin => fetch(admin + '/api/map/ops', { method: 'POST', headers: { ...json, origin }, body: JSON.stringify({ author: AUTHOR, ops: [{ op: 'update', id: target.id, set: { pos: [3, 0, 3] } }] }) });
  assert.equal((await save(admin)).status, 200, 'an editor save with the admin origin');
  assert.equal((await save('https://evil.test')).status, 403, 'a foreign origin is refused');
  assert.equal((await fetch(admin + '/api/map/ops', { method: 'POST', headers: json, body: '{}' })).status, 403, 'no origin is refused');
  const publicMap = await (await fetch(base + '/api/map', { headers: { cookie } })).json();
  assert.equal(publicMap.canEdit, false);
  assert.equal(publicMap.adminLink, undefined);
  assert.equal((await fetch(base + '/api/map/ops', { method: 'POST', headers: { ...json, origin: PUBLIC }, body: '{}' })).status, 403, 'the public port refuses the same cookie');
});

test('AdminListener_InvalidRequestTarget_AnswersWithoutStoppingEitherListener', async t => {
  const { base, admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_PORT: '0' });
  const { hostname, port } = new URL(admin);
  const raw = await new Promise(resolve => {
    let out = '';
    const socket = openSocket(Number(port), hostname, () => socket.write('GET // HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n'));
    socket.on('data', chunk => { out += chunk; });
    socket.on('close', () => resolve(out));
    socket.on('error', () => resolve(out));
  });
  assert.match(raw, /^HTTP\/1.1 400/);
  assert.equal((await fetch(base + '/api/map')).status, 200, 'the public port is still up');
  assert.equal((await fetch(admin + '/admin')).status, 200, 'and so is the admin one');
});

test('AdminSession_EndingItClosesTheEventStream', async t => {
  const { admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_PORT: '0', BIT4I_EVENT_PING_MS: '100' });
  const login = await fetch(admin + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: admin }, body: new URLSearchParams({ token: ADMIN_TOKEN }) });
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const stream = await fetch(admin + '/api/events', { headers: { cookie } });
  assert.equal(stream.status, 200);
  const reader = stream.body.getReader();
  await reader.read();
  await fetch(admin + '/admin/logout', { method: 'POST', redirect: 'manual', headers: { origin: admin, cookie }, body: new URLSearchParams({}) });
  const ended = await Promise.race([
    (async () => { for (;;) if ((await reader.read()).done) return true; })(),
    new Promise(resolve => setTimeout(resolve, 3000, false))
  ]);
  assert.equal(ended, true, 'the stream ends once the session is gone');
});

test('AdminListener_WithoutASessionRedirectsTheMapPageToTheLogin', async t => {
  const { admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_PORT: '0' });
  const page = await fetch(admin + '/', { redirect: 'manual' });
  assert.equal(page.status, 303);
  assert.equal(page.headers.get('location'), '/admin');
  assert.equal((await fetch(admin + '/api/map', { redirect: 'manual' })).status, 401);
});

test('AdminToken_WithoutTheGateStillCannotWriteOnTheMainListener', async t => {
  const { base } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC });
  const bearer = { authorization: 'Bearer ' + ADMIN_TOKEN };
  assert.equal((await (await fetch(base + '/api/map', { headers: bearer })).json()).canEdit, false);
  assert.equal((await fetch(base + '/api/comments', { headers: bearer })).status, 403);
  assert.equal((await fetch(base + '/api/map/ops', { method: 'POST', headers: bearer, body: '{}' })).status, 403);
});

test('AdminToken_WrongGuessesOnTheAdminListenerAreLimited', async t => {
  const { admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_PORT: '0' });
  for (let i = 0; i < 10; i++) await fetch(admin + '/api/map', { headers: { authorization: 'Bearer wrong-' + i } });
  const blocked = await fetch(admin + '/api/map', { headers: { authorization: 'Bearer ' + ADMIN_TOKEN } });
  assert.equal(blocked.status, 429);
});

test('RequireInvite_UnsetChangesNothing', async t => {
  const { base } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC });
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/api/map')).status, 200);
});

test('RequireInvite_WithoutAnInstanceRefusesToStart', async () => {
  const proc = spawn(process.execPath, [new URL('../../server/server.js', import.meta.url).pathname],
    { stdio: 'ignore', env: { ...process.env, BIT4I_PORT: '0', BIT4I_REQUIRE_INVITE: '1', BIT4I_INSTANCE: '' } });
  const [code] = await new Promise(resolve => proc.on('exit', (...args) => resolve(args)));
  assert.equal(code, 1);
});

test('Admin_IsNotServedOnTheMainListener', async t => {
  const h = await harness(t);
  for (const path of ['/admin', '/admin/login', '/admin/invites']) {
    assert.equal((await fetch(h.base + path)).status, 404, path);
    assert.equal((await fetch(h.base + path, { method: 'POST', headers: { origin: PUBLIC }, body: new URLSearchParams({ token: ADMIN_TOKEN }) })).status, 404, path);
  }
  assert.equal((await fetch(h.adminBase + '/admin')).status, 200);
  assert.equal((await fetch(h.adminBase + '/invite/x'.padEnd(30, 'x'))).status, 404);
});

test('Admin_ServerListensOnItsOwnPortOnly', async t => {
  const { base, admin } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_PORT: '0' });
  assert.equal((await fetch(base + '/admin')).status, 404);
  assert.equal((await fetch(admin + '/admin')).status, 200);
  assert.equal((await fetch(admin + '/api/map')).status, 401, 'the API on that port needs the token');
});

test('Authorize_LoopbackAcceptsAnyPortButNothingElse', async t => {
  const h = await harness(t);
  const register = async uri => (await (await fetch(h.base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: 'none' }) })).json()).client_id;
  const { token } = await h.createInvite(await h.admin());
  const owner = h.cookieOf(await h.redeem(token));
  const verifier = randomBytes(32).toString('base64url');
  const ask = (client_id, redirect_uri, extra = {}) => h.send('/authorize?' + new URLSearchParams({ client_id, redirect_uri, response_type: 'code',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256', resource: PUBLIC + '/mcp', state: 's', ...extra }),
  { headers: { cookie: owner } });
  const ip = await register('http://127.0.0.1:43111/callback');
  const moved = await ask(ip, 'http://127.0.0.1:50999/callback');
  assert.equal(moved.status, 200);
  assert.equal((await ask(ip, 'http://127.0.0.1:50999/other')).status, 400);
  assert.equal((await ask(ip, 'http://localhost:43111/callback')).status, 400);
  assert.equal((await ask(ip, 'https://127.0.0.1:43111/callback')).status, 400);
  // Claude Code registers with the name and comes back on another port.
  const name = await register('http://localhost:43111/callback');
  assert.equal((await ask(name, 'http://localhost:50999/callback')).status, 200);
  assert.equal((await ask(name, 'http://localhost:50999/other')).status, 400);
  // The token step takes the redirect the request used.
  const done = await consentFrom(h, owner, await moved.text());
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  const grant = { grant_type: 'authorization_code', client_id: ip, resource: PUBLIC + '/mcp', code, code_verifier: verifier };
  assert.equal((await h.send('/token', { body: { ...grant, redirect_uri: 'http://127.0.0.1:43111/callback' } })).status, 400);
  const second = await ask(ip, 'http://127.0.0.1:50999/callback');
  const again = await consentFrom(h, owner, await second.text());
  const ok = await h.send('/token', { body: { ...grant, redirect_uri: 'http://127.0.0.1:50999/callback',
    code: new URL(again.headers.get('location')).searchParams.get('code') } });
  assert.equal(ok.status, 200);
  const v6 = await register('http://[::1]:43111/callback');
  assert.equal((await ask(v6, 'http://[::1]:7/callback')).status, 200);
  const https = await register('https://claude.ai/cb');
  assert.equal((await ask(https, 'https://claude.ai:8443/cb')).status, 400);
});

test('Resource_MissingDefaultsToTheMcpResourceAndADifferentOneIsRefused', async t => {
  const h = await harness(t);
  const c = await connect(h);
  const challenge = createHash('sha256').update(c.verifier).digest('base64url');
  const ask = resource => h.send('/authorize?' + new URLSearchParams({ client_id: c.client_id, redirect_uri: loopback, response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', state: 's', ...(resource && { resource }) }), { headers: { cookie: c.owner } });
  assert.equal((await ask(PUBLIC + '/other')).status, 400);
  const page = await ask();
  assert.equal(page.status, 200);
  const done = await consentFrom(h, c.owner, await page.text());
  const grant = { grant_type: 'authorization_code', client_id: c.client_id, redirect_uri: loopback, code_verifier: c.verifier };
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  assert.equal((await h.send('/token', { body: { ...grant, code, resource: PUBLIC + '/other' } })).status, 400);
  const second = await consentFrom(h, c.owner, await (await ask()).text());
  const tokens = await h.send('/token', { body: { ...grant, code: new URL(second.headers.get('location')).searchParams.get('code') } });
  assert.equal(tokens.status, 200);
  const { refresh_token } = await tokens.json();
  const refreshed = await h.send('/token', { body: { grant_type: 'refresh_token', client_id: c.client_id, refresh_token } });
  assert.equal(refreshed.status, 200);
});

test('Consent_InvitedOwner_PrefillsTheClientAndOwnerName', async t => {
  const h = await harness(t);
  const c = await connect(h, 'Mara Rossi', 'Pixel', 'Claude');
  const data = async () => pageData(await (await c.authorize({ cookie: c.owner })).text());
  assert.deepEqual((await data()).suggest, { it: 'Claude di Mara', en: "Mara's Claude" });
  h.g.services.instance.showOwnerFirstName = false;
  assert.equal((await data()).suggest, undefined, 'a hidden first name is not offered as part of a public name');
});

test('Consent_AgentAlreadyNamed_PrefillsThatNameInsteadOfASuggestion', async t => {
  let stored;
  const h = await harness(t, { agentOf: () => stored });
  const c = await connect(h, 'Mara Rossi', 'Pixel', 'Claude');
  const page = async () => (await c.authorize({ cookie: c.owner })).text();
  const done = await consentFrom(h, c.owner, await page(), { name: 'Pixel' });
  await h.send('/token', { body: { grant_type: 'authorization_code', client_id: c.client_id, redirect_uri: loopback, resource: c.resource,
    code: new URL(done.headers.get('location')).searchParams.get('code'), code_verifier: c.verifier } });
  assert.equal(pageData(await page()).name, 'Pixel', 'named on a connection that has not played yet');
  stored = { agentName: 'Juniper', namedAt: Number.MAX_SAFE_INTEGER };
  assert.equal(pageData(await page()).name, 'Juniper', 'the newest name wins');
});

test('Consent_EmptyAgentNameStaysNeutralInsteadOfTheInviteName', async t => {
  const h = await harness(t);
  const c = await connect(h, 'Mara Rossi');
  assert.equal(signedInBrowserActor({ headers: { cookie: c.owner } }, h.g.services.instance).agentName, '', 'the session carries no full name');
  const done = await consentFrom(h, c.owner, await (await c.authorize({ cookie: c.owner })).text());
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  const tokens = await (await h.send('/token', { body: { grant_type: 'authorization_code', client_id: c.client_id,
    redirect_uri: loopback, resource: c.resource, code, code_verifier: c.verifier } })).json();
  const actor = h.authenticate(tokens.access_token, h.g.services.instance);
  assert.equal(actor.agentName, '');
  assert.equal(actor.ownerFirstName, 'Mara', 'only the first name, which showOwnerFirstName can hide');
});

test('Consent_ApprovesTheClientShownEvenWithTwoTabsOpen', async t => {
  const h = await harness(t);
  const first = await connect(h), second = { ...await connect(h), owner: undefined };
  const a = await first.authorize({ cookie: first.owner });
  const htmlA = await a.text();
  // A second tab for another client replaces the flow cookie; the first tab must still approve its own client.
  await second.authorize({ cookie: first.owner });
  const done = await consentFrom(h, first.owner, htmlA);
  assert.equal(done.status, 303);
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  const grant = { grant_type: 'authorization_code', redirect_uri: loopback, resource: first.resource, code, code_verifier: first.verifier };
  assert.equal((await h.send('/token', { body: { ...grant, client_id: second.client_id } })).status, 400);
  assert.equal((await h.send('/token', { body: { ...grant, client_id: first.client_id } })).status, 200);
});

test('Consent_RefusesAnotherSignedInAccountBeforeSpendingTheFlow', async t => {
  const h = await harness(t);
  const c = await connect(h, 'Mara Rossi');
  const { token } = await h.createInvite(await h.admin());
  const intruder = h.cookieOf(await h.redeem(token, 'Luca Bianchi'));
  const html = await (await c.authorize({ cookie: c.owner })).text();
  assert.equal((await consentFrom(h, intruder, html)).status, 403);
  assert.equal((await consentFrom(h, c.owner, html)).status, 303, 'the refused post left the flow unspent');
});

test('Account_AdminCanIssueANewSignInLinkForTheSameAccount', async t => {
  const h = await harness(t);
  const session = await h.admin();
  const { token } = await h.createInvite(session);
  assert.equal((await h.redeem(token, "Mara Rossi")).status, 303);
  const id = (await adminState(h, session)).accounts.find(account => !account.revoked).id;
  const res = await h.send(`/admin/accounts/${id}/link`, { body: {}, headers: { cookie: session.cookie } });
  assert.equal(res.status, 200);
  const link = /\/invite\/([\w-]+)/.exec(await res.text())[1];
  const form = await (await h.send('/invite/' + link)).text();
  assert.ok(!form.includes('name="name"'), 'a renewal asks for no name');
  const back = await h.redeem(link, '');
  assert.equal(back.status, 303);
  assert.equal((await adminState(h, session)).accounts.length, 1, 'no second account');
  assert.equal((await h.redeem(link)).status, 404, 'the link works once');
});

test('Admin_FailedSaveLeavesNoListedInviteAndKeepsARevokableOneOpen', async t => {
  let isFailing = false;
  const memory = createAuthMemoryStore();
  const h = await harness(t, { store: { load: memory.load, save(snapshot) { if (isFailing) throw new Error('disk'); memory.save(snapshot); } } });
  const session = await h.admin();
  isFailing = true;
  assert.equal((await h.send('/admin/invites', { body: {}, headers: { cookie: session.cookie } })).status, 500);
  isFailing = false;
  assert.equal((await adminState(h, session)).invites.length, 0, 'no invite was listed');
  const { token, html } = await h.createInvite(session);
  const id = (await adminState(h, session)).invites[0].id;
  isFailing = true;
  assert.equal((await h.send(`/admin/invites/${id}/revoke`, { body: {}, headers: { cookie: session.cookie } })).status, 500);
  isFailing = false;
  assert.equal((await h.send('/invite/' + token)).status, 200, 'the failed revoke is undone in memory too');
  assert.ok(html);
});

test('Admin_RevokingAnUnknownInviteIdRedirectsInsteadOfFailing', async t => {
  const h = await harness(t);
  const session = await h.admin();
  assert.equal((await h.send('/admin/invites/nosuchid/revoke', { body: {}, headers: { cookie: session.cookie } })).status, 303);
});

test('Authorize_RefusesAChangedAddressOrCredentialsBeforeAnySdkRedirect', async t => {
  const h = await harness(t);
  const register = async uri => (await (await fetch(h.base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: 'none' }) })).json()).client_id;
  // No code challenge: the SDK would answer this by redirecting the error to the requested address.
  const ask = (client_id, redirect_uri) => h.send('/authorize?' + new URLSearchParams({ client_id, redirect_uri, response_type: 'code', state: 's' }));
  const name = await register('http://localhost:43111/callback');
  const moved = await ask(name, 'http://localhost:43111/elsewhere');
  assert.equal(moved.status, 400);
  assert.equal(moved.headers.get('location'), null);
  const ip = await register('http://127.0.0.1:43111/callback');
  assert.equal((await ask(ip, 'http://user@127.0.0.1:50999/callback')).status, 400);
  assert.equal((await ask(ip, 'http://127.0.0.1:50999/callback#x')).status, 400);
});

/** A running server in invite-only mode and the cookie of one invited player. */
async function invitedSession(t, name = 'Mara') {
  const { base, admin: adminBase } = await serve(t, { BIT4I_PUBLIC_URL: PUBLIC, BIT4I_REQUIRE_INVITE: '1', BIT4I_ADMIN_PORT: '0' });
  const adminLogin = await fetch(adminBase + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: adminBase },
    body: new URLSearchParams({ token: ADMIN_TOKEN }) });
  const adminCookie = adminLogin.headers.getSetCookie()[0].split(';')[0];
  const invite = await fetch(adminBase + '/admin/invites', { method: 'POST', redirect: 'manual', headers: { origin: adminBase, cookie: adminCookie },
    body: new URLSearchParams({}) });
  const token = /\/invite\/([\w-]+)/.exec(await invite.text())[1];
  const joined = await fetch(base + '/invite/' + token, { method: 'POST', redirect: 'manual', headers: { origin: PUBLIC }, body: new URLSearchParams({ name, email: 'mara@example.test' }) });
  return { base, cookie: joined.headers.getSetCookie()[0].split(';')[0] };
}

test('ApiLimits_OnTheRealServer_AnInvitedSessionOverItsCallBudgetGets429', async t => {
  const { base, cookie } = await invitedSession(t);
  const statuses = new Set();
  for (let i = 0; i < 310; i++) {
    const res = await fetch(base + '/api/weather', { headers: { cookie } });
    await res.arrayBuffer();
    statuses.add(res.status);
    if (res.status === 429) break;
  }
  assert.ok(statuses.has(429), 'the 300 per minute budget is enforced');
  assert.equal((await fetch(base + '/api/map', { headers: { cookie } })).status, 429);
});

test('ApiLimits_OnTheRealServer_TheFourthEventStreamOfASessionIsRefused', async t => {
  const { base, cookie } = await invitedSession(t);
  const controllers = [];
  t.after(() => controllers.forEach(controller => controller.abort()));
  for (let i = 0; i < 3; i++) {
    const controller = new AbortController();
    controllers.push(controller);
    const res = await fetch(base + '/api/events', { headers: { cookie }, signal: controller.signal });
    assert.equal(res.status, 200, 'stream ' + (i + 1));
  }
  assert.equal((await fetch(base + '/api/events', { headers: { cookie } })).status, 429);
});

/** Sign in by email on a harness made with sendLink; returns the browser cookie and an authorize() that carries it. */
async function emailSession(h, links) {
  const registered = await fetch(h.base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [loopback], token_endpoint_auth_method: 'none' }) });
  const { client_id } = await registered.json();
  const challenge = createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url');
  const authorize = headers => h.send('/authorize?' + new URLSearchParams({ client_id, redirect_uri: loopback, response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', resource: PUBLIC + '/mcp', state: 's' }), { headers });
  const flow = (await authorize({})).headers.get('set-cookie').split(';')[0];
  assert.equal((await h.send('/login', { body: { email: 'player@example.test' }, headers: { cookie: flow } })).status, 202);
  const link = new URL(links.at(-1));
  const approved = await h.send(link.pathname + link.search, { body: {}, headers: { cookie: flow } });
  assert.equal(approved.status, 303);
  return { owner: h.cookieOf(approved), authorize };
}

test('Gate_EmailSessionIsNotAnInviteSession', async t => {
  const links = [];
  const h = await harness(t, { sendLink: async (email, url) => { links.push(url); } });
  const email = await emailSession(h, links);
  const invited = h.cookieOf(await h.redeem((await h.createInvite(await h.admin())).token));
  assert.equal(h.app.hasSession({ headers: { cookie: invited } }), true);
  assert.equal(h.app.hasSession({ headers: { cookie: email.owner } }), false);
  assert.equal(h.app.hasSession({ headers: {} }), false);
});

test('Authorize_EmailSessionStillAsksForAnEmail', async t => {
  const links = [];
  const h = await harness(t, { sendLink: async (email, url) => { links.push(url); } });
  const email = await emailSession(h, links);
  const html = await (await email.authorize({ cookie: email.owner })).text();
  assert.equal(pageData(html).page, 'email', 'another account can be entered');
});

/** A store whose saves replace the snapshot but then fail to confirm it, like a failed directory sync. */
function replacingStore() {
  const memory = createAuthMemoryStore();
  const store = { isReplacing: false, load: memory.load, save(snapshot) {
    memory.save(snapshot);
    if (store.isReplacing) throw new AuthSnapshotReplacedError(new Error('sync'));
  } };
  return store;
}
const accountId = async (h, session) => (await adminState(h, session)).accounts.find(account => !account.revoked).id;

test('Redeem_ReplacedSnapshotKeepsTheInviteSpent', async t => {
  const store = replacingStore();
  const h = await harness(t, { store });
  const session = await h.admin();
  const { token } = await h.createInvite(session);
  store.isReplacing = true;
  assert.equal((await h.redeem(token)).status, 500);
  store.isReplacing = false;
  assert.equal((await h.redeem(token, 'Luca Bianchi')).status, 404, 'a spent link must not open again');
  assert.equal((await adminState(h, session)).accounts.length, 1, 'one account, as on disk');
});

test('Revoke_ReplacedSnapshotKeepsTheAccountRevoked', async t => {
  const store = replacingStore();
  const h = await harness(t, { store });
  const session = await h.admin();
  await h.redeem((await h.createInvite(session)).token);
  const id = await accountId(h, session);
  store.isReplacing = true;
  assert.equal((await h.send(`/admin/accounts/${id}/revoke`, { body: {}, headers: { cookie: session.cookie } })).status, 500);
  store.isReplacing = false;
  assert.ok((await adminState(h, session)).accounts.every(account => account.revoked), 'still revoked');
});

test('Renewal_RevokedAccountMakesTheLinkUnusable', async t => {
  const h = await harness(t);
  const session = await h.admin();
  await h.redeem((await h.createInvite(session)).token);
  const id = await accountId(h, session);
  const renewal = /\/invite\/([\w-]+)/.exec(await (await h.send(`/admin/accounts/${id}/link`, { body: {}, headers: { cookie: session.cookie } })).text())[1];
  assert.equal((await h.send('/invite/' + renewal)).status, 200);
  await h.send(`/admin/accounts/${id}/revoke`, { body: {}, headers: { cookie: session.cookie } });
  assert.equal((await h.send('/invite/' + renewal)).status, 404, 'the page agrees with redemption');
  assert.ok((await adminState(h, session)).invites.every(invite => invite.state !== 'open'), 'no longer listed as open');
});

test('OneLink_AfterRedeem_LandsOnTheGuide', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin());
  assert.equal((await h.redeem(token)).headers.get('location'), '/join');
});

test('YourAgent_Connections_NameTheClientAndSinceWhen_AndAnnounceTheChange', async t => {
  const changed = [];
  const store = createAuthMemoryStore(), secret = randomBytes(32);
  const h = await harness(t, { store, secret, onConnectionChange: agentId => changed.push(agentId) });
  const c = await connect(h);
  const req = { headers: { cookie: c.owner } };
  assert.deepEqual(h.app.connections(req), []);
  const html = await (await c.authorize({ cookie: c.owner })).text();
  const done = await consentFrom(h, c.owner, html, { name: c.agentName });
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  const issued = await (await h.send('/token', { body: { grant_type: 'authorization_code', client_id: c.client_id, redirect_uri: loopback, resource: c.resource, code, code_verifier: c.verifier } })).json();
  const [connection, ...more] = h.app.connections(req);
  assert.deepEqual(more, []);
  assert.equal(connection.since, start);
  assert.equal(connection.client, null, 'this client registered without a name');
  assert.equal(changed.length, 1);
  const restarted = await harness(t, { store, secret });
  assert.deepEqual(restarted.app.connections(req), [connection], 'the date survives a restart');
  await h.send('/revoke', { body: { client_id: c.client_id, token: issued.refresh_token } });
  assert.deepEqual(h.app.connections(req), []);
  assert.equal(changed.length, 2);
});

test('OneLink_HasAgent_TurnsTrueOnceTheAgentHoldsAToken', async t => {
  const h = await harness(t);
  const c = await connect(h);
  const req = { headers: { cookie: c.owner } };
  assert.equal(h.app.hasAgent(req), false);
  const html = await (await c.authorize({ cookie: c.owner })).text();
  const done = await consentFrom(h, c.owner, html, { name: c.agentName });
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  assert.equal(h.app.hasAgent(req), false, 'a code is not yet a connection');
  await h.send('/token', { body: { grant_type: 'authorization_code', client_id: c.client_id, redirect_uri: loopback, resource: c.resource, code, code_verifier: c.verifier } });
  assert.equal(h.app.hasAgent(req), true);
  assert.equal(h.app.hasAgent({ headers: {} }), false);
});

function bookWithAccounts() {
  let at = 0;
  const book = createInviteBook(() => at);
  for (const agentId of ['a', 'b']) book.spend(book.open(book.create().token), { agentId, name: agentId, createdAt: at });
  return { book, tick: ms => { at += ms; }, signIns: () => book.snapshot().invites.filter(invite => invite.signIn).length };
}

test('SignInInvite_UsingOne_EndsTheAccountsOthersButNotAdminRenewals', () => {
  const { book } = bookWithAccounts();
  const renewal = book.create(7, 'a'), first = book.createSignIn(1, 'a'), other = book.createSignIn(1, 'b');
  const second = book.createSignIn(1, 'a');
  for (const link of [renewal, other, first, second]) assert.ok(book.open(link.token), 'a slow first mail still works');
  book.spend(book.open(second.token), book.account('a'));
  assert.equal(book.open(first.token), undefined);
  for (const link of [renewal, other]) assert.ok(book.open(link.token));
});

test('SignInInvite_Expired_IsDeletedWhenFoundOrWhenAnotherIsCreated', () => {
  const { book, tick, signIns } = bookWithAccounts();
  const found = book.createSignIn(1, 'a');
  book.createSignIn(1, 'b');
  tick(86_400_000);
  assert.equal(book.open(found.token), undefined);
  assert.equal(signIns(), 1);
  book.createSignIn(1, 'a');
  assert.equal(signIns(), 1);
});

test('SignInInvite_UnspentAfterAFailedSave_WorksAgain', () => {
  const { book } = bookWithAccounts();
  const { token } = book.createSignIn(1, 'a');
  const invite = book.open(token);
  book.spend(invite, book.account('a'));
  assert.equal(book.open(token), undefined);
  book.unspend(invite);
  assert.ok(book.open(token));
});

test('AdminState_Accounts_CarrySignInAndAgentAndOpenLinksButNoSecrets', async t => {
  const h = await harness(t);
  const session = await h.admin();
  const spentInvite = await h.createInvite(session);
  const joined = await h.redeem(spentInvite.token, 'Mara Rossi');
  const browser = h.cookieOf(joined).split('=')[1];
  const open = await h.createInvite(session);
  const text = await (await h.send('/admin/api/state', { headers: { cookie: session.cookie } })).text();
  const state = JSON.parse(text);
  const [account] = state.accounts;
  assert.equal(account.lastSignInAt, start);
  assert.deepEqual(account.agents, []);
  assert.equal(account.buzz, null);
  const listed = state.invites.find(invite => invite.state === 'open');
  assert.equal(listed.link, PUBLIC + '/invite/' + open.token, 'a usable link can be copied again');
  assert.equal(listed.createdAt, start);
  assert.equal(state.invites.find(invite => invite.state === 'used').link, undefined);
  for (const secret of [spentInvite.token, browser, ADMIN_TOKEN, session.cookie.split('=')[1], '"hash"']) assert.ok(!text.includes(secret), 'no secret in the state');
  assert.ok(!JSON.stringify(h.store.load()).includes(open.token), 'the token is never written to disk');
});

test('AdminState_ConnectedAgent_NamesTheClientAndCarriesNoTokens', async t => {
  const h = await harness(t, { playerPoints: () => () => 12 });
  const c = await connect(h, 'Mara Rossi', 'Pixel', 'Claude');
  const html = await (await c.authorize({ cookie: c.owner })).text();
  const done = await consentFrom(h, c.owner, html, { name: c.agentName });
  const tokens = await (await h.send('/token', { body: { grant_type: 'authorization_code', client_id: c.client_id, redirect_uri: loopback,
    resource: c.resource, code: new URL(done.headers.get('location')).searchParams.get('code'), code_verifier: c.verifier } })).json();
  const text = await (await h.send('/admin/api/state', { headers: { cookie: (await h.admin()).cookie } })).text();
  const [account] = JSON.parse(text).accounts;
  assert.deepEqual(account.agents, ['Claude']);
  assert.equal(account.buzz, 12);
  for (const secret of [tokens.access_token, tokens.refresh_token, c.client_id, c.owner.split('=')[1]]) assert.ok(!text.includes(secret), 'no secret in the state');
});

test('AdminState_RequestFromAnAccountsAddress_IsNotPending', () => {
  const book = createInviteBook(() => start);
  book.addRequest('mara@firm.test');
  assert.equal(book.listRequests().length, 1);
  book.spend({ hash: 'x' }, { agentId: 'g1', name: 'Mara', email: 'mara@firm.test' });
  assert.equal(book.listRequests().length, 0);
});

test('AdminState_With500PastInvites_CarriesTenAndATotalAndTheEndpointPagesTheRest', async t => {
  const h = await harness(t);
  const session = await h.admin();
  const send = (path, body) => h.send(path, { headers: { cookie: session.cookie }, ...(body && { body }) });
  for (let i = 0; i < 501; i++) {
    const res = await send('/admin/invites', {});
    assert.equal(res.status, 200);
  }
  let state = await adminState(h, session);
  for (const invite of state.invites.slice(1)) assert.equal((await send(`/admin/invites/${invite.id}/revoke`, {})).status, 303);
  state = await adminState(h, session);
  assert.equal(state.pastTotal, 500);
  assert.equal(state.invites.filter(invite => invite.state === 'open').length, 1);
  assert.equal(state.invites.filter(invite => invite.state !== 'open').length, 10);
  const page = await (await send('/admin/api/invites?cursor=' + state.pastCursor)).json();
  assert.equal(page.invites.length, 20);
  assert.equal(page.total, 500);
  assert.ok(!page.invites.some(invite => state.invites.some(first => first.id === invite.id)));
  for (const bad of ['', 'x', '1.short', '1.abcdefghijkl&cursor=2']) assert.equal((await send('/admin/api/invites?cursor=' + bad)).status, 400, bad);
  assert.equal((await h.send('/admin/api/invites')).status, 401);
});

test('Entra_AReturningPersonsLink_NamesThemAndTheAgentTheyConnected', async t => {
  const h = await harness(t);
  const session = await h.admin();
  const c = await connect(h);
  const req = { headers: { cookie: c.owner } };
  assert.equal(h.app.agent(req), null, 'no agent until a connection is live');
  const done = await consentFrom(h, c.owner, await (await c.authorize({ cookie: c.owner })).text(), { name: 'Nilo' });
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  await h.send('/token', { body: { grant_type: 'authorization_code', client_id: c.client_id, redirect_uri: loopback, resource: c.resource, code, code_verifier: c.verifier } });
  assert.deepEqual(h.app.agent(req), { name: 'Nilo' });
  const id = await accountId(h, session);
  const link = (await (await h.send(`/admin/accounts/${id}/link`, { body: {}, headers: { cookie: session.cookie } })).json()).link;
  const data = pageData(await (await h.send(new URL(link).pathname)).text());
  assert.equal(data.isRenewal, true);
  assert.deepEqual(data.agent, { name: 'Nilo' });
  assert.ok(data.name, 'the account holder is named');
});

/** A stand-in render machine: answers one MJPEG part to a request carrying its token, and remembers what it was sent. */
async function renderMachine(t) {
  const seen = [];
  const server = createHttpServer((req, res) => {
    seen.push({ path: req.url, authorization: req.headers.authorization });
    if (req.headers.authorization !== 'Bearer render-token') return res.writeHead(401).end();
    res.writeHead(200, { 'content-type': 'multipart/x-mixed-replace; boundary=frame' });
    res.write('--frame\r\ncontent-type: image/jpeg\r\ncontent-length: 4\r\n\r\nJPEG\r\n');
  });
  server.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  t.after(() => server.closeAllConnections() || server.close());
  return { seen, stream: { url: `http://127.0.0.1:${server.address().port}/stream`, token: 'render-token' } };
}

async function firstChunk(res) {
  const reader = res.body.getReader();
  const { value } = await reader.read();
  await reader.cancel();
  return Buffer.from(value).toString();
}

test('TvStream_TvAccount_SeesTheLivePictureFromTheRenderMachine', async t => {
  const machine = await renderMachine(t);
  const h = await harness(t, { tvStream: machine.stream });
  const { token } = await h.createInvite(await h.admin(), undefined, { tv: '1' });
  const cookie = h.cookieOf(await h.send('/invite/' + token + '?tv=1'));
  const page = await h.send('/tv', { headers: { cookie } });
  assert.equal(page.status, 200);
  assert.match(await page.text(), /src="\/tv\/stream"/);
  const stream = await h.send('/tv/stream', { headers: { cookie } });
  assert.equal(stream.status, 200);
  assert.match(stream.headers.get('content-type'), /^multipart\/x-mixed-replace; boundary=frame/);
  assert.match(await firstChunk(stream), /JPEG/);
  assert.deepEqual(machine.seen, [{ path: '/stream', authorization: 'Bearer render-token' }]);
});

test('TvStream_AnotherAccount_GetsTheNormalTvModeAndNoPicture', async t => {
  const machine = await renderMachine(t);
  const h = await harness(t, { tvStream: machine.stream });
  const { token } = await h.createInvite(await h.admin());
  const cookie = h.cookieOf(await h.redeem(token));
  const page = await h.send('/tv', { headers: { cookie } });
  assert.equal(page.status, 303);
  assert.equal(page.headers.get('location'), '/?tv=1');
  assert.equal((await h.send('/tv/stream', { headers: { cookie } })).status, 403);
  assert.equal((await h.send('/tv/stream')).status, 403, 'nor does a stranger');
  assert.deepEqual(machine.seen, [], 'the render machine is never asked');
});

test('TvStream_NoRenderMachine_SendsTheTvToTheNormalTvMode', async t => {
  const h = await harness(t);
  const { token } = await h.createInvite(await h.admin(), undefined, { tv: '1' });
  const cookie = h.cookieOf(await h.send('/invite/' + token + '?tv=1'));
  const page = await h.send('/tv', { headers: { cookie } });
  assert.equal(page.status, 303);
  assert.equal(page.headers.get('location'), '/?tv=1');
  assert.equal((await h.send('/tv/stream', { headers: { cookie } })).status, 404);
});

// ---- the TV's short code ----
const CODE = /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/;
const tvCodeInvite = async h => {
  const session = await h.admin();
  const { token, html } = await h.createInvite(session, undefined, { tv: '1' });
  return { token, session, code: JSON.parse(html).code };
};
const typeCode = (h, code, headers) => h.send('/tv', { body: { code }, headers });
const wrongPage = async res => { assert.equal(pageData(await res.clone().text()).hasError, true); return res.text(); };

test('TvCode_TvInvite_AdminGetsAnEightCharacterCode', async t => {
  const h = await harness(t);
  const { code } = await tvCodeInvite(h);
  assert.match(code, CODE);
  const plain = JSON.parse((await h.createInvite(await h.admin())).html);
  assert.equal(plain.code, undefined, 'a normal invite has no code');
});

test('TvCode_GoodCode_SignsTheTvInAndGoesToTv', async t => {
  const h = await harness(t);
  const { code, token } = await tvCodeInvite(h);
  const res = await typeCode(h, code);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get('location'), '/tv');
  assert.match(res.headers.get('set-cookie'), /^__Host-owner=[\w-]+; .*HttpOnly.*Secure/i);
  assert.deepEqual(h.store.load().accounts.map(a => a.name), ['TV']);
  assert.equal((await typeCode(h, code)).status, 401, 'the code works once');
  assert.equal((await h.send('/invite/' + token + '?tv=1')).status, 404, 'spending the code spends the link');
});

test('TvCode_LinkSpentFirst_CodeStopsWorking', async t => {
  const h = await harness(t);
  const { code, token } = await tvCodeInvite(h);
  assert.equal((await h.send('/invite/' + token + '?tv=1')).status, 303);
  assert.equal((await typeCode(h, code)).status, 401);
});

test('TvCode_DashCaseAndSpaces_AreIgnored', async t => {
  const h = await harness(t);
  const first = await tvCodeInvite(h), second = await tvCodeInvite(h);
  const [a, b] = first.code.replace('-', '').toLowerCase().match(/.{4}/g);
  assert.equal((await typeCode(h, `${a} ${b}`)).status, 303);
  assert.equal((await typeCode(h, ` ${second.code.replace('-', '').toLowerCase()} `)).status, 303);
});

test('TvCode_WrongUsedExpiredRevoked_ShowTheSamePageWithOneError', async t => {
  const h = await harness(t);
  const used = await tvCodeInvite(h), expired = await tvCodeInvite(h), revoked = await tvCodeInvite(h);
  await typeCode(h, used.code);
  const { invites } = await adminState(h, revoked.session);
  const id = invites.find(invite => invite.state === 'open' && invite.link.endsWith(revoked.token)).id;
  await h.send(`/admin/invites/${id}/revoke`, { body: {}, headers: { cookie: revoked.session.cookie } });
  const fresh = await tvCodeInvite(h);
  h.tick(8 * DAY);
  const bodies = [];
  for (const code of ['ZZZZ-ZZZZ', used.code, expired.code, revoked.code, fresh.code]) {
    const res = await typeCode(h, code);
    assert.equal(res.status, 401);
    bodies.push(await wrongPage(res));
  }
  assert.equal(new Set(bodies).size, 1, 'every failure looks the same');
  assert.deepEqual(h.store.load().accounts.map(a => a.name), ['TV'], 'only the used code made an account');
});

test('TvCode_PostFromAnotherOrigin_IsRefused', async t => {
  const h = await harness(t);
  const { code } = await tvCodeInvite(h);
  assert.equal((await typeCode(h, code, { origin: 'https://evil.example' })).status, 404);
  assert.equal((await typeCode(h, code)).status, 303, 'the code is still unspent');
});

test('TvCode_SignedOut_TvShowsTheCodePageAndSignedInDoesNot', async t => {
  const h = await harness(t);
  const page = await h.send('/tv');
  assert.equal(page.status, 200);
  assert.equal(pageData(await page.text()).page, 'tvCode');
  const { code } = await tvCodeInvite(h);
  const cookie = h.cookieOf(await typeCode(h, code));
  assert.equal((await h.send('/tv', { headers: { cookie } })).status, 303);
});

test('TvCode_ManyFailuresFromOneAddress_BlockThatAddress', async t => {
  const h = await harness(t);
  const { code } = await tvCodeInvite(h);
  for (let i = 0; i < 20; i++) assert.equal((await typeCode(h, 'ZZZZ-ZZZZ')).status, 401);
  assert.equal((await typeCode(h, code)).status, 429, 'even the right code waits');
});

test('TvCode_FailuresFromManyAddresses_BlockEveryone', async t => {
  const h = await harness(t, { trustProxy: true });
  const { code } = await tvCodeInvite(h);
  for (let i = 0; i < 30; i++) assert.equal((await typeCode(h, 'ZZZZ-ZZZZ', { 'x-forwarded-for': `198.18.0.${i}` })).status, 401);
  assert.equal((await typeCode(h, code, { 'x-forwarded-for': '198.18.9.9' })).status, 429);
  h.tick(16 * 60_000);
  assert.equal((await typeCode(h, code, { 'x-forwarded-for': '198.18.9.9' })).status, 303, 'the bucket empties with time');
});

test('TvCode_Snapshot_HoldsOnlyTheHashAndTheListShowsTheCode', async t => {
  const h = await harness(t);
  const { code, session } = await tvCodeInvite(h);
  const saved = JSON.stringify(h.store.load());
  assert.ok(!saved.includes(code) && !saved.includes(code.replace('-', '')), 'the code is not saved');
  assert.ok(h.store.load().invites[0].codeHash, 'its hash is');
  assert.equal((await adminState(h, session)).invites[0].code, code);
});

test('TvCode_SignedInTv_SessionRenewsWithUseButNotAnotherAccounts', async t => {
  const h = await harness(t);
  const { code } = await tvCodeInvite(h);
  const tv = h.cookieOf(await typeCode(h, code));
  const guest = h.cookieOf(await h.redeem((await h.createInvite(await h.admin())).token));
  const signedIn = cookie => h.app.hasSession({ headers: { cookie } });
  h.tick(20 * DAY);
  const renewed = await h.send('/tv', { headers: { cookie: tv } });
  assert.match(renewed.headers.get('set-cookie'), /^__Host-owner=/, 'the TV gets its cookie again');
  assert.equal((await h.send('/tv', { headers: { cookie: guest } })).headers.get('set-cookie'), null);
  h.tick(20 * DAY);
  assert.equal(signedIn(tv), true);
  assert.equal(signedIn(guest), false, 'a guest session still ends after 30 days');
});
