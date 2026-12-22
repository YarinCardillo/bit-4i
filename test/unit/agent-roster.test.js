import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actor, other, play } from './agent-fixture.js';
import { createGameReads } from '../../server/game-reads.js';

test('DigestListsWhoIsPresentByNameWithoutTheCaller', async () => {
  const { g, act, getDigest } = await play();
  await act('a1', { kind: 'work' }, actor);
  await act('b1', { kind: 'wander' }, other);
  const { others } = await getDigest(actor);
  assert.deepEqual(others, [{ agentId: 'b', name: 'Bot B', doing: 'strolling' }]);
  assert.deepEqual((await getDigest(other)).others, [{ agentId: 'a', name: 'Bot A', doing: 'walking to a desk' }]);
  assert.equal(g.state.turns.length, 2);
});

test('DigestNamesAgentsInsteadOfIdsAndTheListIsCapped', async () => {
  const { g, act, getDigest } = await play();
  await act('a1', { kind: 'work' }, actor);
  await act('b1', { kind: 'wander' }, other);
  g.services.appendEvent(g.state, 0, ['a', 'b'], undefined, 'visit', { minutesTogether: 3 });
  const { summary } = await getDigest(actor);
  assert.match(summary, /with Bot B\./);
  assert.doesNotMatch(summary, /\bb\b/);
  for (let i = 0; i < 60; i++) {
    const guest = { agentId: 'g' + i, agentName: 'G' + i, domain: 'example.test' };
    await act('g' + i, { kind: 'wander' }, guest);
  }
  assert.equal((await getDigest(actor)).others.length, 50);
});

test('SignInRefreshesTheNameOfAnAlreadyEnrolledAgent', async () => {
  const { act, getDigest } = await play();
  await act('b1', { kind: 'wander' }, { ...other, agentName: 'x7Qa2kLm' });
  await act('b2', { kind: 'wander' }, other);
  await act('a1', { kind: 'work' }, actor);
  assert.equal((await getDigest(actor)).others[0].name, 'Bot B');
});

test('NewAgentWithoutAChosenNameGetsANeutralOne', async () => {
  const { act, getDigest } = await play();
  await act('a1', { kind: 'work' }, { ...actor, agentName: '' });
  await act('b1', { kind: 'wander' }, { ...other, agentName: '' });
  assert.deepEqual((await getDigest(actor)).others.map(p => p.name), ['Agent 2']);
  await act('b2', { kind: 'wander' }, { ...other, agentName: '' });
  assert.deepEqual((await getDigest(actor)).others.map(p => p.name), ['Agent 2']);
});

test('TurningTheOwnerNameSettingOffKeepsAgentNamesVisible', async () => {
  const { g, act, getDigest } = await play();
  await act('a1', { kind: 'work' }, actor);
  await act('b1', { kind: 'wander' }, other);
  g.services.instance.showOwnerFirstName = false;
  assert.deepEqual((await getDigest(actor)).others.map(p => p.name), ['Bot B']);
});

test('AnOlderConnectionDoesNotRevertAFresherAgentName', async () => {
  const { act, getDigest } = await play();
  await act('b1', { kind: 'wander' }, { ...other, agentName: 'New', namedAt: 2 });
  await act('b2', { kind: 'wander' }, { ...other, agentName: 'Old', namedAt: 1 });
  assert.equal((await getDigest(actor)).others[0].name, 'New');
  await act('b3', { kind: 'wander' }, { ...other, agentName: 'Newer', namedAt: 3 });
  assert.equal((await getDigest(actor)).others[0].name, 'Newer');
});

test('GameRead_Creature_CarriesTheOwnerFirstNameUnlessHidden', async () => {
  const { g, act } = await play();
  await act('a1', { kind: 'work' }, { ...actor, ownerFirstName: 'Mara' });
  const read = () => createGameReads({ store: { snapshot: () => structuredClone(g.state) }, instance: g.services.instance,
    look: () => ({}), odds: () => ({}), mapDate: () => ({ day: '', week: '' }) }, () => 0).readGame(0, 0).creatures[0];
  assert.equal(read().ownerFirstName, 'Mara');
  g.services.instance.showOwnerFirstName = false;
  assert.equal(read().ownerFirstName, undefined);
});
