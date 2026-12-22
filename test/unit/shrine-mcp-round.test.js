import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../support/office.js';
import { connector } from './agent-fixture.js';
import { SHRINE_POINT } from '../../server/map-roles.js';

const INSTANCE = `
export const secret = 'test-only-instance-secret';
export const issuerUrl = 'https://game.test';
export const sendLink = (email, url) => globalThis.bit4iTestSendLink(email, url);
export const instance = { allowedDomains: ['blue.test', 'red.test'], zone: 'Europe/Paris', location: { lat: 48, lon: 2 } };
`;
const OFFERING = ' idea'.repeat(40).trim();

// Two agents play one round through the MCP tools only, on the shipped map.
test('ShrineRound_TwoAgentsOfferAndWear_ThroughMcpTools', async t => {
  let now = Date.parse('2026-12-07T07:00+01:00');
  t.mock.method(Date, 'now', () => now);
  const dir = await mkdtemp(join(tmpdir(), 'shrine-round-'));
  await writeFile(join(dir, 'instance.mjs'), INSTANCE);
  const previous = process.env;
  process.env = { ...previous, BIT4I_INSTANCE: join(dir, 'instance.mjs'), BIT4I_ADMIN_TOKEN: 'test-only-admin-token',
    BIT4I_DATA: dir, BIT4I_PORT: '0', BIT4I_HOST: '127.0.0.1' };
  t.after(async () => {
    process.env = previous;
    delete globalThis.bit4iTestSendLink;
    await rm(dir, { recursive: true });
  });
  const { server } = await import('../../server/server.js');
  const client = await connector(t, undefined, { owner: server });
  globalThis.bit4iTestSendLink = client.deliverLink;
  const call = async (token, name, args = {}) => {
    const result = await client.rpc(token, 'tools/call', { name, arguments: args });
    return { isError: result.isError, data: JSON.parse(result.content[0].text) };
  };
  const act = async (token, requestId, intent) => {
    const { isError, data } = await call(token, 'set_intent', { requestId, intent });
    assert.equal(isError, false, JSON.stringify(data));
    return data;
  };

  const players = [];
  for (const email of ['one@blue.test', 'two@red.test']) {
    const tokens = await client.login(email);
    const init = await client.rpc(tokens.access_token, 'initialize', { protocolVersion: '2025-11-25',
      capabilities: {}, clientInfo: { name: 'test', version: '1' } });
    assert.match(init.instructions, /shrine/i);
    assert.match(init.instructions, /offer/);
    const first = (await call(tokens.access_token, 'get_digest')).data;
    assert.equal(first.collection.owned.length, 0);
    await act(tokens.access_token, 'work', { kind: 'work' });
    await act(tokens.access_token, 'offer', { kind: 'offer', text: OFFERING });
    players.push({ refresh: tokens.refresh_token });
  }

  assert.equal((await fetch(client.base + '/api/game')).headers.get('X-Game-Scale'), '1');
  const game = async () => (await fetch(client.base + '/api/game')).json();
  const { nextRitualAt } = await game();
  now = nextRitualAt;
  t.mock.method(Math, 'random', () => 0);
  const { events } = await game();
  const ritual = events.find(e => e.kind === 'ritual');
  assert.deepEqual(ritual.place, { role: 'shrine', point: SHRINE_POINT }, 'the ritual happens at the monolith');

  for (const player of players) {
    const response = await client.refresh(player.refresh);
    const token = (await response.json()).access_token;
    const { data: digest } = await call(token, 'get_digest');
    assert.match(digest.summary, /common round: you got mint/);
    assert.deepEqual(digest.collection.owned, ['mint']);
    assert.equal(digest.collection.lifetimeRounds, 1);
    assert.equal(digest.collection.titleKey, 'preSeed');

    const refused = await call(token, 'set_intent', { requestId: 'bad', intent: { kind: 'wear', itemId: 'coral' } });
    assert.equal(refused.isError, true);
    assert.equal(refused.data.code, 'unowned');
    await act(token, 'wear', { kind: 'wear', itemId: 'mint' });
    assert.equal((await call(token, 'get_digest')).data.collection.equippedBySlot.form, 'mint');
  }
});
