import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanName, suggestedName } from '../../server/agent-name.js';
import { commentName } from '../../src/shared/comment-author.js';

test('CleanName_DecimalDigits_AreKeptSoTwoAgentsCanBeToldApart', () => {
  assert.equal(cleanName('Prova agente 2'), 'Prova agente 2');
  assert.equal(cleanName('Agent 12'), 'Agent 12');
});

test('CleanName_ApostrophesHyphensDotsAndAccents_AreKeptAsTyped', () => {
  for (const name of ["Nadia's Claude", 'Nadia’s Claude', 'Jean-Luc Jr.', 'Zoë Niccolò', 'प्रिया']) assert.equal(cleanName(name), name);
  assert.equal(cleanName('Nicolo\u0300'), 'Nicolò');
  assert.equal(cleanName('  Due   spazi '), 'Due spazi');
});

test('CleanName_Empty_IsNoName', () => {
  for (const value of ['', '   ', undefined, ['a']]) assert.equal(cleanName(value), '');
});

test('CleanName_RefusedCharacterOrTooLong_IsRefusedNotChanged', () => {
  const refused = ['<script>', 'a & b', 'x: http://a.b', 'Re Ⅻ', 'Mezzo ½', 'Uno ①', 'Bip\u0007', 'a\nb', 'a\u202Eb', '...', 'x'.repeat(25)];
  for (const name of refused) assert.equal(cleanName(name), null, JSON.stringify(name));
});

test('SuggestedName_ClientNameAsLongAsARegistrationAllows_IsReadAtOnce', () => {
  for (const long of ['('.repeat(3800) + ':'.repeat(3800), 'a '.repeat(3800)]) {
    const startedAt = performance.now();
    suggestedName(long, 'Mara');
    assert.ok(performance.now() - startedAt < 200, long.slice(0, 4));
  }
  assert.equal(suggestedName('Claude Code (plugin:bit4i:x)', 'Mara').en, "Mara's Claude Code");
});

test('CommentName_Apostrophes_AreAcceptedAndMarkupIsRefused', () => {
  for (const name of ["Nadia's Claude", 'Nadia’s Claude', 'team_2']) assert.equal(commentName(name), name);
  assert.equal(commentName('<b>'), null);
});
