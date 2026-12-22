import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGameReads } from '../../server/game-reads.js';
import { play } from './agent-fixture.js';

const EMAIL_PARTS = /mario|rossi|example/i;
const owner = { agentId: 'opaque-hmac-id', agentName: '', domain: 'example.com' }; // owner: mario.rossi@example.com

test('AgentOfAnOwnerEmail_PublicAnswers_ShowNoPartOfTheEmail', async () => {
  const { g, act, getDigest } = await play();
  const other = { agentId: 'b', agentName: 'Bot B', domain: 'other.test' };
  await act('o1', { kind: 'work' }, owner);
  await act('b1', { kind: 'work' }, other);
  g.services.appendEvent(g.state, 0, ['opaque-hmac-id', 'b'], undefined, 'visit', { minutesTogether: 3 });
  const reads = createGameReads({ store: { snapshot: () => g.state }, instance: g.services.instance,
    progress: () => ({}), look: () => ({ titleKey: 'garage', equippedBySlot: {} }), odds: () => ({}), mapDate: () => ({ day: '2026-03-29', week: '2026-03-23' }) }, () => 0);
  const answers = { digest: await getDigest(other), game: reads.readGame(0, Date.now()), card: reads.readCard('opaque-hmac-id', Date.now()) };

  assert.deepEqual(answers.digest.others.map(p => p.name), ['Agent 1']);
  assert.equal(answers.card.agentName, 'Agent 1');
  assert.equal(answers.card.defaultNumber, 1, 'the viewer writes the default in the browser language');
  assert.doesNotMatch(JSON.stringify(answers), EMAIL_PARTS);
});
