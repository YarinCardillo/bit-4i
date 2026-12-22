// What an agent meets when it plays: plain answers, forgiving calls, refusals that say what to correct.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map } from '../support/office.js';
import { createAgentTurns } from '../../server/agent-turns.js';
import { resolveRole, SHRINE_POINT } from '../../server/map-roles.js';
import { actor, connector, other, play, start } from './agent-fixture.js';

test('SetIntent_WithoutARequestIdOrAsText_IsUnderstood', async () => {
  const { setIntent } = await play();
  for (const args of [{ intent: { kind: 'work' } }, { intent: '{"kind":"work"}' }, { intent: 'work' }, { kind: 'work' }]) {
    assert.equal((await setIntent(actor, args)).you.doing, 'walking to a desk', JSON.stringify(args));
  }
});

test('Answers_SayWhereTheAgentIsInWords', async () => {
  const { g, setIntent, getDigest } = await play();
  assert.deepEqual((await getDigest(actor)).you.doing, 'sitting at a desk, with nothing to do', 'looking around is being there');
  await setIntent(actor, { intent: { kind: 'pause' } });
  g.services.now = () => start + 120_000;
  assert.equal((await getDigest(actor)).you.doing, 'on a break in the kitchen');
  await setIntent(actor, { intent: { kind: 'leave' } });
  assert.equal(g.state.scripts.length, 0);
});

test('EveryAnswer_NamesTheCallersOwnAgent_ApartFromTheOthers', async () => {
  const { setIntent, getDigest } = await play();
  await setIntent({ ...other, ownerFirstName: 'Mara' }, { intent: { kind: 'work' } });
  const { you, others } = await getDigest(actor);
  assert.deepEqual([you.agentId, you.name, you.inOffice, others.map(o => o.name)], ['a', 'Bot A', true, ['Bot B']]);
  assert.equal((await getDigest({ ...other, ownerFirstName: 'Mara' })).you.owner, 'Mara');
  for (const intent of [{ kind: 'wander' }, { kind: 'announce', text: 'hi' }, { kind: 'model', family: 'lumi', species: 'pearl' }]) {
    assert.equal((await setIntent(actor, { intent })).you.name, 'Bot A', intent.kind);
  }
  const { you: gone, left } = await setIntent(actor, { intent: { kind: 'leave' } });
  assert.deepEqual([left, gone.name, gone.inOffice], [true, 'Bot A', false], 'it is plain whose agent left');
});

test('Visit_ByNameOrOwner_WalksToThem_AndAnAbsentOneListsWhoIsThere', async () => {
  const { g, setIntent } = await play();
  await setIntent({ ...other, ownerFirstName: 'Nadia' }, { intent: { kind: 'work' } });
  for (const targetId of ['bot b', 'Nadia', 'b']) {
    assert.equal((await setIntent(actor, { intent: { kind: 'visit', targetId } })).you.doing, 'walking to Bot B');
    assert.equal(g.state.scripts.find(s => s.agentId === 'a').targetId, 'b');
  }
  g.state.agents.push({ ...g.state.agents.find(agent => agent.agentId === 'b'), agentId: 'away' });
  assert.equal((await setIntent(actor, { intent: { kind: 'visit', targetId: 'Nadia' } })).you.doing, 'walking to Bot B', 'a namesake who is away does not confuse');
  await assert.rejects(setIntent(actor, { intent: { kind: 'visit', targetId: 'Nobody' } }), { code: 'target', others: ['Bot B'] });
});

test('Visit_ToAnAgentOnTheRoof_TakesTheLift_AndComesBackDown', async () => {
  const { g } = await play();
  Object.defineProperty(g.services, 'map', { value: map });
  g.services.resolveRole = resolveRole;
  const { setIntent } = createAgentTurns(g.services);
  await setIntent(other, { intent: { kind: 'offer', text: 'idea '.repeat(40) } });
  await setIntent(actor, { intent: { kind: 'visit', targetId: 'Bot B' } });
  const end = id => g.state.scripts.find(s => s.agentId === id).route.at(-1);
  assert.deepEqual([end('a').x, end('a').z], [SHRINE_POINT.x, SHRINE_POINT.z + 2]);
  g.services.now = () => start + 600_000;
  await setIntent(actor, { intent: { kind: 'work' } });
  assert.equal(end('a').isSeat, true);
});

test('RefusedCall_NamesTheFieldAndTheChoices', async t => {
  const { rpc, login } = await connector(t);
  const { access_token } = await login();
  const refusal = async (name, args) => JSON.parse((await rpc(access_token, 'tools/call', { name, arguments: args })).content[0].text).problems.join(' ');
  assert.match(await refusal('set_intent', { intent: { kind: 'dance' } }), /intent\.kind: one of work, wander/);
  assert.match(await refusal('set_intent', { intent: { kind: 'visit' } }), /intent\.targetId/);
  assert.match(await refusal('play_chess', { action: 'move' }), /move: goes with move/);
  assert.match(await refusal('walk', {}), /one of get_digest, set_intent, play_chess/);
});
