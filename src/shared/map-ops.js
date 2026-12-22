// Edits to the map document as operations, shared by the editor and the server:
// validation at the boundary, application, and the inverse of each operation (for undo).
import { FURNITURE } from './furniture.js';
import { KINDS } from './kinds-schema.js';
import { officeFurniture } from './office.js';

export class MapOpError extends Error {}

const POS_LIMIT = 200;
const LABEL_MAX = 160;
const PANEL_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const TEXT_MAX = 2000;
const TOUR_MAX = 200;
const isFiniteNumber = (v) => typeof v === 'number' && Number.isFinite(v);
const isVec3 = (v, limit = POS_LIMIT) => Array.isArray(v) && v.length === 3 && v.every((n) => isFiniteNumber(n) && Math.abs(n) <= limit);
const RESERVED = new Set(['id', 'kind']);
// Fields a block may lack: null in an update clears them.
const CLEARABLE = ['role', 'model'];

/** Validate the optional game tag on any block kind. */
export function validateRole(role) {
  if (!['entry', 'seat', 'gathering', 'board', 'shrine', 'quiet'].includes(role)) throw new MapOpError('unknown role');
}

function validateModel(kind, model, own) {
  const known = [...Object.keys(FURNITURE).filter(name => FURNITURE[name].kind === kind), ...(kind === 'custom' ? own : [])];
  if (known.includes(model)) return;
  throw new MapOpError(known.length ? `unknown model for ${kind}: one of ${known.join(', ')}` : `${kind} has no models`);
}

function checkField(kind, key, value, own = officeFurniture()) {
  if (key === 'role') return validateRole(value);
  if (key === 'model') return validateModel(kind, value, own);
  if (key === 'panel' && kind === 'wall') { if (typeof value !== 'string' || !PANEL_NAME.test(value)) throw new MapOpError('panel must be the name of a picture or words of the office (letters, digits, dashes)'); return; }
  if (key === 'label') {
    if (typeof value !== 'string' || !value.trim() || value.length > LABEL_MAX) throw new MapOpError(`label must be 1 to ${LABEL_MAX} characters`);
    return;
  }
  if (key === 'pos') { if (!isVec3(value)) throw new MapOpError('pos must be three numbers within the map'); return; }
  if (key === 'rot') { if (!isFiniteNumber(value)) throw new MapOpError('rot must be a number of degrees'); return; }
  if (kind === 'custom' && (key === 'parts' || key === 'category' || key === 'isFloor')) return checkCustom(key, value);
  const field = KINDS[kind].fields[key];
  if (!field) throw new MapOpError(`"${key}" is not a field of ${kind}`);
  const ok = {
    number: () => isFiniteNumber(value) && value >= field.min && value <= field.max,
    boolean: () => typeof value === 'boolean',
    color: () => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value),
    choice: () => Object.hasOwn(field.options, value)
  }[field.type]();
  if (!ok) throw new MapOpError(`${kind}.${key}: invalid value ${JSON.stringify(value)}`);
}

function checkCustom(key, value) {
  if (key === 'category') { if (typeof value !== 'string' || value.length > 40) throw new MapOpError('category must be a short string'); return; }
  if (key === 'isFloor') { if (typeof value !== 'boolean') throw new MapOpError('isFloor must be a boolean'); return; }
  const isPart = (p) => p && (typeof p.mat === 'string' || (Array.isArray(p.mat) && p.mat.every((m) => typeof m === 'string')))
    && isVec3(p.size, 100) && isVec3(p.at, 100) && (p.castShadow === undefined || typeof p.castShadow === 'boolean');
  if (!Array.isArray(value) || value.length === 0 || value.length > 500 || !value.every(isPart)) throw new MapOpError('parts must be a list of { mat, size, at }');
}

/**
 * Throws MapOpError unless entry is a complete, valid block.
 * @param {any} entry
 * @param {string[]} [own] the office's own models, besides the engine's
 */
export function validateEntry(entry, own) {
  if (!entry || typeof entry !== 'object') throw new MapOpError('entry must be an object');
  if (typeof entry.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(entry.id)) throw new MapOpError('id must be lowercase letters, digits and dashes');
  if (!Object.hasOwn(KINDS, entry.kind)) throw new MapOpError(`unknown kind "${entry.kind}"`);
  for (const key of ['label', 'pos', 'rot']) if (!(key in entry)) throw new MapOpError(`${key} is required`);
  if ('model' in entry) checkField(entry.kind, 'model', entry.model, own); // a misspelled one has no parts to start with: say so first
  if (entry.kind === 'custom' && !('parts' in entry)) throw new MapOpError('parts is required');
  for (const [key, value] of Object.entries(entry)) if (!RESERVED.has(key)) checkField(entry.kind, key, value, own);
}

const TOUR_SHAPES = {
  trail: { t: 'string', at: 'vec3', note: 'string' },
  stops: { ts: 'string', title: 'string', desc: 'string', target: 'vec3', camOffset: 'vec3', pinPos: 'vec3' }
};

function checkTour(key, list) {
  if (!Array.isArray(list) || list.length > TOUR_MAX) throw new MapOpError(`${key} must be a list of up to ${TOUR_MAX} items`);
  const shape = TOUR_SHAPES[key];
  list.forEach((item, i) => {
    const where = `${key}[${i}]`;
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new MapOpError(`${where} must be an object`);
    for (const extra of Object.keys(item)) if (!(extra in shape)) throw new MapOpError(`${where}.${extra} is not a field of ${key}`);
    for (const [field, type] of Object.entries(shape)) {
      const value = item[field];
      if (type === 'vec3' ? !isVec3(value) : typeof value !== 'string' || !value.trim() || value.length > TEXT_MAX) {
        throw new MapOpError(`${where}.${field} must be ${type === 'vec3' ? 'three finite numbers within the map' : `a text of 1 to ${TEXT_MAX} characters`}`);
      }
    }
  });
}

// A block that only names its model starts with the model's parts and category.
const withParts = entry => entry?.kind === 'custom' && entry.model && !('parts' in entry) ? { ...FURNITURE[entry.model]?.starts, ...entry } : entry;

/** Finds a block: { zone, index, entry } or null. */
export function locate(map, id) {
  for (const zone of map.zones) {
    const index = zone.blocks.findIndex((b) => b.id === id);
    if (index !== -1) return { zone, index, entry: zone.blocks[index] };
  }
  return null;
}

/**
 * Applies one operation to map (mutating it) and returns its inverse.
 *   { op: 'add', zone, index?, entry }      add a block to a zone (at the end by default); one with a model of the engine may leave out its parts
 *   { op: 'update', id, set: {k: v} }       change fields of a block (null clears role and model)
 *   { op: 'remove', id }                    remove a block
 *   { op: 'setTour', trail?, stops? }       replace the top-level tour lists (the keys present change, the others stay).
 *       trail: [{ t, at: [x,y,z], note }]; stops: [{ ts, title, desc, target, camOffset, pinPos }] (vectors of 3 numbers).
 *       null removes the key (the viewer then uses the office folder's); the inverse uses null for a key that was absent.
 */
export function applyOp(map, op) {
  if (op?.op === 'add') {
    const entry = withParts(op.entry);
    validateEntry(entry);
    if (locate(map, entry.id)) throw new MapOpError(`id "${entry.id}" already exists`);
    const zone = map.zones.find((z) => z.name === op.zone);
    if (!zone) throw new MapOpError(`unknown zone "${op.zone}"`);
    const index = Number.isInteger(op.index) ? Math.max(0, Math.min(op.index, zone.blocks.length)) : zone.blocks.length;
    zone.blocks.splice(index, 0, structuredClone(entry));
    return { op: 'remove', id: entry.id };
  }
  if (op?.op === 'update') {
    const found = locate(map, op.id);
    if (!found) throw new MapOpError(`no block "${op.id}"`);
    if (!op.set || typeof op.set !== 'object' || !Object.keys(op.set).length) throw new MapOpError('update needs set');
    const previous = {};
    for (const [key, value] of Object.entries(op.set)) {
      if (RESERVED.has(key)) throw new MapOpError(`${key} cannot change`);
      if (CLEARABLE.includes(key)) {
        if (value !== null) checkField(found.entry.kind, key, value);
        previous[key] = found.entry[key] ?? null;
        continue;
      }
      checkField(found.entry.kind, key, value);
      previous[key] = Object.hasOwn(found.entry, key) ? structuredClone(found.entry[key]) : KINDS[found.entry.kind].fields[key]?.value;
    }
    Object.assign(found.entry, structuredClone(op.set));
    for (const key of CLEARABLE) if (op.set[key] === null) delete found.entry[key];
    return { op: 'update', id: op.id, set: previous };
  }
  if (op?.op === 'remove') {
    const found = locate(map, op.id);
    if (!found) throw new MapOpError(`no block "${op.id}"`);
    found.zone.blocks.splice(found.index, 1);
    return { op: 'add', zone: found.zone.name, index: found.index, entry: found.entry };
  }
  if (op?.op === 'setTour') {
    const keys = Object.keys(op).filter((k) => k !== 'op');
    for (const key of keys) if (!Object.hasOwn(TOUR_SHAPES, key)) throw new MapOpError(`"${key}" is not part of the tour`);
    if (!keys.length) throw new MapOpError('setTour needs trail or stops');
    for (const key of keys) if (op[key] !== null) checkTour(key, op[key]);
    const previous = {};
    for (const key of keys) {
      previous[key] = Object.hasOwn(map, key) ? structuredClone(map[key]) : null;
      if (op[key] === null) delete map[key]; else map[key] = structuredClone(op[key]);
    }
    return { op: 'setTour', ...previous };
  }
  throw new MapOpError('op must be add, update, remove or setTour');
}

/** Applies a batch atomically: on any error map is left unchanged. Returns the inverse batch. */
export function applyOps(map, ops) {
  if (!Array.isArray(ops) || ops.length === 0 || ops.length > 1000) throw new MapOpError('ops must be a list of 1 to 1000 operations');
  const draft = structuredClone(map);
  const inverse = ops.map((op) => applyOp(draft, op)).reverse();
  for (const key of Object.keys(map)) if (!Object.hasOwn(draft, key)) delete map[key]; // setTour null removes keys
  Object.assign(map, draft);
  return inverse;
}

const ID_MAX = 64;
const COPY_MARK = '-copia-';
const COPY_TAIL = 5;
const COPY_SUFFIX = new RegExp(`(${COPY_MARK}[a-z0-9]{${COPY_TAIL}})+$`);

/** The id a block was copied from. */
export const originalId = (id) => id.replace(COPY_SUFFIX, '');

/** A new id for a copy of the block `id`, unique in map. */
export function copyId(map, id) {
  const base = originalId(id).slice(0, ID_MAX - COPY_MARK.length - COPY_TAIL);
  let copy;
  do copy = `${base}${COPY_MARK}${Math.random().toString(36).slice(2, 2 + COPY_TAIL)}`; while (locate(map, copy));
  return copy;
}

/** A new id for a block of kind, unique in map. */
export function newId(map, kind) {
  const base = kind.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
  let id;
  do id = `${base}-${Math.random().toString(36).slice(2, 7)}`; while (locate(map, id));
  return id;
}
