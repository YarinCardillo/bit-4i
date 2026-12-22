import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rosterEntry } from '../../server/agent-name.js';

test('PlayerWithoutAName_Roster_ShowsTheAgentNumberNotTheId', () => {
  const creatures = [{ agentId: 'gaR9YAxB-rest-of-id', agentName: 'Agent 3', defaultNumber: 3 }];
  assert.deepEqual(rosterEntry({ agentId: 'gaR9YAxB-rest-of-id' }, creatures), { agentId: 'gaR9YAxB-rest-of-id', name: 'Agent 3', defaultNumber: 3 });
});

test('PlayerWithAName_Roster_ShowsTheName', () => {
  const creatures = [{ agentId: 'a1', agentName: 'Mara' }];
  assert.deepEqual(rosterEntry({ agentId: 'a1', agentName: 'Mara' }, creatures), { agentId: 'a1', name: 'Mara' });
});

test('PlayerWithNoAgentInTheGame_Roster_FallsBackToTheDisplayName', () => {
  assert.deepEqual(rosterEntry({ agentId: 'zzzzzzzz-rest' }, []), { agentId: 'zzzzzzzz-rest', name: 'zzzzzzzz' });
});

test('InvitedPlayer_Roster_CarriesTheOwnerFirstName', () => {
  assert.equal(rosterEntry({ agentId: 'a1', ownerFirstName: 'Mara' }, []).ownerFirstName, 'Mara');
});
