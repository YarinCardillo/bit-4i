// A map from before blocks had a `model` field said what its furniture is with its ids. The office folder that has such a map
// keeps the meaning of those ids in models.json ({ rules: [{ kind, id: a regular expression, set }] }, the first match wins).
// The same file says what the blocks of a kind the engine no longer has become ({ kinds: { <kind>: the new fields } }).
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { KINDS, WALL_MATERIALS } from '../src/shared/kinds-schema.js';
import { applyOp, originalId } from '../src/shared/map-ops.js';
import { OFFICE_DIR } from './office.js';

const blocksOf = map => map.zones.flatMap(({ blocks }) => blocks);

function readModels(directory) {
  const file = join(directory, 'models.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
}
const rulesOf = directory => (readModels(directory).rules ?? []).map(rule => ({ ...rule, id: new RegExp(rule.id) }));
const kindsOf = directory => readModels(directory).kinds ?? {};
const ofNewKind = (kinds, entry) => Object.hasOwn(kinds, entry.kind) ? { ...entry, ...kinds[entry.kind] } : entry;

/** One update for each block whose id says more than its fields; a block that names a model already is left alone. */
export function modelOps(map, directory = OFFICE_DIR) {
  const rules = rulesOf(directory);
  return blocksOf(map).flatMap(block => {
    const set = !block.model && rules.find(({ kind, id }) => kind === block.kind && id.test(originalId(block.id)))?.set;
    return set && Object.entries(set).some(([key, value]) => block[key] !== value) ? [{ op: 'update', id: block.id, set }] : [];
  });
}

/** The operations of an editor page from before the field: what it adds or puts back gets the model its id means. */
export function nameAdded(ops, directory = OFFICE_DIR) {
  if (!Array.isArray(ops)) return ops;
  const kinds = kindsOf(directory);
  return ops.map(op => {
    // The same page may also undo a change to a wall of the old banner material: the name goes the way it does on load.
    if (op?.op === 'update' && isUnknownMaterial(op.set?.mat)) return { ...op, set: { ...op.set, mat: 'banner' } };
    if (op?.op !== 'add' || typeof op.entry?.id !== 'string') return op;
    const entry = op.entry.kind === 'wall' && isUnknownMaterial(op.entry.mat) ? { ...op.entry, mat: 'banner' } : op.entry;
    if ('model' in entry) return entry === op.entry ? op : { ...op, entry };
    if (Object.hasOwn(kinds, entry.kind)) return { ...op, entry: ofNewKind(kinds, entry) };
    const [named] = modelOps({ zones: [{ blocks: [entry] }] }, directory);
    return named ? { ...op, entry: { ...entry, ...named.set } } : entry === op.entry ? op : { ...op, entry };
  });
}

/** The blocks nobody can draw: of a kind neither the engine nor the office folder knows. */
export function unknownBlocks(map, directory = OFFICE_DIR) {
  const kinds = kindsOf(directory);
  return blocksOf(map).filter(({ kind }) => !Object.hasOwn(KINDS, kind) && !Object.hasOwn(kinds, kind));
}

/** A wall of a material nobody knows (a name an older map used) is a banner: the engine keeps no list of such names. */
const isUnknownMaterial = mat => mat !== undefined && !Object.hasOwn(WALL_MATERIALS, mat); // no material at all is the beige wall
const unknownWallMaterials = map => blocksOf(map).filter(({ kind, mat }) => kind === 'wall' && isUnknownMaterial(mat));

/** What a map needs before the engine reads it: its blocks of an old kind, each in its place, the models when no block names one, and none of an unknown kind. */
export function namingOps(map, directory = OFFICE_DIR) {
  const kinds = kindsOf(directory);
  const replaced = map.zones.flatMap(({ name, blocks }) => blocks.flatMap((entry, index) => Object.hasOwn(kinds, entry.kind)
    ? [{ op: 'remove', id: entry.id }, { op: 'add', zone: name, index, entry: ofNewKind(kinds, entry) }] : []));
  return [...replaced, ...(blocksOf(map).some(({ model }) => model) ? [] : modelOps(map, directory)),
    ...unknownWallMaterials(map).map(({ id }) => ({ op: 'update', id, set: { mat: 'banner' } })),
    ...unknownBlocks(map, directory).map(({ id }) => ({ op: 'remove', id }))];
}

/** Applies them, in place. */
export function nameModels(map, directory = OFFICE_DIR) {
  for (const op of namingOps(map, directory)) applyOp(map, op);
  return map;
}
