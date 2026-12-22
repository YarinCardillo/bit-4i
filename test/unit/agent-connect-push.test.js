import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../support/office.js';
import { connector } from './agent-fixture.js';

const INSTANCE = `
export const secret = 'test-only-instance-secret';
export const issuerUrl = 'https://game.test';
export const sendLink = (email, url) => globalThis.bit4iTestSendLink(email, url);
export const instance = { allowedDomains: ['blue.test'], zone: 'Europe/Rome', location: { lat: 45, lon: 9 } };
`;
const EVENT_TIMEOUT_MS = 5000;

/** Reads the event stream until a game event without a sequence number: the one that is not a game commit. */
async function nextPush(reader) {
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    assert.equal(done, false, 'the stream closed');
    buffer += new TextDecoder().decode(value);
    if (/data: \{"type":"game"\}/.test(buffer)) return;
  }
}

test('ConnectingAnAgent_TellsThePlayersOpenPage', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'connect-push-'));
  await writeFile(join(dir, 'instance.mjs'), INSTANCE);
  await writeFile(join(dir, 'map.json'), await readFile(new URL('../../offices/demo/map.json', import.meta.url)));
  const previous = process.env;
  process.env = { ...previous, BIT4I_INSTANCE: join(dir, 'instance.mjs'), BIT4I_ADMIN_TOKEN: 'test-only-admin-token', BIT4I_DATA: dir, BIT4I_PORT: '0', BIT4I_HOST: '127.0.0.1' };
  t.after(async () => {
    process.env = previous;
    delete globalThis.bit4iTestSendLink;
    await rm(dir, { recursive: true });
  });
  const { server } = await import('../../server/server.js');
  const client = await connector(t, undefined, { owner: server });
  globalThis.bit4iTestSendLink = client.deliverLink;

  await client.login('one@blue.test', async ({ confirm }) => {
    const approved = await confirm();
    const owner = approved.headers.getSetCookie().map(cookie => cookie.split(';')[0]).find(cookie => cookie.startsWith('__Host-owner='));
    const read = async () => (await fetch(client.base + '/api/game', { headers: { cookie: owner } })).json();
    const { hasAgent, connections } = (await read()).you;
    assert.deepEqual({ hasAgent, connections }, { hasAgent: false, connections: [] });
    const abort = new AbortController();
    t.after(() => abort.abort());
    const stream = await fetch(client.base + '/api/events', { headers: { cookie: owner }, signal: AbortSignal.any([abort.signal, AbortSignal.timeout(EVENT_TIMEOUT_MS)]) });
    const reader = stream.body.getReader();
    await reader.read(); // the hello
    const code = new URL(approved.headers.get('location')).searchParams.get('code');
    const push = nextPush(reader);
    const tokens = await client.request('/token', { grant_type: 'authorization_code', client_id: client.client_id,
      redirect_uri: client.redirect_uri, resource: client.resource, code, code_verifier: client.code_verifier });
    assert.equal(tokens.status, 200);
    await push;
    assert.equal((await read()).you.hasAgent, true);
    // The page knows the player's own creature before it draws its first frame.
    const mapOf = async headers => (await (await fetch(client.base + '/api/map', { headers })).json()).game.creature;
    const { agentId, model } = (await read()).you;
    assert.deepEqual(await mapOf({ cookie: owner }), { agentId, model, equippedBySlot: {}, crowned: false });
    assert.equal(await mapOf({}), null);
  });
});
