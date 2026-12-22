import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pickSubject, subjectOf } from '../../src/viewer/game-film.js';
import { text } from '../../src/ui/strings.js';

const NOW = 1_000_000;
const creature = (id, x, isWalking = false) => ({ id, name: id.toUpperCase(), x, z: 10, isWalking });
const line = (from, to, ago) => ({ kind: 'line', agents: [from, to], at: NOW - ago });
const pick = (creatures, events = [], lastId) => pickSubject({ creatures, events, now: NOW, lastId });

test('PickSubject_NobodyInView_IsNull', () => {
  assert.equal(pick([]), null);
});

test('PickSubject_OneCreature_IsThatCreatureByName', () => {
  assert.deepEqual(pick([creature('a', 4)]), { ids: ['a'], x: 4, z: 10, text: 'A', isMoving: false });
});

test('PickSubject_SomeoneWalks_IsPreferredToThoseAtTheirDesks', () => {
  assert.deepEqual(pick([creature('a', 0), creature('b', 5, true), creature('c', 9)]).ids, ['b']);
});

test('PickSubject_NobodyWalks_FilmsEverybodyByTurns', () => {
  const creatures = ['a', 'b', 'c'].map((id, i) => creature(id, i * 20));
  const seen = [];
  for (let i = 0; i < 4; i++) seen.push(pick(creatures, [], seen.at(-1)).ids[0]);
  assert.deepEqual(seen, ['a', 'b', 'c', 'a']);
  assert.deepEqual(pick(creatures, [], 'gone').ids, ['a']);
});

test('PickSubject_TwoWhoSpokeLately_AreFilmedFromBetweenThemWithBothNames', () => {
  const subject = pick([creature('a', 2), creature('b', 8, true), creature('c', 30)], [line('a', 'b', 20_000)]);
  assert.deepEqual(subject, { ids: ['a', 'b'], x: 5, z: 10, text: text('tv-pair').replace('{a}', 'A').replace('{b}', 'B'), isMoving: true });
  assert.match(subject.text, /^A\b.*\bB$/);
});

test('PickSubject_TwoWhoSpokeAcrossTheOffice_AreNotFilmedFromAnEmptyPlaceBetweenThem', () => {
  assert.deepEqual(pick([creature('a', 0), creature('b', 30)], [line('a', 'b', 1000)]).ids, ['a']);
});

test('PickSubject_ALineOlderThanNinetySeconds_IsNotWorthGoingTo', () => {
  assert.equal(pick([creature('a', 2), creature('b', 8)], [line('a', 'b', 91_000)]).text, 'A');
});

test('PickSubject_OneOfTheTwoOutOfView_FallsBackToOneCreature', () => {
  assert.equal(pick([creature('a', 2), creature('c', 8)], [line('a', 'b', 1000)]).text, 'A');
});

test('PickSubject_OtherEventsAndAnnouncements_AreNotConversations', () => {
  const events = [{ kind: 'announce', agents: ['a'], at: NOW - 1000 }, { kind: 'visit', agents: ['a', 'b'], at: NOW - 1000 }];
  assert.equal(pick([creature('a', 2), creature('b', 8)], events).text, 'A');
});

test('PickSubject_NamesThatLookLikeReplacementPatterns_AreShownAsTheyAre', () => {
  const subject = pick([{ ...creature('a', 2), name: '$&' }, { ...creature('b', 8), name: "$'" }], [line('a', 'b', 1000)]);
  assert.ok(subject.text.includes('$&') && subject.text.includes("$'"));
});

test('SubjectOf_SomeoneFilmedLeaves_IsNullAndNeverSomebodyElse', () => {
  const others = [creature('b', 8), creature('c', 9, true)];
  assert.equal(subjectOf(['a'], others), null);
  assert.equal(subjectOf(['a', 'b'], others), null);
  assert.equal(subjectOf(['b'], others).x, 8);
});
