import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, suggestedName } from '../../server/agent-name.js';
import { rosterRows } from '../../src/viewer/roster.js';

test('ConsentPrefill_NamesTheClientAndItsOwnerInBothLanguages', () => {
  assert.deepEqual(suggestedName('Claude', 'Mara'), { it: 'Claude di Mara', en: "Mara's Claude" });
});

test('ConsentPrefill_TooLong_DropsWholeClientWords', () => {
  assert.deepEqual(suggestedName('Claude Desktop App', 'Massimiliano'), { it: 'Claude di Massimiliano', en: "Massimiliano's Claude" });
  assert.deepEqual(suggestedName('Claude', 'Maximilianalessandrissim'), { it: 'Claude', en: 'Claude' });
});

test('ConsentPrefill_RefusedCharacters_AreNeverProduced', () => {
  const names = suggestedName('Claude Code (plugin:bit-4i) <x> & 🤖', 'Ma<ra>');
  assert.deepEqual(names, { it: 'Claude Code x di Mara', en: "Mara's Claude Code x" });
  for (const name of Object.values(names)) assert.equal(cleanName(name), name);
});

test('ConsentPrefill_NothingToSay_IsNoPrefill', () => {
  for (const [client, owner] of [[undefined, 'Mara'], ['Claude', undefined], ['🤖', 'Mara'], ['x'.repeat(30), 'Mara']]) {
    assert.equal(suggestedName(client, owner), undefined);
  }
});

const pixel = { agentId: 'a', agentName: 'Pixel', ownerFirstName: 'Mara', isPresent: true };

test('Roster_OneAgentWithItsOwnerWatching_ShowsTheAgentOnceWithTheOwner', () => {
  assert.deepEqual(rosterRows([pixel], [{ agentId: 'a', name: 'Pixel', ownerFirstName: 'Mara' }], 'a'),
    { agents: [{ name: 'Pixel', owner: 'Mara', isOwn: true }], watching: [] });
});

test('Roster_WatcherWhoseAgentIsAway_IsListedByTheirOwnName', () => {
  const players = [{ agentId: 'b', name: 'Agent 4', ownerFirstName: 'Giulia' }, { agentId: 'c', name: 'Quill' }, { agentId: 'me', name: 'me000000' }];
  assert.deepEqual(rosterRows([{ ...pixel, isPresent: false }], players, 'me'), { agents: [], watching: [
    { name: 'Giulia', isOwn: false }, { name: 'Quill', isOwn: false }, { name: null, isOwn: true }] });
});
