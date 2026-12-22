// A map from before the `model` field gets it from the office folder's rules: in the operations of the script, and in the server's memory.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { modelOps, nameAdded, nameModels, namingOps, unknownBlocks } from '../../server/map-models.js';
import { applyOps, copyId } from '../../src/shared/map-ops.js';

const block = (id, kind = 'custom', fields = {}) => ({ id, kind, label: id, pos: [0, 0, 0], rot: 0, ...(kind === 'custom' && { parts: [{ mat: 'whiteFurn', size: [1, 1, 1], at: [0, 0.5, 0] }] }), ...fields });
const mapOf = (...blocks) => ({ zones: [{ name: 'Room', blocks }] });

function folder(t, rules) {
  const dir = mkdtempSync(join(tmpdir(), 'bit4i-models-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (rules) writeFileSync(join(dir, 'models.json'), JSON.stringify({ rules }));
  return dir;
}
const RULES = [{ kind: 'custom', id: '^couch-red', set: { model: 'sofa-burgundy' } }, { kind: 'custom', id: '^couch-', set: { model: 'sofa' } }, { kind: 'plant', id: '^oak-', set: { isTree: true } }];

test('ModelOps_FirstRuleOfTheKindWins_AndACopyIsWhatItsOriginalWas', t => {
  const dir = folder(t, RULES), map = mapOf(block('couch-red-1'), block('couch-2'), block('couch-3', 'chair'), block('oak-1', 'plant'), block('box'));
  map.zones[0].blocks.push(block(copyId(map, 'couch-2')));
  assert.deepEqual(modelOps(map, dir).map(({ set }) => set), [{ model: 'sofa-burgundy' }, { model: 'sofa' }, { isTree: true }, { model: 'sofa' }]);
});

test('ModelOps_AppliedOrAlreadyNamed_LeavesNothingToDo', t => {
  const dir = folder(t, RULES), map = mapOf(block('couch-1'), block('couch-2', 'custom', { model: 'fridge' }), block('oak-1', 'plant'));
  applyOps(map, modelOps(map, dir));
  assert.equal(map.zones[0].blocks[1].model, 'fridge');
  assert.deepEqual(modelOps(map, dir), []);
});

test('NameModels_FillsOnlyAMapThatNamesNone', t => {
  const dir = folder(t, RULES);
  assert.equal(nameModels(mapOf(block('couch-1')), dir).zones[0].blocks[0].model, 'sofa');
  const cleared = mapOf(block('couch-1'), block('couch-2', 'custom', { model: 'sofa' }));
  assert.deepEqual(nameModels(structuredClone(cleared), dir), cleared, 'a model somebody cleared does not come back');
  assert.deepEqual(nameModels(mapOf(block('couch-1')), folder(t)), mapOf(block('couch-1')), 'a folder without rules');
});

test('SetModels_AMapWithoutTheField_GetsItFromTheOfficesRules', t => {
  const dir = folder(t, RULES), file = join(dir, 'map.json'), map = mapOf(block('couch-red-1'), block('couch-2'), block('oak-1', 'plant'), block('box'));
  writeFileSync(file, JSON.stringify(map));
  const ops = JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../../scripts/set-models.mjs', import.meta.url)), file], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, BIT4I_OFFICE: dir } }));
  applyOps(map, ops);
  assert.deepEqual(map, mapOf(block('couch-red-1', 'custom', { model: 'sofa-burgundy' }), block('couch-2', 'custom', { model: 'sofa' }), block('oak-1', 'plant', { isTree: true }), block('box')), 'nothing else changes');
});

test('NameAdded_ABlockFromAnOlderEditorPage_GetsWhatItsIdMeans', t => {
  const dir = folder(t, RULES), add = entry => ({ op: 'add', zone: 'Room', entry }), update = { op: 'update', id: 'couch-1', set: { rot: 90 } };
  const ops = nameAdded([add(block('couch-1')), add(block('box')), add(block('couch-2', 'custom', { model: 'fridge' })), update], dir);
  assert.deepEqual(ops.map(({ entry }) => entry?.model), ['sofa', undefined, 'fridge', undefined]);
  assert.equal(ops[3], update);
  assert.equal(nameAdded(undefined, dir), undefined, 'what is no list is for applyOps to refuse');
});

test('NameModels_AKindTheEngineNoLongerHas_BecomesWhatTheFolderSays_EvenInAMapThatNamesModels', t => {
  const dir = folder(t, RULES), parts = block('x').parts, map = mapOf(block('a', 'custom', { model: 'fridge' }), block('statue-1', 'statue', { role: 'quiet' }), block('b', 'chair'));
  writeFileSync(join(dir, 'models.json'), JSON.stringify({ rules: RULES, kinds: { statue: { kind: 'custom', model: 'sofa', category: 'Oggetti', parts } } }));
  const { blocks } = nameModels(map, dir).zones[0];
  assert.deepEqual(blocks.map(({ id }) => id), ['a', 'statue-1', 'b']);
  assert.deepEqual(blocks[1], { ...block('statue-1', 'custom', { role: 'quiet' }), model: 'sofa', category: 'Oggetti' });
  assert.deepEqual(namingOps(map, dir), [], 'once is enough');
});

test('NameModels_AKindNeitherTheEngineNorTheFolderKnows_IsDropped', t => {
  const map = mapOf(block('a', 'chair'), block('statue-1', 'statue'), block('b', 'chair'));
  assert.deepEqual(unknownBlocks(map, folder(t)).map(({ id }) => id), ['statue-1']);
  assert.deepEqual(nameModels(map, folder(t)).zones[0].blocks.map(({ id }) => id), ['a', 'b']);
});

test('NameModels_AWallOfAMaterialNobodyKnows_IsABanner_AndAKnownOneIsLeftAlone', t => {
  const wall = (id, mat, fields) => block(id, 'wall', { mat, len: 3, thick: 0.18, ...fields });
  const map = mapOf(wall('a', 'oldBanner', { panel: 'logo' }), wall('b', 'oldBanner'), wall('c', 'navyWall'));
  assert.deepEqual(nameModels(map, folder(t)).zones[0].blocks.map(({ mat }) => mat), ['banner', 'banner', 'navyWall']);
  assert.deepEqual(namingOps(map, folder(t)), [], 'once is enough');
});

test('NameModels_AWallWithNoMaterial_StaysBeige', t => {
  const wall = block('w', 'wall', { len: 3, thick: 0.18 });
  assert.deepEqual(namingOps(mapOf(wall), folder(t)), []);
});

test('NameAdded_AnOlderPagesOperationWithAnUnknownWallMaterial_IsConverted_NotRefused', t => {
  const dir = folder(t), wall = { id: 'w', kind: 'wall', label: 'W', pos: [0, 0, 0], rot: 0, len: 3, thick: 0.18, mat: 'oldBanner' };
  const undo = { op: 'update', id: 'w', set: { mat: 'oldBanner', len: 4 } }, fine = { op: 'update', id: 'w', set: { mat: 'navyWall' } };
  const [add, update, same] = nameAdded([{ op: 'add', zone: 'Room', entry: wall }, undo, fine], dir);
  assert.equal(add.entry.mat, 'banner');
  assert.deepEqual(update.set, { mat: 'banner', len: 4 });
  assert.equal(same, fine);
  const map = mapOf({ ...wall, mat: 'navyWall' });
  applyOps(map, nameAdded([undo], dir));
  assert.equal(map.zones[0].blocks[0].mat, 'banner');
});
