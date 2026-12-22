// The furniture a block can name with `model`: the list, the field in map operations, a new block from a name alone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { COFFEE, FURNITURE, furnitureOf, KITCHEN, RECEPTION } from '../../src/shared/furniture.js';
import { applyOps, locate, MapOpError, validateEntry } from '../../src/shared/map-ops.js';
import { KINDS } from '../../src/shared/kinds-schema.js';

const mapOf = (...blocks) => ({ zones: [{ name: 'Room', blocks }] });
const block = (id, fields) => ({ id, kind: 'custom', label: id, pos: [0, 0, 0], rot: 0, ...fields });
const box = [{ mat: 'whiteFurn', size: [1, 1, 1], at: [0, 0.5, 0] }];

test('Furniture_EveryModel_HasAPictureOfItsOwnAUseAndABlockToStartFrom', () => {
  for (const [model, { name, use, kind, glb, starts }] of Object.entries(FURNITURE)) {
    assert.match(model, /^[a-z]+(-[a-z]+)*$/);
    assert.ok(name && use, model);
    if (glb) assert.ok(existsSync(new URL(`../../public/models/organico/${glb}.glb`, import.meta.url)), model);
    validateEntry({ id: 'x', label: 'x', pos: [0, 0, 0], rot: 0, kind, model, ...starts });
  }
});

test('Model_OfAnotherKindOrUnknown_IsRefused', () => {
  validateEntry(block('a', { model: 'sofa', parts: box }));
  validateEntry({ ...block('a'), kind: 'desk', model: 'meeting-table' });
  for (const entry of [block('a', { model: 'throne', parts: box }), block('a', { model: 'meeting-table', parts: box }), block('a', { model: ['sofa'], parts: box }),
    block('a', { model: null, parts: box }), { ...block('a'), kind: 'plant', model: 'sofa' }]) assert.throws(() => validateEntry(entry), MapOpError);
});

test('Model_ChangedAndCleared_IsUndoneExactly', () => {
  const map = mapOf(block('plain', { parts: box }), block('named', { parts: box, model: 'sofa' })), before = structuredClone(map);
  const inverse = applyOps(map, [{ op: 'update', id: 'plain', set: { model: 'fridge' } }, { op: 'update', id: 'named', set: { model: null } }]);
  assert.equal(locate(map, 'plain').entry.model, 'fridge');
  assert.ok(!('model' in locate(map, 'named').entry));
  applyOps(map, inverse);
  assert.deepEqual(map, before);
});

test('Add_AModelWithNoParts_StartsWithTheModelsOwn', () => {
  const map = mapOf();
  applyOps(map, [{ op: 'add', zone: 'Room', entry: block('waiting', { model: 'sofa' }) }]);
  const { entry } = locate(map, 'waiting');
  assert.deepEqual(entry.parts, FURNITURE.sofa.starts.parts);
  assert.equal(entry.category, 'Arredo');
  entry.parts[0].size[0] = 9;
  assert.notEqual(FURNITURE.sofa.starts.parts[0].size[0], 9, 'the list keeps its own');
  assert.throws(() => applyOps(map, [{ op: 'add', zone: 'Room', entry: block('nothing') }]), MapOpError);
});

test('Tree_IsAFieldOfThePlant', () => {
  assert.equal(KINDS.plant.fields.isTree.value, false);
  validateEntry({ ...block('a'), kind: 'plant', isTree: true });
});

test('FurnitureOf_AMapThatNamesIt_IgnoresTheWords', () => {
  const blocks = [block('coffee-corner-sign'), block('a1', { model: 'coffee-machine' }), block('a2', { model: 'sofa', label: 'Sofa by the reception desk' }), block('a3', { model: 'reception-desk' })];
  assert.deepEqual(furnitureOf(blocks, COFFEE).map(({ id }) => id), ['a1']);
  assert.deepEqual(furnitureOf(blocks, RECEPTION).map(({ id }) => id), ['a3']);
});

test('FurnitureOf_AMapThatNamesNone_GoesByTheWordsInEnglishAndItalian', () => {
  const blocks = [block('kitchen-counter'), block('b', { label: 'Mobile cucina' }), block('sofa')];
  assert.deepEqual(furnitureOf(blocks, KITCHEN).map(({ id }) => id), ['kitchen-counter', 'b']);
});
