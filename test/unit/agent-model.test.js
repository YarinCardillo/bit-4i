import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAMILIES, VARIANTS, defaultModel, isModel } from '../../src/shared/agent-look.js';
import { chooseModel, hasChosenModel, modelOf } from '../../server/agent-model.js';
import { createGameReads } from '../../server/game-reads.js';
import { actor, other, play } from './agent-fixture.js';

test('DefaultModel_SameId_SameValidModel', () => {
  assert.deepEqual(defaultModel('agent-1'), defaultModel('agent-1'));
  assert.ok(isModel(defaultModel('agent-1')));
});

test('DefaultModel_ManyIds_CoversEveryFamilyAndSpecies', () => {
  const seen = Array.from({ length: 600 }, (_, i) => defaultModel('id-' + i));
  for (const family of FAMILIES) assert.ok(seen.some(model => model.family === family), family);
  for (const family of FAMILIES) for (const species of VARIANTS[family]) assert.ok(seen.some(model => model.family === family && model.species === species), family + species);
});

test('IsModel_UnknownFamilyOrSpecies_IsRefused', () => {
  assert.equal(isModel({ family: 'cappelli', species: 'plum' }), true);
  assert.equal(isModel({ family: 'lumi', species: 'cat' }), false, 'a variant of another family');
  for (const bad of [null, {}, { family: 'lumi' }, { family: 'dragon', species: 'frog' }, { family: 'lumi', species: 'dragon' }, { family: '__proto__', species: 'x' }, { family: ['germoglio'], species: 'cat' }, 'rounded']) {
    assert.equal(isModel(bad), false, JSON.stringify(bad));
  }
});

test('ChooseModel_ValidChoice_IsKeptAndRead', () => {
  const draft = {};
  assert.equal(hasChosenModel(draft, 'a'), false);
  assert.deepEqual(modelOf(draft, 'a'), defaultModel('a'));
  chooseModel(draft, 'a', { family: 'macchinette', species: 'mint', extra: 1 });
  assert.equal(hasChosenModel(draft, 'a'), true);
  assert.deepEqual(modelOf(draft, 'a'), { family: 'macchinette', species: 'mint' });
  assert.deepEqual(modelOf(draft, 'b'), defaultModel('b'));
});

test('ChooseModel_InvalidChoice_ThrowsAndKeepsTheOldOne', () => {
  const draft = {};
  chooseModel(draft, 'a', { family: 'germoglio', species: 'cat' });
  assert.throws(() => chooseModel(draft, 'a', { family: 'germoglio', species: 'pearl' }), { code: 'invalid' });
  assert.deepEqual(modelOf(draft, 'a'), { family: 'germoglio', species: 'cat' });
});

test('SetIntent_ModelKind_StoresTheChoiceWithoutATurn', async () => {
  const { g, act } = await play();
  const receipt = await act('m1', { kind: 'model', family: 'cappelli', species: 'tide' });
  assert.deepEqual(receipt.model, { family: 'cappelli', species: 'tide' });
  assert.deepEqual(modelOf(g.state, actor.agentId), { family: 'cappelli', species: 'tide' });
  assert.equal(g.state.turns.length, 0);
  assert.equal(g.state.scripts[0].idle, true, 'it is in the office, and does nothing else');
});

test('SetIntent_ModelKindInvalid_IsRefusedAndNothingIsStored', async () => {
  const { g, act } = await play();
  await assert.rejects(act('m1', { kind: 'model', family: 'lumi', species: 'dragon' }));
  await assert.rejects(act('m2', { kind: 'model', family: 'lumi' }));
  assert.equal(hasChosenModel(g.state, actor.agentId), false);
});

test('GameRead_Creatures_CarryTheirModelAndYouSaysIfItWasChosen', async () => {
  const { g, act } = await play();
  await act('a1', { kind: 'work' }, actor);
  await act('b1', { kind: 'wander' }, other);
  await act('m1', { kind: 'model', family: 'lumi', species: 'leaf' }, other);
  const reads = createGameReads({ store: { snapshot: () => structuredClone(g.state) }, instance: g.services.instance,
    look: () => ({}), odds: () => ({}), mapDate: () => ({ day: '', week: '' }) }, () => 0);
  const read = reads.readGame(0, 0, undefined, actor.agentId);
  assert.deepEqual(read.creatures.find(c => c.agentId === actor.agentId).model, defaultModel(actor.agentId));
  assert.deepEqual(read.creatures.find(c => c.agentId === other.agentId).model, { family: 'lumi', species: 'leaf' });
  assert.equal(read.you.isModelChosen, false);
  assert.deepEqual(read.you.model, defaultModel(actor.agentId));
  assert.equal(reads.readGame(0, 0, undefined, other.agentId).you.isModelChosen, true);
});
