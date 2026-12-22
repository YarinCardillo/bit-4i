import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { connector } from './agent-fixture.js';
import { pageData } from '../support/page-data.js';
import { office, settings } from '../support/office.js';

// The instance config is a module, so its sendLink reaches the test through this hook.
const INSTANCE_CONFIG = `
export const secret = 'test-only-instance-secret';
export const issuerUrl = 'https://game.test';
export const sendLink = (email, url) => globalThis.bit4iTestSendLink(email, url);
export const instance = { allowedDomains: ['example.test'] };
`;

test('GameRestart_KeepsAgentRefreshTokensValid', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'game-auth-'));
  const config = join(dir, 'instance.mjs');
  await writeFile(config, INSTANCE_CONFIG);
  const data = join(dir, 'data');
  const previous = process.env.BIT4I_INSTANCE;
  process.env.BIT4I_INSTANCE = config;
  t.after(async () => {
    if (previous === undefined) delete process.env.BIT4I_INSTANCE; else process.env.BIT4I_INSTANCE = previous;
    delete globalThis.bit4iTestSendLink;
    await rm(dir, { recursive: true });
  });
  const { openGame } = await import('../../server/game-runtime.js');
  const start = () => openGame({ directory: data, location: { lat: 0, lon: 0 }, getMap: () => ({ zones: [] }), notify: () => {}, office, settings });

  const first = await connector(t, undefined, { owner: (await start()).owner });
  globalThis.bit4iTestSendLink = first.deliverLink;
  const { refresh_token } = await first.login();

  const restarted = await connector(t, undefined, { owner: (await start()).owner });
  const renewed = await restarted.refresh(refresh_token, first.client_id);
  assert.equal(renewed.status, 200);
  assert.ok((await renewed.json()).access_token);
});

test('GameRestart_EmptyAllowlistPurgesCredentialsBeforeTheDomainIsReAdded', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'game-auth-'));
  const configFor = async (name, domains) => {
    const path = join(dir, name);
    await writeFile(path, INSTANCE_CONFIG.replace("['example.test']", JSON.stringify(domains)));
    return path;
  };
  const allowed = await configFor('allowed.mjs', ['example.test']);
  const empty = await configFor('empty.mjs', []);
  const data = join(dir, 'data');
  const previous = process.env.BIT4I_INSTANCE;
  t.after(async () => {
    if (previous === undefined) delete process.env.BIT4I_INSTANCE; else process.env.BIT4I_INSTANCE = previous;
    delete globalThis.bit4iTestSendLink;
    await rm(dir, { recursive: true });
  });
  const { openGame } = await import('../../server/game-runtime.js');
  const start = config => {
    process.env.BIT4I_INSTANCE = config;
    return openGame({ directory: data, location: { lat: 0, lon: 0 }, getMap: () => ({ zones: [] }), notify: () => {}, office, settings });
  };

  const first = await connector(t, undefined, { owner: (await start(allowed)).owner });
  globalThis.bit4iTestSendLink = first.deliverLink;
  const { refresh_token } = await first.login();

  assert.equal((await start(empty)).owner, null);
  const readded = await connector(t, undefined, { owner: (await start(allowed)).owner });
  assert.equal((await readded.refresh(refresh_token, first.client_id)).status, 400);
});

test('GameRestart_InviteOnlyKeepsInvitedSessionsAndRefreshTokens', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'game-auth-'));
  const config = join(dir, 'instance.mjs');
  await writeFile(config, INSTANCE_CONFIG.replace("['example.test']", '[]'));
  const previous = { ...process.env };
  Object.assign(process.env, { BIT4I_INSTANCE: config, BIT4I_PUBLIC_URL: 'https://game.test', BIT4I_ADMIN_TOKEN: 'admin-token-for-tests-only' });
  t.after(async () => {
    for (const key of ['BIT4I_INSTANCE', 'BIT4I_PUBLIC_URL', 'BIT4I_ADMIN_TOKEN']) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
    await rm(dir, { recursive: true });
  });
  const { openGame } = await import('../../server/game-runtime.js');
  const start = () => openGame({ directory: join(dir, 'data'), location: { lat: 0, lon: 0 }, getMap: () => ({ zones: [] }), notify: () => {}, office, settings });
  const listen = async app => {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    return 'http://127.0.0.1:' + server.address().port;
  };
  const post = (base, path, body, headers = {}) => fetch(base + path, { method: 'POST', redirect: 'manual', body: new URLSearchParams(body), headers });
  const redirect = 'http://127.0.0.1:43111/callback', verifier = randomBytes(32).toString('base64url');
  const resource = 'https://game.test/mcp';

  const first = (await start()).owner;
  const admin = await listen(first.admin), base = await listen(first);
  const login = await post(admin, '/admin/login', { token: 'admin-token-for-tests-only' }, { origin: admin });
  const cookie = login.headers.getSetCookie()[0].split(';')[0];
  const html = await (await post(admin, '/admin/invites', {}, { cookie, origin: admin })).text();
  const invite = /\/invito\/([\w-]+)/.exec(html)[1];
  const joined = await post(base, '/invito/' + invite, { name: 'Mara', email: 'mara@example.test' }, { origin: 'https://game.test' });
  const owner = joined.headers.getSetCookie()[0].split(';')[0];
  const { client_id } = await (await fetch(base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [redirect], token_endpoint_auth_method: 'none' }) })).json();
  const query = new URLSearchParams({ client_id, redirect_uri: redirect, response_type: 'code', resource, state: 's',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
  const consent = async base => (await fetch(base + '/authorize?' + query, { headers: { cookie: owner } })).text();
  const flow = pageData(await consent(base)).flow;
  const done = await post(base, '/consent', { flow }, { cookie: owner, origin: 'https://game.test' });
  const code = new URL(done.headers.get('location')).searchParams.get('code');
  const { refresh_token } = await (await post(base, '/token', { grant_type: 'authorization_code', client_id, redirect_uri: redirect,
    resource, code, code_verifier: verifier })).json();

  const restarted = await listen((await start()).owner);
  assert.equal(pageData(await consent(restarted)).action, '/consent', 'the invited browser session survives');
  assert.equal((await post(restarted, '/token', { grant_type: 'refresh_token', client_id, refresh_token })).status, 200);
});

test('Game_WithoutAPublicUrlMountsNoInviteRoutes', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'game-auth-'));
  const config = join(dir, 'instance.mjs');
  await writeFile(config, INSTANCE_CONFIG);
  const previous = { ...process.env };
  Object.assign(process.env, { BIT4I_INSTANCE: config, BIT4I_ADMIN_TOKEN: 'admin-token-for-tests-only' });
  delete process.env.BIT4I_PUBLIC_URL;
  t.after(async () => {
    for (const key of ['BIT4I_INSTANCE', 'BIT4I_PUBLIC_URL', 'BIT4I_ADMIN_TOKEN']) {
      if (previous[key] === undefined) delete process.env[key]; else process.env[key] = previous[key];
    }
    await rm(dir, { recursive: true });
  });
  const { openGame } = await import('../../server/game-runtime.js');
  const { owner } = await openGame({ directory: join(dir, 'data'), location: { lat: 0, lon: 0 }, getMap: () => ({ zones: [] }), notify: () => {}, office, settings });
  const listen = async app => {
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    t.after(() => server.close());
    return 'http://127.0.0.1:' + server.address().port;
  };
  assert.equal((await fetch(await listen(owner) + '/invito/' + 'x'.repeat(43))).status, 404);
  const admin = await listen(owner.admin);
  assert.equal((await fetch(admin + '/admin')).status, 404);
});
