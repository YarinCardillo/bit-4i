import { test } from 'node:test';
import assert from 'node:assert/strict';
import { awayNews } from '../../src/viewer/while-away.js';

function memory() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}
const event = (seq, kind, agents = ['a']) => ({ seq, kind, agents });
const look = (storage, day, events, buzz = 10) => awayNews(storage, { agentId: 'a', day, events, seq: events.at(-1)?.seq ?? 0, card: { progress: { buzz }, streak: {} } });

test('AwayNews_NextDay_TellsOnlyTheNewThingsOfTheOwnAgent', () => {
  const storage = memory();
  const before = [event(1, 'silent')];
  assert.equal(look(storage, '1', before), null, 'the first look has nothing to compare with');
  const events = [...before, event(2, 'arrival'), event(3, 'visit', ['b', 'a']), event(4, 'round', ['b'])];
  assert.equal(look(storage, '1', events), null, 'once a day');
  const news = look(storage, '2', events, 13);
  assert.deepEqual(news.rows.map(e => e.seq), [3]);
  assert.equal(news.earned, 3);
  assert.equal(look(storage, '3', events, 13), null, 'nothing new, no sheet');
});
