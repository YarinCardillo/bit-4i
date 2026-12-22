import test from 'node:test';
import assert from 'node:assert/strict';
import { ACCESSORIES, COLOURS, DEFAULT_LOOK, JOBS, SPECIES, agentsOf, lookOf } from '../../src/shared/agent-look.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { createAgentFigure } = await import('../../src/scene/agent-figure.js');

test('an unknown choice falls back without touching the valid ones', () => {
  assert.deepEqual(lookOf({ species: 'dragon', colour: COLOURS[2], accessory: 'cap' }),
    { species: DEFAULT_LOOK.species, colour: COLOURS[2], accessory: 'cap' });
  assert.deepEqual(lookOf(null), { ...DEFAULT_LOOK });
});

test('every look builds a figure with two arms and two legs', () => {
  for (const species of SPECIES) for (const accessory of ACCESSORIES) {
    const figure = createAgentFigure({ species, accessory });
    assert.equal(figure.arms.length, 2);
    assert.equal(figure.legs.length, 2);
    figure.dispose();
  }
});

test('a list from outside keeps only whoever has an id of its own, with a name and a known job', () => {
  const good = { id: 'a', name: 'Ada', job: 'calls', walk: 'calm' };
  assert.deepEqual(agentsOf([null, 'x', {}, { id: 3 }, good, { ...good, name: 'Twin' }, { id: 'b', name: 7, job: 'sales' }]),
    [good, { id: 'b', name: '', job: JOBS[0] }]);
  for (const list of [null, undefined, {}, 'agents']) assert.deepEqual(agentsOf(list), []);
});
