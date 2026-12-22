import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAuthMemoryStore } from '../../server/auth-store.js';
import { connector, hour, start } from './agent-fixture.js';
import { pageData } from '../support/page-data.js';

/** A memory store whose saves can be made to fail, counting the ones that succeed. */
function flakyStore() {
  const inner = createAuthMemoryStore();
  const store = { saves: 0, isFailing: false, load: () => inner.load(),
    save(snapshot) {
      if (store.isFailing) throw new Error('disk full');
      store.saves++;
      inner.save(snapshot);
    } };
  return store;
}

// Past the time in which the windows of one app may renew the same token.
const LATER = 3 * 60_000;

test('VerifiedDomainEnrols', async t => {
  const { login, actor, refresh, g } = await connector(t);
  const { access_token, refresh_token, expires_in } = await login();
  assert.equal(expires_in, 3600);
  const owner = actor(access_token);
  assert.equal(owner.domain, 'example.test');
  assert.ok(owner.agentId);
  assert.equal(owner.agentName, '');
  assert.ok(!JSON.stringify(owner).includes('player'));
  g.services.now = () => start + 60_000;
  assert.deepEqual(actor((await login()).access_token), owner);
  assert.throws(() => actor({ email: 'player@example.test', verified: true, agentId: 'other' }));
  g.services.now = () => start + hour;
  assert.throws(() => actor(access_token));
  assert.deepEqual(actor((await (await refresh(refresh_token)).json()).access_token), owner);
  g.services.now = () => start + hour + LATER;
  assert.equal((await refresh(refresh_token)).status, 400);
});

test('SubdomainDenied', async t => {
  const { login, g } = await connector(t);
  g.services.instance.companyNames = { 'sub.example.test': 'example.test' };
  assert.equal(await login('player@sub.example.test'), undefined);
  assert.equal(await login('a@sub.test@example.test'), undefined);
  g.services.instance.allowedDomains = [];
  assert.equal(await login(), undefined);
});

test('RevokedSessionDenied', async t => {
  const { login, rpc, g, actor, refresh } = await connector(t);
  const { access_token, refresh_token } = await login();
  g.services.instance.allowedDomains = ['other.test'];
  assert.throws(() => actor(access_token));
  assert.equal((await refresh(refresh_token)).status, 400);
  for (const name of ['get_digest', 'set_intent']) {
    assert.equal((await rpc(access_token, 'tools/call', { name })).status, 401);
  }
  assert.equal(g.state.turns.length, 0);
});

test('RevocationInvalidatesAccessAndRefreshForOnlyThatLogin', async t => {
  const { login, actor, refresh, revoke, g } = await connector(t);
  const first = await login();
  g.services.now = () => start + 60_000;
  const second = await login();
  assert.equal((await revoke(first.refresh_token)).status, 200);
  assert.throws(() => actor(first.access_token));
  assert.equal((await refresh(first.refresh_token)).status, 400);
  assert.equal(actor(second.access_token).domain, 'example.test');
});

test('LoginLinkRequiresTheSameBrowserAndExpiresAfterFifteenMinutes', async t => {
  const { login, g } = await connector(t);
  await login(undefined, async ({ confirm, verify, request, cookie }) => {
    const path = verify.pathname + verify.search;
    assert.equal((await request(path, {}, { origin: verify.origin })).status, 403);
    assert.equal((await request(path, {}, { cookie, origin: 'https://other.test' })).status, 403);
    g.services.now = () => start + 15 * 60_000;
    assert.equal((await confirm()).status, 403);
  });
});

test('FreshFlowsCannotReplaceAnOutstandingLink', async t => {
  const { login, g } = await connector(t);
  // A finished sign-in keeps the client for 30 days; an unused one lapses after ten minutes.
  await login('warm@example.test');
  const first = await login(undefined, flow => flow);
  g.services.now = () => start + 14 * 60_000;
  assert.equal(await login('PLAYER@example.test', () => 'sent'), undefined);
  assert.equal((await first.confirm()).status, 303);
  assert.equal(await login(undefined, () => 'sent'), 'sent');
  g.services.now = () => start + 29 * 60_000;
  assert.equal(await login(undefined, () => 'sent'), 'sent');
});

test('ConsumedLinkStillHasAnAddressCooldown', async t => {
  const { login, g } = await connector(t);
  await login();
  g.services.now = () => start + 59_999;
  assert.equal(await login('PLAYER@example.test', () => 'sent'), undefined);
  g.services.now = () => start + 60_000;
  assert.equal(await login(undefined, () => 'sent'), 'sent');
});

test('MailLimitsUseRollingDomainAndInstanceHoursWithIdenticalReplies', async t => {
  const attempts = [];
  const { requestLink, register, g } = await connector(t, email => attempts.push(email));
  g.services.instance.allowedDomains.push('two.test', 'three.test', 'four.test');
  const { body } = await requestLink('first@example.test');
  const request = async (email, id) => assert.equal((await requestLink(email, id)).body, body);
  await request('FIRST@EXAMPLE.TEST');
  await request('blocked@other.test');
  // An unused client lapses after ten minutes, so each later step registers its own.
  const fresh = async () => (await (await register()).json()).client_id;
  g.services.now = () => start + 30 * 60_000;
  let id = await fresh();
  for (let i = 1; i < 20; i++) await request(i + '@example.test', id);
  await request('extra@EXAMPLE.test', id);
  assert.equal(attempts.length, 20);
  for (const domain of ['two.test', 'three.test']) {
    for (let i = 0; i < 20; i++) await request(i + '@' + domain, id);
  }
  await request('next@four.test', id);
  assert.equal(attempts.length, 60);
  g.services.now = () => start + hour;
  const { client_id } = await (await register()).json();
  assert.ok(client_id);
  await request('extra@example.test', client_id);
  await request('next@four.test', client_id);
  assert.equal(attempts.length, 61);
  assert.equal(attempts.at(-1), 'extra@example.test');
});

test('DeliveryFailureDoesNotRevealTheAttemptOrAllowAnImmediateRetry', async t => {
  let attempts = 0;
  const { requestLink } = await connector(t, async () => { attempts++; throw new Error('delivery failed'); });
  const { body } = await requestLink('one@example.test');
  assert.equal((await requestLink('one@example.test')).body, body);
  assert.equal((await requestLink('one@other.test')).body, body);
  assert.equal(attempts, 1);
});

test('OnlyCompletedLoginsKeepTheirClientAfterTenMinutes', async t => {
  const { g, login, register, authorize, refresh } = await connector(t);
  const { refresh_token } = await login();
  const unused = await (await register()).json();
  g.services.now = () => start + 10 * 60_000;
  const expired = await authorize(unused.client_id);
  assert.equal(expired.status, 400);
  assert.equal((await expired.json()).error, 'invalid_client');
  assert.equal((await refresh(refresh_token)).status, 200);
});

test('Registration_PerIpOverflowEvictsThatIpsOldestUnusedClient', async t => {
  const { g, register, authorize } = await connector(t);
  const ids = [];
  for (let i = 0; i < 65; i++) {
    g.services.now = () => start + 1000 * (i + 1);
    const registered = await register();
    assert.equal(registered.status, 201);
    ids.push((await registered.json()).client_id);
  }
  assert.equal((await authorize(ids[0])).status, 400);
  assert.equal((await authorize(ids[1])).status, 200);
  assert.equal((await authorize(ids[64])).status, 200);
});

const day = 24 * hour;
const savedClient = (n, lastUsedAt) => ({ id: 'c' + n, client: { client_id: 'c' + n, redirect_uris: ['https://connector.test/callback'],
  token_endpoint_auth_method: 'none' }, lastUsedAt, expiresAt: lastUsedAt + 30 * day, completed: true });

test('RestartKeepsClientsRefreshTokensAndBrowserSessions', async t => {
  const { createAuthMemoryStore } = await import('../../server/auth-store.js');
  const config = { store: createAuthMemoryStore(), secret: randomBytes(32) };
  const first = await connector(t, undefined, config);
  const { refresh_token, access_token } = await first.login();
  const restarted = await connector(t, undefined, config);
  assert.equal((await restarted.authorize(first.client_id)).status, 200);
  const renewed = await restarted.refresh(refresh_token, first.client_id);
  assert.equal(renewed.status, 200);
  const owner = restarted.actor((await renewed.json()).access_token);
  assert.equal(owner.domain, 'example.test');
  assert.deepEqual(restarted.actor(access_token), owner, 'a restart asks no app to renew');
  assert.equal(config.store.load().browser.length, 1);
});

test('Registration_BodyOverAFewKilobytes_IsRefusedAndNotStored', async t => {
  const store = createAuthMemoryStore();
  const { base, redirect_uri } = await connector(t, undefined, { store });
  const send = client_name => fetch(base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none', client_name }) });
  const before = store.load().clients.length;
  assert.equal((await send('x'.repeat(9000))).status, 413);
  assert.equal(store.load().clients.length, before);
  assert.equal((await send('x'.repeat(4000))).status, 201);
});

test('CompletedClient_WithNoLiveGrantLeft_CanStillSignInAgain', async t => {
  const store = createAuthMemoryStore();
  const c = await connector(t, undefined, { store });
  const { refresh_token } = await c.login();
  await c.revoke(refresh_token);
  assert.ok(store.load().clients.some(({ id }) => id === c.client_id), 'a client keeps the id it was given');
  assert.equal((await c.authorize()).status, 200);
});

test('CompletedClients_WithNoLiveGrant_OnlyTheTwoHundredMostRecentStay', async t => {
  const store = createAuthMemoryStore();
  const c = await connector(t, undefined, { store });
  await c.login();
  const saved = store.load(), [mine] = saved.clients.filter(({ id }) => id === c.client_id);
  const others = Array.from({ length: 260 }, (_, i) => ({ ...mine, id: `idle-${i}`, client: { ...mine.client, client_id: `idle-${i}` }, lastUsedAt: mine.lastUsedAt - 1000 - i }));
  store.save({ ...saved, clients: [...saved.clients, ...others] });
  const again = await connector(t, undefined, { store });
  await again.login();
  const left = store.load().clients.map(({ id }) => id);
  assert.equal(left.filter(id => id.startsWith('idle-')).length, 200);
  assert.ok(left.includes('idle-0') && !left.includes('idle-259'), 'the least recently used go');
  assert.ok(left.includes(c.client_id), 'one with a live grant does not count');
});

test('RestartKeepsRevocation', async t => {
  const { createAuthMemoryStore } = await import('../../server/auth-store.js');
  const config = { store: createAuthMemoryStore(), secret: randomBytes(32) };
  const first = await connector(t, undefined, config);
  const kept = await first.login();
  first.g.services.now = () => start + 60_000;
  const revoked = await first.login();
  assert.equal((await first.revoke(revoked.refresh_token)).status, 200);
  const restarted = await connector(t, undefined, config);
  restarted.g.services.now = () => start + 60_000;
  assert.equal((await restarted.refresh(revoked.refresh_token, first.client_id)).status, 400);
  assert.equal((await restarted.refresh(kept.refresh_token, first.client_id)).status, 200);
});

test('AuthFileHoldsNoRawTokenAndIsPrivate', async t => {
  const { createAuthFileStore } = await import('../../server/auth-store.js');
  const dir = await mkdtemp(join(tmpdir(), 'auth-'));
  t.after(() => rm(dir, { recursive: true }));
  const path = join(dir, 'auth.json');
  const { login } = await connector(t, undefined, { store: createAuthFileStore(path) });
  const { refresh_token, access_token } = await login();
  const text = await readFile(path, 'utf8');
  assert.ok(text.includes('example.test'));
  assert.ok(!text.includes(refresh_token) && !text.includes(access_token));
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test('RegistrationBurst_NeverRevokesACompletedClient', async t => {
  const { g, login, register, actor, refresh } = await connector(t);
  const { access_token, refresh_token } = await login();
  // Advance the SDK's per-IP registration clock independently of the instance clock.
  let sdkTime = Date.now();
  t.mock.method(Date, 'now', () => sdkTime);
  g.services.now = () => start + 1;
  for (let i = 0; i < 140; i++) {
    sdkTime += hour;
    assert.equal((await register()).status, 201);
  }
  assert.equal(actor(access_token).domain, 'example.test');
  assert.equal((await refresh(refresh_token)).status, 200);
});

test('Registration_FullGlobalRegistryEvictsTheOldestUnusedClientInsteadOfRefusing', async t => {
  const { createAuthMemoryStore } = await import('../../server/auth-store.js');
  const store = createAuthMemoryStore();
  store.save({ version: 1, clients: Array.from({ length: 128 }, (_, n) => ({ ...savedClient(n, start + n), completed: false, expiresAt: start + 10 * 60_000 })), refresh: [], browser: [] });
  const { authorize } = await connector(t, undefined, { store });
  assert.equal((await authorize('c0')).status, 400);
  assert.equal((await authorize('c1')).status, 200);
});

const savedGrant = (n, clientId, agentId) => ({ key: 'k' + n, clientId, connectionId: 'conn' + n, expiresAt: start + 20 * day,
  actor: { agentId, domain: 'example.test', agentName: '' } });

test('CompletedLoginsBeyondTheAccountCapRevokeOnlyThatAccountsGrantOnItsOldestClient', async t => {
  const { createAuthMemoryStore } = await import('../../server/auth-store.js');
  const store = createAuthMemoryStore(), secret = randomBytes(32);
  const mine = createHmac('sha256', secret).update('player@example.test').digest('base64url');
  // The account holds five clients; another account shares the oldest one (c0) and holds two of its own.
  const clients = [...Array.from({ length: 5 }, (_, n) => savedClient(n, start + 1000 + n)), savedClient(100, start), savedClient(101, start)];
  const refresh = [...Array.from({ length: 5 }, (_, n) => savedGrant(n, 'c' + n, mine)),
    savedGrant(10, 'c0', 'other'), savedGrant(11, 'c100', 'other'), savedGrant(12, 'c101', 'other')];
  store.save({ version: 1, clients, refresh, browser: [] });
  const { login } = await connector(t, undefined, { store, secret });
  await login();
  const keys = store.load().refresh.map(entry => entry.key);
  assert.ok(!keys.includes('k0'), 'the account\'s grant on its oldest client is revoked');
  for (const key of ['k1', 'k4', 'k10', 'k11', 'k12']) assert.ok(keys.includes(key), key + ' stays');
});

test('SecondAccountAtItsCap_NeverEvictsTheFirstAccountsClientOrTokens', async t => {
  const { createAuthMemoryStore } = await import('../../server/auth-store.js');
  const store = createAuthMemoryStore(), secret = randomBytes(32);
  const mine = createHmac('sha256', secret).update('player@example.test').digest('base64url');
  store.save({ version: 1, clients: Array.from({ length: 6 }, (_, n) => savedClient(n, start + n)),
    refresh: [...Array.from({ length: 5 }, (_, n) => savedGrant(n, 'c' + n, mine)), savedGrant(20, 'c5', 'other')], browser: [] });
  const { login, authorize } = await connector(t, undefined, { store, secret });
  await login();
  const saved = store.load();
  assert.deepEqual(saved.refresh.filter(entry => entry.actor.agentId === 'other').map(entry => entry.key), ['k20']);
  assert.equal((await authorize('c5')).status, 200, 'the other account\'s client survives');
});

test('RefreshTokenReuse_FromWindowsOfOneAppAtOnce_GivesEachItsOwnTokens', async t => {
  const { login, refresh, actor } = await connector(t);
  const first = await login();
  const answers = await Promise.all([1, 2, 3].map(async () => (await refresh(first.refresh_token)).json()));
  for (const { access_token } of answers) assert.ok(actor(access_token).agentId);
  assert.equal((await refresh(answers[0].refresh_token)).status, 200);
  assert.equal((await refresh(answers[2].refresh_token)).status, 200);
});

test('RefreshTokenReuse_FromTwoWindowsAtTheConnectionCap_EndsNobodysConnection', async t => {
  const { login, refresh, actor, g } = await connector(t);
  let at = start;
  g.services.now = () => at;
  const connections = [];
  for (let i = 0; i < 5; i++) { connections.push(await login()); at += 61_000; }
  await refresh(connections[0].refresh_token);
  const twin = await (await refresh(connections[0].refresh_token)).json();
  for (const { access_token } of connections.slice(1)) assert.ok(actor(access_token).agentId);
  const next = await refresh(twin.refresh_token);
  assert.ok(actor((await next.json()).access_token).agentId, 'the app that renews keeps its own connection');
});

test('RefreshTokenReuse_RevokesTheConnection', async t => {
  const { login, refresh, actor, g } = await connector(t);
  const first = await login();
  const rotated = await (await refresh(first.refresh_token)).json();
  g.services.now = () => start + LATER;
  assert.equal((await refresh(first.refresh_token)).status, 400);
  assert.throws(() => actor(rotated.access_token));
  assert.equal((await refresh(rotated.refresh_token)).status, 400);
});

test('ConsentPage_ShowsTheEscapedClientNameWithAWarningAndRefusesAnOddHost', async t => {
  let sent;
  const { base, request, requestLink, redirect_uri } = await connector(t, async (email, url) => { sent = new URL(url); });
  const register = async (uri, client_name) => (await fetch(base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: 'none', client_name }) })).json();
  const named = await register(redirect_uri, '<b>Bot</b>');
  const { cookie } = await requestLink('player@example.test', named.client_id);
  const html = await (await request(sent.pathname + sent.search, null, { cookie })).text();
  assert.ok(pageData(html).clientName === '<b>Bot</b>' && !html.includes('<b>Bot</b>'), 'carried as data, never as markup');
  assert.match(pageData(html).labels.warn.en, /only connections you started yourself/i);
  const odd = await register('https://a"b.test/cb');
  const refused = await request('/authorize?' + new URLSearchParams({ client_id: odd.client_id, redirect_uri: 'https://a"b.test/cb',
    response_type: 'code', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' }));
  assert.equal(refused.status, 400);
});

test('Registration_SpoofedLeftmostForwardedForDoesNotChangeTheIpKey', async t => {
  const { createOwnerAuth } = await import('../../server/owner-auth.js');
  const { game } = await import('./agent-fixture.js');
  const app = createOwnerAuth({ instance: game().services.instance, issuerUrl: new URL('https://game.test'), secret: randomBytes(32), trustProxy: true });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const register = forwarded => fetch(base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': forwarded },
    body: JSON.stringify({ redirect_uris: ['https://connector.test/callback'], token_endpoint_auth_method: 'none' }) }).then(r => r.json());
  const first = await register('198.51.100.1, 203.0.113.9');
  for (let i = 0; i < 64; i++) await register(`198.51.100.${10 + i}, 203.0.113.9`);
  const authorize = id => fetch(base + '/authorize?' + new URLSearchParams({ client_id: id, redirect_uri: 'https://connector.test/callback',
    response_type: 'code', code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' }));
  assert.equal((await authorize(first.client_id)).status, 400, '65 registrations from one real address evict the first');
  const other = await register('198.51.100.1, 203.0.113.77');
  assert.equal((await authorize(other.client_id)).status, 200);
});

test('UseKeepsAClientAliveAndThirtyIdleDaysDropIt', async t => {
  const { login, refresh, authorize, g } = await connector(t);
  const first = await login();
  g.services.now = () => start + 29 * day;
  const second = await (await refresh(first.refresh_token)).json();
  g.services.now = () => start + 58 * day;
  assert.equal((await refresh(second.refresh_token)).status, 200);
  const other = await connector(t);
  await other.login();
  other.g.services.now = () => start + 30 * day;
  const dropped = await other.authorize();
  assert.equal(dropped.status, 400);
  assert.equal((await dropped.json()).error, 'invalid_client');
  assert.equal(typeof authorize, 'function');
});

test('ClientExpiringBetweenCodeAndExchangeAnswersInvalidGrant', async t => {
  const c = await connector(t);
  await c.login();
  const lapse = start + 30 * day;
  c.g.services.now = () => lapse - 6000;
  const callback = await c.login('other@example.test', async ({ confirm }) => new URL((await confirm()).headers.get('location')));
  let calls = 0;
  // The SDK checks the client once, then the exchange runs after the registration lapsed.
  c.g.services.now = () => (++calls === 1 ? lapse - 6000 : lapse + 1000);
  const res = await c.request('/token', { grant_type: 'authorization_code', client_id: c.client_id,
    redirect_uri: c.redirect_uri, resource: c.resource, code: callback.searchParams.get('code'), code_verifier: c.code_verifier });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_grant');
});

test('PendingClient_StaysValidThroughTheWholeEmailSignInWindow', async t => {
  const c = await connector(t);
  c.g.services.now = () => start + 9 * 60_000;
  const callback = await c.login(undefined, async ({ confirm }) => {
    c.g.services.now = () => start + 20 * 60_000;
    return new URL((await confirm()).headers.get('location'));
  });
  const res = await c.request('/token', { grant_type: 'authorization_code', client_id: c.client_id,
    redirect_uri: c.redirect_uri, resource: c.resource, code: callback.searchParams.get('code'), code_verifier: c.code_verifier });
  assert.equal(res.status, 200);
});

test('Registration_NeverEvictsAClientWhoseSignInIsInProgress', async t => {
  const { register, authorize, client_id } = await connector(t);
  const ids = [client_id];
  for (let i = 1; i < 64; i++) ids.push((await (await register()).json()).client_id);
  for (const id of ids) assert.equal((await authorize(id)).status, 200);
  const refused = await register();
  assert.equal(refused.status, 400, 'a full quota with every client mid sign-in refuses');
  for (const id of ids) assert.equal((await authorize(id)).status, 200, 'none was evicted');
});

test('RefreshTokenReuse_DetectsAnOlderTokenAfterTwoRotations', async t => {
  const { login, refresh, actor, g } = await connector(t);
  const first = await login();
  const second = await (await refresh(first.refresh_token)).json();
  const third = await (await refresh(second.refresh_token)).json();
  g.services.now = () => start + LATER;
  assert.equal((await refresh(first.refresh_token)).status, 400);
  assert.throws(() => actor(third.access_token));
  assert.equal((await refresh(third.refresh_token)).status, 400);
});

test('RefreshTokenReuse_FailedSaveCanBeRetriedAndStillRevokes', async t => {
  const store = flakyStore();
  const { login, refresh, g } = await connector(t, undefined, { store });
  const first = await login();
  const second = await (await refresh(first.refresh_token)).json();
  g.services.now = () => start + LATER;
  store.isFailing = true;
  assert.equal((await refresh(first.refresh_token)).status, 500);
  store.isFailing = false;
  assert.equal((await refresh(first.refresh_token)).status, 400);
  assert.equal((await refresh(second.refresh_token)).status, 400, 'the connection ended once the save worked');
  assert.equal(store.load().refresh.length, 0, 'the saved file no longer holds the connection');
});

test('ConsentPage_AcceptsAnHttpsIpv6Callback', async t => {
  const { base, request } = await connector(t);
  const uri = 'https://[2001:db8::1]:8443/cb';
  const { client_id } = await (await fetch(base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [uri], token_endpoint_auth_method: 'none' }) })).json();
  const res = await request('/authorize?' + new URLSearchParams({ client_id, redirect_uri: uri, response_type: 'code',
    code_challenge: 'a'.repeat(43), code_challenge_method: 'S256' }));
  assert.equal(res.status, 200);
});

test('ChangedSecretFailsClosed', async t => {
  const { createAuthMemoryStore } = await import('../../server/auth-store.js');
  const config = { store: createAuthMemoryStore(), secret: randomBytes(32) };
  const first = await connector(t, undefined, config);
  const { refresh_token } = await first.login();
  const other = await connector(t, undefined, { ...config, secret: randomBytes(32) });
  assert.equal((await other.refresh(refresh_token, first.client_id)).status, 400);
});

test('RefreshRotation_SavesOnceAndStaysRetryableWhenTheSaveFails', async t => {
  const store = flakyStore();
  const c = await connector(t, undefined, { store, secret: randomBytes(32) });
  const { refresh_token } = await c.login();
  store.isFailing = true;
  assert.equal((await c.refresh(refresh_token)).status, 500);
  store.isFailing = false;
  const before = store.saves;
  assert.equal((await c.refresh(refresh_token)).status, 200);
  assert.equal(store.saves - before, 1);
  assert.equal(store.load().refresh.length, 1);
});

test('Revocation_FailedSaveCanBeRetriedWithTheSameAccessToken', async t => {
  const store = flakyStore();
  const c = await connector(t, undefined, { store, secret: randomBytes(32) });
  const { access_token } = await c.login();
  store.isFailing = true;
  assert.equal((await c.revoke(access_token)).status, 500);
  store.isFailing = false;
  assert.equal((await c.revoke(access_token)).status, 200);
  assert.equal(store.load().refresh.length, 0);
});

test('FileStore_FlushesTheFileBeforeRenameAndSyncsTheDirectoryBeforeReturning', async t => {
  const { createAuthFileStore } = await import('../../server/auth-store.js');
  const fs = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'auth-'));
  t.after(() => rm(dir, { recursive: true }));
  const path = join(dir, 'auth.json');
  const calls = [];
  for (const name of ['fsyncSync', 'renameSync']) {
    const original = fs.default[name];
    t.mock.method(fs.default, name, (...args) => { calls.push(name); return original(...args); });
  }
  createAuthFileStore(path).save({ version: 1, clients: [], refresh: [], browser: [] });
  assert.deepEqual(calls, ['fsyncSync', 'renameSync', 'fsyncSync']);
});

test('ConfidentialClientSecret_IsNeverStoredRawAndStillAuthenticatesAfterARestart', async t => {
  const { createAuthFileStore } = await import('../../server/auth-store.js');
  const dir = await mkdtemp(join(tmpdir(), 'auth-'));
  t.after(() => rm(dir, { recursive: true }));
  const path = join(dir, 'auth.json');
  const config = { store: createAuthFileStore(path), secret: randomBytes(32) };
  const first = await connector(t, undefined, config);
  const registered = await fetch(first.base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [first.redirect_uri], token_endpoint_auth_method: 'client_secret_post' }) });
  assert.equal(registered.status, 201);
  const { client_id, client_secret } = await registered.json();
  assert.ok(client_secret);
  assert.ok(!(await readFile(path, 'utf8')).includes(client_secret));
  const restarted = await connector(t, undefined, config);
  const revoke = secret => restarted.request('/revoke', { client_id, token: 'unknown', ...(secret && { client_secret: secret }) });
  assert.equal((await revoke(client_secret)).status, 200);
  assert.equal((await revoke('wrong' + client_secret)).status, 400);
  assert.equal((await revoke()).status, 400);
});

test('Restart_DropsAndSavesRemovalOfCredentialsForDomainsNoLongerAllowed', async t => {
  const { createOwnerAuth } = await import('../../server/owner-auth.js');
  const config = { store: createAuthMemoryStore(), secret: randomBytes(32) };
  const first = await connector(t, undefined, config);
  await first.login();
  assert.equal(config.store.load().refresh.length, 1);
  assert.equal(config.store.load().browser.length, 1);
  createOwnerAuth({ instance: { allowedDomains: ['other.test'] }, issuerUrl: new URL('https://game.test'),
    sendLink() {}, now: () => start, ...config });
  assert.equal(config.store.load().refresh.length, 0);
  assert.equal(config.store.load().browser.length, 0);
});

test('WrongResourceExchange_DoesNotPromoteOrExtendTheClient', async t => {
  const c = await connector(t);
  const callback = await c.login(undefined, async ({ confirm }) => new URL((await confirm()).headers.get('location')));
  c.g.services.now = () => start + 30_000;
  const res = await c.request('/token', { grant_type: 'authorization_code', client_id: c.client_id,
    redirect_uri: c.redirect_uri, resource: 'https://game.test/other', code: callback.searchParams.get('code'), code_verifier: c.code_verifier });
  assert.equal(res.status, 400);
  c.g.services.now = () => start + hour;
  assert.equal((await c.authorize()).status, 400);
});

test('TokenRequestForAClientLapsedBeforeTheRequestAnswersInvalidClient', async t => {
  const c = await connector(t);
  const callback = await c.login(undefined, async ({ confirm }) => new URL((await confirm()).headers.get('location')));
  c.g.services.now = () => start + hour;
  const res = await c.request('/token', { grant_type: 'authorization_code', client_id: c.client_id,
    redirect_uri: c.redirect_uri, resource: c.resource, code: callback.searchParams.get('code'), code_verifier: c.code_verifier });
  assert.equal(res.status, 400);
  assert.equal((await res.json()).error, 'invalid_client');
});

test('FileStore_ShortWritesStillStoreTheWholeSnapshot', async t => {
  const { createAuthFileStore } = await import('../../server/auth-store.js');
  const fs = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'auth-'));
  t.after(() => rm(dir, { recursive: true }));
  const original = fs.default.writeSync;
  const SHORT = 5;
  t.mock.method(fs.default, 'writeSync', (fd, data, offset = 0, length = data.length - offset) => typeof data === 'string'
    ? original(fd, data.slice(0, SHORT))
    : original(fd, data, offset, Math.min(length, SHORT)));
  const store = createAuthFileStore(join(dir, 'auth.json'));
  const snapshot = { version: 1, clients: [], refresh: [], browser: [], note: 'x'.repeat(100) };
  store.save(snapshot);
  assert.deepEqual(store.load(), snapshot);
});

test('FileStore_TellsAFailureBeforeTheRenameFromOneAfterIt', async t => {
  const { createAuthFileStore, AuthSnapshotReplacedError } = await import('../../server/auth-store.js');
  const fs = await import('node:fs');
  const dir = await mkdtemp(join(tmpdir(), 'auth-'));
  t.after(() => rm(dir, { recursive: true }));
  const store = createAuthFileStore(join(dir, 'auth.json'));
  const old = { version: 1, clients: [], refresh: [], browser: [], note: 'old' };
  const next = { ...old, note: 'new' };
  store.save(old);
  const original = fs.default.fsyncSync;
  let failAt = 1, calls = 0;
  t.mock.method(fs.default, 'fsyncSync', (...args) => {
    if (++calls === failAt) throw new Error('sync failed');
    return original(...args);
  });
  assert.throws(() => store.save(next), error => !(error instanceof AuthSnapshotReplacedError));
  assert.deepEqual(store.load(), old);
  failAt = calls + 2;
  assert.throws(() => store.save(next), AuthSnapshotReplacedError);
  assert.deepEqual(store.load(), next);
});

test('ReplacedSnapshotError_KeepsTheStateThatMatchesTheFile', async t => {
  const { AuthSnapshotReplacedError } = await import('../../server/auth-store.js');
  const store = flakyStore();
  const save = store.save;
  store.save = snapshot => {
    if (!store.isFailing) return save(snapshot);
    store.isFailing = false;
    save(snapshot);
    store.isFailing = true;
    throw new AuthSnapshotReplacedError(new Error('sync failed'));
  };
  const c = await connector(t, undefined, { store, secret: randomBytes(32) });
  const first = await c.login();
  store.isFailing = true;
  assert.equal((await c.refresh(first.refresh_token)).status, 500);
  store.isFailing = false;
  // The file holds the rotated snapshot, so the old token is gone in memory too.
  assert.equal(store.load().refresh.length, 1);
  assert.equal((await c.refresh(first.refresh_token)).status, 400);
  c.g.services.now = () => start + 60_000;
  const second = await c.login();
  store.isFailing = true;
  assert.equal((await c.revoke(second.refresh_token)).status, 500);
  store.isFailing = false;
  assert.equal(store.load().refresh.length, 1);
  assert.equal((await c.revoke(second.refresh_token)).status, 200);
  assert.throws(() => c.actor(second.access_token));
});

test('Restart_HashesAPlaintextClientSecretFromAnEarlierSnapshotAndStillAuthenticatesIt', async t => {
  const store = createAuthMemoryStore();
  const raw = 'a'.repeat(64);
  store.save({ version: 1, clients: [{ id: 'old', lastUsedAt: start, expiresAt: start + 30 * day, completed: true,
    client: { client_id: 'old', redirect_uris: ['https://connector.test/callback'], token_endpoint_auth_method: 'client_secret_post', client_secret: raw } }],
  refresh: [savedGrant(0, 'old', 'other')], browser: [] });
  const c = await connector(t, undefined, { store, secret: randomBytes(32) });
  assert.ok(!JSON.stringify(store.load()).includes(raw));
  const revoke = secret => c.request('/revoke', { client_id: 'old', token: 'unknown', client_secret: secret });
  assert.equal((await revoke(raw)).status, 200);
  assert.equal((await revoke('b'.repeat(64))).status, 400);
  assert.ok(!JSON.stringify(store.load()).includes(raw));
});

test('ClientSecretCheck_AppliesToEveryRouteVariantTheSdkAccepts', async t => {
  const c = await connector(t);
  const registered = await fetch(c.base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [c.redirect_uri], token_endpoint_auth_method: 'client_secret_post' }) });
  const { client_id, client_secret } = await registered.json();
  for (const path of ['/revoke', '/revoke/', '/revoke//', '/REVOKE', '/revoke/?a=1']) {
    assert.equal((await c.request(path, { client_id, token: 'x', client_secret })).status, 200, path);
    assert.equal((await c.request(path, { client_id, token: 'x', client_secret: 'wrong' })).status, 400, path);
  }
});

test('SignInAtTheCap_FailedSaveKeepsTheClientThatWouldHaveBeenEvicted', async t => {
  const store = flakyStore();
  store.save({ version: 1, clients: Array.from({ length: 128 }, (_, n) => savedClient(n, start + 1000 + n)),
    refresh: Array.from({ length: 128 }, (_, n) => savedGrant(n, 'c' + n, 'other' + n)), browser: [] });
  const c = await connector(t, undefined, { store, secret: randomBytes(32) });
  const callback = await c.login(undefined, async ({ confirm }) => new URL((await confirm()).headers.get('location')));
  store.isFailing = true;
  const res = await c.request('/token', { grant_type: 'authorization_code', client_id: c.client_id,
    redirect_uri: c.redirect_uri, resource: c.resource, code: callback.searchParams.get('code'), code_verifier: c.code_verifier });
  assert.equal(res.status, 500);
  store.isFailing = false;
  assert.equal((await c.authorize('c0')).status, 200);
  assert.ok((await c.register()).ok);
  assert.ok(store.load().clients.some(({ id }) => id === 'c0'));
});

test('RefreshFailedSave_LeavesTheClientBookkeepingUntouched', async t => {
  const store = flakyStore();
  const c = await connector(t, undefined, { store, secret: randomBytes(32) });
  const { refresh_token } = await c.login();
  const saved = () => store.load().clients.find(({ id }) => id === c.client_id);
  const { lastUsedAt, expiresAt } = saved();
  c.g.services.now = () => start + day;
  store.isFailing = true;
  assert.equal((await c.refresh(refresh_token)).status, 500);
  store.isFailing = false;
  assert.ok((await c.register()).ok);
  assert.deepEqual({ lastUsedAt: saved().lastUsedAt, expiresAt: saved().expiresAt }, { lastUsedAt, expiresAt });
});

test('AgentNameIsChosenAtConsentAndNeverDerivedFromTheEmail', async t => {
  const { login, actor } = await connector(t);
  const nameOf = async (email, name) => actor((await login(email, null, name)).access_token).agentName;
  assert.equal(await nameOf('rossi.mario@example.test'), '');
  assert.equal(await nameOf('anna.bianchi@example.test', "Nadia's Claude"), "Nadia's Claude");
  assert.equal(await nameOf('luca@example.test', 'Nadia’s Claude'), 'Nadia’s Claude');
});

test('RepeatedConsentOnOneClient_KeepsOnlyTheCapOfLiveGrantsAndRevokesTheOldest', async t => {
  const store = flakyStore();
  const { login, refresh, g } = await connector(t, undefined, { store });
  const issued = [];
  for (let i = 0; i < 7; i++) {
    g.services.now = () => start + i * 2 * 60_000;
    issued.push(await login());
  }
  assert.equal(store.load().refresh.length, 5);
  assert.equal((await refresh(issued[0].refresh_token)).status, 400);
  assert.equal((await refresh(issued[1].refresh_token)).status, 400);
  assert.equal((await refresh(issued[6].refresh_token)).status, 200);
});
