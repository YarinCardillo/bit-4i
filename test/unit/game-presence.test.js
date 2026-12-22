import assert from 'node:assert/strict';
import fs from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connector } from './agent-fixture.js';

const HOUR = 3600_000;

async function waitForPlayerChange(stream) {
  const { value, done } = await stream.read();
  assert.equal(done, false);
  assert.match(new TextDecoder().decode(value), /"type":"game"/);
}

test('GamePresenceFollowsActiveTurnsAndSignedInViewerConnections', { timeout: 15_000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'bit4i-presence-'));
  const instance = join(directory, 'instance.mjs');
  let now = Date.parse('2026-12-07T08:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const env = process.env;
  t.after(async () => {
    process.env = env;
    delete globalThis.deliverPresenceLink;
    await rm(directory, { recursive: true });
  });
  await writeFile(instance, `
    export const instance = { allowedDomains: ['example.test'], zone: 'UTC' };
    export const issuerUrl = 'https://game.test';
    export const secret = 'test-only-presence-secret';
    export const sendLink = (...args) => globalThis.deliverPresenceLink(...args);
  `);
  process.env = { ...env, BIT4I_INSTANCE: instance, BIT4I_DATA: directory,
    BIT4I_ADMIN_TOKEN: 'test-only-admin-token', BIT4I_PORT: '0', BIT4I_HOST: '127.0.0.1' };
  const { server } = await import('../../server/server.js');
  const client = await connector(t, undefined, { owner: server });
  globalThis.deliverPresenceLink = client.deliverLink;
  async function read(path, cookie = '') {
    const response = await client.request('/api/game' + path, null, { cookie });
    assert.equal(response.status, 200);
    return response.json();
  }
  async function browserCookie(email) {
    return client.login(email, async ({ confirm }) => {
      const response = await confirm();
      assert.equal(response.status, 303);
      return response.headers.get('set-cookie').split(';')[0];
    });
  }
  async function connect(cookie) {
    const abort = new AbortController();
    t.after(() => abort.abort());
    const response = await fetch(client.base + '/api/events', { headers: { cookie }, signal: abort.signal });
    assert.equal(response.status, 200);
    const stream = response.body.getReader();
    const { value } = await stream.read();
    assert.match(new TextDecoder().decode(value), /"type":"hello"/);
    return stream;
  }

  const { access_token } = await client.login('agent@example.test');
  const result = await client.rpc(access_token, 'tools/call', {
    name: 'set_intent', arguments: { requestId: 'work', intent: { kind: 'work' } }
  });
  assert.equal(result.isError, false);
  const { creatures: [agent] } = await read('');
  const card = () => read('/cards/' + agent.agentId);
  assert.equal(agent.isPresent, true);
  assert.equal((await card()).isPresent, true);
  now += 8 * HOUR;
  assert.equal((await read('')).creatures[0].isPresent, false);
  assert.equal((await card()).isPresent, false);

  // A browser learns which agent is its own, so that ?follow=me can centre on it; anonymous viewers learn nothing.
  assert.equal((await read('', await browserCookie('agent@example.test'))).you.agentId, agent.agentId);
  assert.equal((await read('')).you, undefined);
  const observer = await browserCookie('observer@example.test');
  const player = await browserCookie('visitor@example.test');
  const observerStream = await connect(observer);
  const first = await connect(player);
  await waitForPlayerChange(observerStream);
  const second = await connect(player);
  const roster = async () => (await read('', observer)).players;
  const present = await roster();
  assert.equal(present.length, 2);
  for (const entry of present) assert.deepEqual(Object.keys(entry), ['agentId', 'name']);
  for (const entry of present) assert.ok(entry.name, 'every player has a roster label');
  assert.equal((await read('')).players, undefined);
  assert.equal((await read('', '__Host-owner=invalid')).players, undefined);
  await first.cancel();
  assert.deepEqual(await roster(), present);
  await second.cancel();
  await waitForPlayerChange(observerStream);
  assert.equal((await roster()).length, 1);
  // A heartbeat that finds the session expired must survive a failed snapshot write and close just that stream.
  const HEARTBEAT_MS = 25_000;
  const SESSION_MS = 31 * 24 * HOUR;
  t.mock.timers.enable({ apis: ['setInterval'] });
  const expiring = await connect(player);
  now += SESSION_MS;
  t.mock.method(fs, 'renameSync', () => { throw new Error('disk full'); });
  t.mock.timers.tick(HEARTBEAT_MS);
  assert.equal((await expiring.read()).done, true);
});
