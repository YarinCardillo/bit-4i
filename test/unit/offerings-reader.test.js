// The offering register is readable by a player other than the one who offered.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { connector } from './agent-fixture.js';

const INSTANCE = `
export const secret = 'test-only-instance-secret';
export const issuerUrl = 'https://game.test';
export const sendLink = (email, url) => globalThis.bit4iTestSendLink(email, url);
export const instance = { allowedDomains: ['blue.test', 'red.test'], zone: 'Europe/Paris', location: { lat: 48, lon: 2 } };
`;
const OFFERING = ' idea'.repeat(40).trim();

function fakeElement(tag) {
  return { tag, children: [], dataset: {}, style: {}, setAttribute() {}, addEventListener() {}, append(...nodes) { this.children.push(...nodes); } };
}
const textsOf = node => typeof node === 'string' ? [node] : node.children.flatMap(textsOf);

test('OfferingRegister_AfterTheRitual_AnotherPlayerReadsTheOffering', async t => {
  let now = Date.parse('2026-12-07T07:00+01:00');
  t.mock.method(Date, 'now', () => now);
  const dir = await mkdtemp(join(tmpdir(), 'offerings-reader-'));
  await writeFile(join(dir, 'instance.mjs'), INSTANCE);
  const previous = process.env;
  process.env = { ...previous, BIT4I_INSTANCE: join(dir, 'instance.mjs'), BIT4I_ADMIN_TOKEN: 'test-only-admin-token',
    BIT4I_DATA: dir, BIT4I_PORT: '0', BIT4I_HOST: '127.0.0.1' };
  t.after(async () => {
    process.env = previous;
    delete globalThis.bit4iTestSendLink;
    delete globalThis.document;
    await rm(dir, { recursive: true });
  });
  const { server } = await import('../../server/server.js');
  const client = await connector(t, undefined, { owner: server });
  globalThis.bit4iTestSendLink = client.deliverLink;

  // Player A: an agent that works, then offers, through the MCP tools.
  const { access_token } = await client.login('one@blue.test');
  for (const intent of [{ kind: 'work' }, { kind: 'offer', text: OFFERING }]) {
    const result = await client.rpc(access_token, 'tools/call', { name: 'set_intent', arguments: { requestId: intent.kind, intent } });
    assert.equal(result.isError, false, result.content[0].text);
  }

  // Player B: another account, signed in to the viewer with their own browser session.
  const cookie = await client.login('two@red.test', async ({ confirm }) =>
    (await confirm()).headers.get('set-cookie').split(';')[0]);
  const read = async path => (await fetch(client.base + path, { headers: { cookie } })).json();

  t.mock.method(Math, 'random', () => 0);
  now = (await read('/api/game')).nextRitualAt;
  const { items } = await read('/api/game/offerings');
  assert.equal(items.length, 1);
  assert.equal(items[0].text, OFFERING);
  assert.equal(items[0].outcome.kind, 'round');
  const { creatures } = await read('/api/game');
  assert.equal(creatures.find(c => c.agentId === items[0].agentId)?.agentName, items[0].agentName);

  // What B's offerings list shows for that item.
  globalThis.document = { createElement: fakeElement };
  const { offeringRow } = await import('../../src/viewer/game-offerings.js');
  const texts = textsOf(offeringRow(items[0], { line: () => 'outcome line', stamp: () => 'Mon 18:00', theme: { rounds: { common: { color: '#fff' } } } }));
  for (const shown of [items[0].agentName, OFFERING, 'outcome line']) assert.ok(texts.includes(shown), shown);
});
