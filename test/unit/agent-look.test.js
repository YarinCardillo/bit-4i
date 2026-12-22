import test from 'node:test';
import assert from 'node:assert/strict';
import { COLOURS, DEFAULT_LOOK, JOBS, agentsOf, lookOf } from '../../src/shared/agent-look.js';

test('an unknown choice falls back without touching the valid ones', () => {
  assert.deepEqual(lookOf({ species: 'dragon', colour: COLOURS[2], accessory: 'cap' }),
    { species: DEFAULT_LOOK.species, colour: COLOURS[2], accessory: 'cap' });
  assert.deepEqual(lookOf(null), { ...DEFAULT_LOOK });
});

test('a list from outside keeps only whoever has an id of its own, with a name and a known job', () => {
  const good = { id: 'a', name: 'Ada', job: 'calls', walk: 'calm' };
  assert.deepEqual(agentsOf([null, 'x', {}, { id: 3 }, good, { ...good, name: 'Twin' }, { id: 'b', name: 7, job: 'sales' }]),
    [good, { id: 'b', name: '', job: JOBS[0] }]);
  for (const list of [null, undefined, {}, 'agents']) assert.deepEqual(agentsOf(list), []);
});
