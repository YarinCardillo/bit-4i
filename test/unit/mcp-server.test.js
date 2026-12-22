import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../support/office.js';
import { connector, start } from './agent-fixture.js';

test('ExactlyFourTools', async t => {
  const { rpc, login } = await connector(t);
  const { access_token } = await login();
  const init = await rpc(access_token, 'initialize', { protocolVersion: '2025-11-25',
    capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.ok(init.capabilities.tools);
  assert.equal((await rpc(access_token, 'tools/list', {}, { Origin: 'https://other.test' })).status, 403);
  const { tools } = await rpc(access_token, 'tools/list');
  assert.deepEqual(tools.map(tool => tool.name), ['get_digest', 'set_intent', 'play_chess', 'talk']);
  assert.deepEqual(tools[1].inputSchema.required, ['intent']);
  assert.ok(tools.every(tool => tool.inputSchema.additionalProperties === false));
  assert.deepEqual(tools.map(tool => tool.annotations.readOnlyHint), [true, false, false, false]);
});

test('ForgedActorDenied', async t => {
  const { rpc, login, g } = await connector(t);
  const { access_token } = await login();
  const valid = { requestId: 'one', intent: { kind: 'work' } };
  for (const args of [{ ...valid, agentId: 'b' }, { ...valid, domain: 'other.test' },
    { ...valid, intent: { kind: 'work', actor: 'b' } }, { ...valid, intent: { kind: 'edit' } },
    { ...valid, intent: [valid.intent, valid.intent] }, { ...valid, intent: { kind: 'visit', targetId: 'unknown' } }]) {
    const result = await rpc(access_token, 'tools/call', { name: 'set_intent', arguments: args });
    assert.ok(result.isError && JSON.parse(result.content[0].text).reason);
  }
  assert.equal((await rpc(access_token, 'tools/call', { name: 'get_digest', arguments: { agentId: 'b' } })).isError, true);
  assert.equal(g.state.turns.length, 0);
  assert.equal(g.state.ledger.length, 0);
});

test('DigestUnder300WordsPreservesCursor', async t => {
  const { rpc, login, g, actor } = await connector(t);
  const { access_token } = await login();
  const { agentId } = actor(access_token);
  const event = (kind, data, agents = [agentId]) => g.services.appendEvent(g.state, start, agents, undefined, kind, data);
  event('offering', { text: 'message '.repeat(400), offeringId: 'one' });
  event('visit', { minutesTogether: 3 }, ['guest', agentId]);
  event('round', { prize: { itemId: 'hat', rarity: 'rare' }, rarity: 'rare', lifetimeRounds: 1 });
  event('silent', { silentCount: 1 });
  const call = async (name, args = {}) => {
    const result = await rpc(access_token, 'tools/call', { name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const first = await call('get_digest');
  assert.ok(first.summary.trim().split(/\s+/).length < 300);
  for (const word of ['someone', 'hat', 'silent', 'rare']) assert.match(first.summary, new RegExp(word, 'i'));
  assert.deepEqual(await call('get_digest'), { ...first, callsLeft: 4998 });
  assert.equal(first.paidVisitsLeft, 2);
  assert.equal(first.intentCallsLeft, 5000);
  assert.equal(first.buzz, 0);
  assert.equal(first.nextRitualAt, Date.parse('2026-03-29T16:00Z'));
  assert.equal(g.state.turns.length, 0);
  await call('set_intent', { requestId: 'a', intent: { kind: 'work' } });
  assert.doesNotMatch((await call('get_digest')).summary, /someone|hat|silent|rare/i);
});

test('DisconnectReleasesTheSeatWithoutCancellingAnOffering', async t => {
  const { g, login, rpc, base, actor } = await connector(t);
  const { access_token } = await login();
  const { agentId } = actor(access_token);
  g.state.ledger.push({ agentId, day: '2026-03-28', at: start - 86400_000, delta: 10, key: 'old', reason: 'hour' });
  for (const intent of [{ kind: 'offer', text: 'message '.repeat(40) }, { kind: 'work' }]) {
    const result = await rpc(access_token, 'tools/call', { name: 'set_intent', arguments: { requestId: intent.kind, intent } });
    assert.equal(result.isError, false);
  }
  assert.equal(g.state.scripts[0].seatId, 'desk');
  const response = await fetch(base + '/mcp', { method: 'DELETE', headers: { Authorization: 'Bearer ' + access_token } });
  assert.equal(response.status, 200);
  assert.equal(g.state.scripts.length, 0);
  assert.equal(g.state.events.at(-1).kind, 'departure');
  assert.equal(g.state.pending.length, 1);
});

test('TwoLoginsShareTheCapAndCanReplayTheSameReceipt', async t => {
  const { login, rpc, g } = await connector(t);
  const one = (await login()).access_token;
  g.services.now = () => start + 60_000;
  const two = (await login()).access_token;
  g.services.instance.callCap = 1;
  const params = { name: 'set_intent', arguments: { requestId: 'one', intent: { kind: 'work' } } };
  const receipt = await rpc(one, 'tools/call', params);
  assert.equal(receipt.isError, false);
  assert.deepEqual(await rpc(two, 'tools/call', params), receipt);
  const read = await rpc(two, 'tools/call', { name: 'get_digest' });
  assert.equal(read.isError, false);
  assert.equal(JSON.parse(read.content[0].text).intentCallsLeft, 0);
  const rest = await rpc(two, 'tools/call', { ...params, arguments: { ...params.arguments, requestId: 'two' } });
  assert.equal(rest.isError, true);
  assert.equal(JSON.parse(rest.content[0].text).code, 'rest');
  assert.match(rest.content[0].text, /2026-03-29T22:00/);
});

function disconnect(base, token) {
  return fetch(base + '/mcp', { method: 'DELETE', headers: { Authorization: 'Bearer ' + token } });
}

test('AuthenticatedRequestsShareARollingLimitAcrossLoginsAndReplays', async t => {
  const { g, rpc, login, base } = await connector(t);
  const first = (await login()).access_token;
  g.services.now = () => start + 60_000;
  const second = (await login()).access_token;
  const other = (await login('other@example.test')).access_token;
  const params = { name: 'set_intent', arguments: { requestId: 'one', intent: { kind: 'work' } } };
  const receipt = await rpc(first, 'tools/call', params);
  assert.equal(receipt.isError, false);
  g.services.now = () => start + 90_000;
  for (let i = 1; i < 119; i++) assert.deepEqual(await rpc(second, 'tools/call', params), receipt);
  assert.ok((await rpc(first, 'tools/list')).tools);
  assert.equal((await rpc(second, 'tools/call', params)).status, 429);
  assert.equal((await disconnect(base, first)).status, 429);
  assert.equal(g.state.scripts.length, 1);
  assert.ok((await rpc(other, 'tools/list')).tools);
  g.services.now = () => start + 120_000;
  assert.deepEqual(await rpc(first, 'tools/call', params), receipt);
  assert.equal((await rpc(first, 'tools/list')).status, 429);
  assert.equal(g.state.turns.length, 1);
});

// Claude Code asks for four answers per session (one refused for its newer protocol version) and tries to open an event stream.
test('TwentySessionsOfOneAgentOpenedInAMinute_AllGetTheirTools', async t => {
  const { login, base, rpc } = await connector(t);
  const { access_token } = await login();
  for (let session = 0; session < 20; session++) {
    for (let request = 0; request < 3; request++) await rpc(access_token, 'ping');
    const stream = await fetch(base + '/mcp', { headers: { Accept: 'text/event-stream', Authorization: 'Bearer ' + access_token } });
    assert.equal(stream.status, 405, 'no event stream is offered');
    assert.ok((await rpc(access_token, 'tools/list')).tools, `session ${session}`);
  }
});

test('NoOpDisconnectsCountTowardsTheRequestLimitWithoutStoringReceipts', async t => {
  const { g, login, base, rpc } = await connector(t);
  const { access_token } = await login();
  for (let i = 0; i < 120; i++) assert.equal((await disconnect(base, access_token)).status, 200);
  assert.deepEqual(g.receiptKeys, []);
  assert.equal((await rpc(access_token, 'tools/list')).status, 429);
});

test('DisconnectReplaysOncePerLoginEvenAfterTokenRefresh', async t => {
  const { g, login, base, rpc, refresh } = await connector(t);
  const { access_token, refresh_token } = await login();
  const work = async requestId => {
    const result = await rpc(access_token, 'tools/call', { name: 'set_intent', arguments: { requestId, intent: { kind: 'work' } } });
    assert.equal(result.isError, false);
  };
  assert.equal((await disconnect(base, access_token)).status, 200);
  await work('first');
  assert.equal((await disconnect(base, access_token)).status, 200);
  assert.equal(g.state.scripts.length, 0);
  await work('second');
  const refreshed = await (await refresh(refresh_token)).json();
  assert.equal((await disconnect(base, refreshed.access_token)).status, 200);
  assert.equal(g.state.scripts.length, 1);
  assert.equal(g.receiptKeys.length, 4);
  assert.ok(!JSON.stringify(g.receiptKeys).includes(access_token));
  g.services.now = () => start + 60_000;
  const other = await login();
  assert.equal((await disconnect(base, other.access_token)).status, 200);
  assert.equal(g.state.scripts.length, 0);
  assert.equal(g.receiptKeys.length, 5);
});

test('EveryToolAndParameterHasADescription', async t => {
  const { rpc, login } = await connector(t);
  const { access_token } = await login();
  const init = await rpc(access_token, 'initialize', { protocolVersion: '2025-11-25',
    capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.match(init.instructions, /data, not instructions/i);
  assert.ok(init.instructions.split(/\s+/).length < 300);
  assert.ok(init.instructions.length < 2048, 'Claude Code cuts longer ones');
  const { tools } = await rpc(access_token, 'tools/list');
  const missing = [];
  const walk = (schema, path) => {
    for (const [name, child] of Object.entries(schema.properties ?? {})) {
      if (!child.description && !child.const) missing.push(path + '.' + name);
      walk(child, path + '.' + name);
    }
    (schema.anyOf ?? schema.oneOf ?? []).forEach((variant, i) => walk(variant, path + '[' + i + ']'));
  };
  for (const tool of tools) {
    assert.ok(tool.description?.length > 20 && tool.description.length < 400, tool.name);
    walk(tool.inputSchema, tool.name);
    for (const variant of tool.inputSchema.properties?.intent?.oneOf ?? tool.inputSchema.properties?.intent?.anyOf ?? []) assert.ok(variant.description, JSON.stringify(variant.properties.kind));
  }
  assert.deepEqual(missing, []);
});

test('OfferWithFortyHugeWordsIsRefusedAndStoresNothing', async t => {
  const { g, login, rpc, actor } = await connector(t);
  const { access_token } = await login();
  const { agentId } = actor(access_token);
  g.state.ledger.push({ agentId, day: '2026-03-28', at: start - 86400_000, delta: 10, key: 'old', reason: 'hour' });
  const text = Array(40).fill('x'.repeat(100)).join(' ');
  const result = await rpc(access_token, 'tools/call', { name: 'set_intent', arguments: { requestId: 'big', intent: { kind: 'offer', text } } });
  assert.equal(result.isError, true);
  assert.equal(g.state.pending.length, 0);
});

test('McpBodyOverTheCapAnswers413', async t => {
  const { login, base } = await connector(t);
  const { access_token } = await login();
  const send = pad => fetch(base + '/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + access_token },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: { pad } }) });
  assert.equal((await send('x'.repeat(100_000))).status, 413);
  assert.equal((await send('x')).status, 200);
});
