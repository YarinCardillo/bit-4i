import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { Server } from 'node:http';
import '../support/office.js';
import { balance, earn } from '../../server/buzz-ledger.js';
import { queueOffering } from '../../server/shrine.js';

export const hour = 3600_000;
export const start = Date.parse('2026-03-29T11:00Z');
export const entry = { x: -3.03, z: -0.07 }, seat = { x: 3.03, z: -0.07 };
export const map = { revision: 7, zones: [{ blocks: [
  { kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [{ at: [0, 0, 0], size: [8, 0.1, 6] }] },
  { kind: 'wall', len: 3, thick: 0.2, rot: 90, pos: [0, 0, 0] }
] }] };

export function resolveRole(map, role, occupiedIds, idlePoint) {
  if (role === 'seat' && !occupiedIds.has('desk')) return { role, point: seat, objectId: 'desk' };
  return { role, point: role === 'quiet' ? idlePoint : entry };
}

export function game() {
  let state = { agents: [], scripts: [], turns: [], pending: [], ledger: [], collections: {},
    presence: {}, events: [], seq: 0, checkpoint: start };
  const receipts = new Map();
  let tail = Promise.resolve();
  const instance = { allowedDomains: ['EXAMPLE.test'], zone: 'Europe/Paris', location: { lat: 48, lon: 2 },
    theme: { schedule: { name: 'ritual', time: 1080, role: 'shrine', durationMinutes: 10, reward: 'resolveOfferings' } } };
  const services = {
    instance, map, now: () => start, resolveRole, isAgentSeat: (map, id) => id === 'desk', store: { snapshot: () => structuredClone(state) },
    transact(key, payload, at, change) {
      const result = tail.then(() => {
        if (receipts.has(key)) {
          const prior = receipts.get(key);
          if (JSON.stringify(prior.payload) !== JSON.stringify(payload)) throw new Error('conflict');
          return prior.value;
        }
        const draft = structuredClone(state);
        const value = change(draft);
        state = draft;
        receipts.set(key, { payload, value });
        return value;
      });
      tail = result.catch(() => {});
      return result;
    },
    eventsAfter(seq, id) { return state.events.filter(e => e.seq > seq && (!id || e.agents.includes(id))); },
    appendEvent(draft, at, agents, place, kind, data) {
      const event = { at, agents, place, kind, data, seq: ++draft.seq, day: '2026-03-29', week: '2026-03-23' };
      draft.events.push(event);
      return event;
    },
    advance(from, through) {
      return [29, 30, 31].map(date => ({ at: Date.parse('2026-03-' + date + 'T16:00Z'), kind: 'ritual',
        day: '2026-03-' + date, week: date === 29 ? '2026-03-23' : '2026-03-30' }))
        .filter(tick => tick.at > from && tick.at <= through);
    },
    earn, balance, queueOffering,
    progress: () => ({ ownedByRarity: {}, equippedBySlot: {}, titleKey: 'garage', lifetimeRounds: 0 }),
    wear(draft, agentId, itemId) {
      if (!draft.collections[agentId]?.owned.includes(itemId)) throw new Error('unowned');
      return draft.collections[agentId].equippedBySlot = { hat: itemId };
    }
  };
  return { services, get state() { return state; }, get receiptKeys() { return [...receipts.keys()]; } };
}

/** owner: the running game server or a sign-in app whose sendLink calls the returned deliverLink. */
export async function connector(t, deliver, { store, secret = randomBytes(32), owner } = {}) {
  const { createOwnerAuth, authenticate } = await import('../../server/owner-auth.js');
  const g = game();
  const { services } = g;
  const issuerUrl = new URL('https://game.test');
  let link;
  const deliverLink = deliver ?? (async (email, url) => { link = { email, url }; });
  let server = owner;
  if (!(owner instanceof Server)) {
    const app = owner ?? createOwnerAuth({ instance: services.instance, issuerUrl, secret, store,
      now: () => services.now(), sendLink: deliverLink });
    app.all('/mcp', async (req, res) => {
      const { handleMcp } = await import('../../server/mcp-server.js');
      await handleMcp(req, res, services);
    });
    server = app.listen(0, '127.0.0.1');
  }
  if (!server.listening) await once(server, 'listening');
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  const request = (path, body, headers = {}) => fetch(base + path, { redirect: 'manual', headers,
    ...(body && { method: 'POST', body: new URLSearchParams(body) }) });
  const redirect_uri = 'https://connector.test/callback';
  const register = () => fetch(base + '/register', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [redirect_uri], token_endpoint_auth_method: 'none' }) });
  const response = await register();
  assert.equal(response.status, 201);
  const { client_id } = await response.json();
  const code_verifier = randomBytes(32).toString('base64url');
  const code_challenge = createHash('sha256').update(code_verifier).digest('base64url');
  const resource = issuerUrl.origin + '/mcp';
  const authorize = (id = client_id) => request('/authorize?' + new URLSearchParams({
    client_id: id, redirect_uri, response_type: 'code', code_challenge, code_challenge_method: 'S256', resource, state: 'test' }));
  async function requestLink(email, id = client_id) {
    link = undefined;
    const page = await authorize(id);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get('referrer-policy'), 'strict-origin');
    const cookie = page.headers.get('set-cookie').split(';')[0];
    const sent = await request('/login', { email }, { cookie, origin: issuerUrl.origin });
    assert.equal(sent.status, 202);
    return { cookie, body: await sent.text() };
  }
  async function login(email = 'player@Example.TEST', beforeConsent = null, name) {
    const { cookie } = await requestLink(email);
    if (!link) return;
    assert.equal(link.email.toLowerCase(), email.toLowerCase());
    const verify = new URL(link.url);
    const confirm = (body = {}) => request(verify.pathname + verify.search, body, { cookie, origin: issuerUrl.origin });
    if (beforeConsent) return beforeConsent({ confirm, verify, request, cookie });
    const consent = await request(verify.pathname + verify.search, null, { cookie });
    assert.equal(consent.status, 200);
    assert.ok(consent.headers.get('content-security-policy').includes(new URL(redirect_uri).origin));
    const approved = await confirm(name === undefined ? {} : { name });
    assert.equal(approved.status, 303);
    assert.match(approved.headers.get('set-cookie'), /HttpOnly.*Secure.*SameSite=Lax/i);
    assert.equal((await confirm()).status, 403);
    const callback = new URL(approved.headers.get('location'));
    assert.equal(callback.searchParams.get('state'), 'test');
    const grant = { grant_type: 'authorization_code', client_id, redirect_uri, resource,
      code: callback.searchParams.get('code'), code_verifier };
    assert.equal((await request('/token', { ...grant, code_verifier: 'x'.repeat(43) })).status, 400);
    const tokens = await request('/token', grant);
    assert.equal(tokens.status, 200);
    assert.equal((await request('/token', grant)).status, 400);
    return tokens.json();
  }
  async function rpc(token, method, params = {}, headers = {}) {
    const res = await fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + token, ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
    if (!res.ok) return { status: res.status };
    return (await res.json()).result;
  }
  return { g, deliverLink, rpc, login, requestLink, register, authorize, base, request, client_id, code_verifier, redirect_uri, resource, actor: token => authenticate(token, services.instance),
    revoke: token => request('/revoke', { client_id, token }),
    refresh: (refresh_token, id = client_id) => request('/token', { client_id: id, grant_type: 'refresh_token', refresh_token, resource }) };
}

export const actor = { agentId: 'a', agentName: 'Bot A', domain: 'example.test' };
export const other = { ...actor, agentId: 'b', agentName: 'Bot B' };
export async function play() {
  const { createAgentTurns } = await import('../../server/agent-turns.js');
  const g = game();
  const turns = createAgentTurns(g.services);
  const act = (requestId, intent = { kind: 'work' }, who = actor) =>
    turns.setIntent(who, { requestId, intent });
  return { g, ...turns, act };
}
