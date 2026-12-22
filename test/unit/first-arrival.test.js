import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isUnmetAgent, meetAgent, takeFirstArrival } from '../../src/viewer/first-arrival.js';

const memory = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
};

test('FirstArrival_OncePerSession', () => {
  const storage = memory();
  assert.equal(takeFirstArrival(storage), true);
  assert.equal(takeFirstArrival(storage), false);
});

test('FirstArrival_BlockedStorage_SkipsTheArrivalWithoutThrowing', () => {
  const blocked = { getItem() { throw new DOMException('denied', 'SecurityError'); }, setItem() { throw new DOMException('denied', 'SecurityError'); } };
  assert.equal(takeFirstArrival(blocked), false);
  assert.equal(takeFirstArrival(undefined), false);
});

test('an agent is unmet until this browser named it, each agent on its own', () => {
  const kept = new Map();
  const storage = { getItem: key => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  assert.equal(isUnmetAgent(storage, 'a'), true);
  meetAgent(storage, 'a');
  assert.equal(isUnmetAgent(storage, 'a'), false);
  assert.equal(isUnmetAgent(storage, 'b'), true);
});

test('blocked storage counts the agent as met', () => {
  const storage = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); } };
  assert.equal(isUnmetAgent(storage, 'a'), false);
  assert.doesNotThrow(() => meetAgent(storage, 'a'));
});

test('FirstArrival_AnotherKey_CountsOnItsOwn', () => {
  const storage = memory();
  takeFirstArrival(storage);
  assert.equal(takeFirstArrival(storage, 'other'), true);
  assert.equal(takeFirstArrival(storage, 'other'), false);
});
