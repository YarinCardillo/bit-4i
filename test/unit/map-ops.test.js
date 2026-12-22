// Map edits as operations: validation, application, inverse (undo), and the data file itself.
import { office } from '../support/office.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { OFFICE_DIR } from '../../server/office.js';
import { applyOps, validateEntry, locate, newId, copyId, originalId, MapOpError } from '../../src/shared/map-ops.js';
import { formatMap } from '../../src/shared/format-map.js';

const MAP_TEXT = readFileSync(join(OFFICE_DIR, 'map.json'), 'utf8');
const freshMap = () => JSON.parse(MAP_TEXT);
const plant = (id) => ({ id, kind: 'plant', label: 'Pianta di prova', pos: [1, 0, 2], rot: 0, isTall: false });

test('every block of the map data is valid and has a unique id', () => {
  const ids = new Set();
  for (const zone of freshMap().zones) {
    for (const entry of zone.blocks) {
      validateEntry(entry);
      assert.ok(!ids.has(entry.id), `duplicate id ${entry.id}`);
      ids.add(entry.id);
    }
  }
  assert.equal(ids.size, freshMap().zones.reduce((n, zone) => n + zone.blocks.length, 0));
});

test('map.json is written in its own format', () => {
  assert.equal(formatMap(freshMap()), MAP_TEXT);
});

test('add, update and remove change the map; their inverses restore it exactly', () => {
  const map = freshMap();
  const [first] = map.zones[1].blocks;
  const inverse = applyOps(map, [
    { op: 'add', zone: map.zones[0].name, entry: plant('pianta-prova') },
    { op: 'update', id: first.id, set: { pos: [9, 0, 9], rot: 45, label: 'Spostata' } },
    { op: 'remove', id: map.zones[2].blocks[3].id }
  ]);
  assert.equal(locate(map, 'pianta-prova').entry.isTall, false);
  assert.deepEqual(locate(map, first.id).entry.pos, [9, 0, 9]);
  applyOps(map, inverse);
  assert.equal(formatMap(map), MAP_TEXT);
});

test('a batch with one invalid operation changes nothing', () => {
  const map = freshMap();
  const id = map.zones[1].blocks[0].id;
  assert.throws(() => applyOps(map, [
    { op: 'update', id, set: { pos: [5, 0, 5] } },
    { op: 'remove', id: 'no-such-block' }
  ]), MapOpError);
  assert.equal(formatMap(map), MAP_TEXT);
});

test('invalid blocks and fields are refused with a reason', () => {
  const map = freshMap();
  const zone = map.zones[0].name;
  const deskId = map.zones.flatMap((z) => z.blocks).find((b) => b.kind === 'desk').id;
  const cases = [
    [{ op: 'add', zone, entry: { ...plant('x'), kind: 'sofa' } }, /unknown kind/],
    [{ op: 'add', zone, entry: { ...plant('Bad Id') } }, /id must be/],
    [{ op: 'add', zone, entry: { ...plant('x'), pos: [1, 2] } }, /pos must be/],
    [{ op: 'add', zone, entry: { ...plant(deskId) } }, /already exists/],
    [{ op: 'add', zone: 'Nowhere', entry: plant('x') }, /unknown zone/],
    [{ op: 'update', id: deskId, set: { w: 99 } }, /invalid value/],
    [{ op: 'update', id: deskId, set: { wings: 2 } }, /not a field of desk/],
    [{ op: 'update', id: deskId, set: { kind: 'chair' } }, /cannot change/],
    [{ op: 'update', id: deskId, set: { label: '' } }, /label must be/],
    [{ op: 'frobnicate' }, /op must be/]
  ];
  for (const [op, reason] of cases) assert.throws(() => applyOps(map, [op]), reason, JSON.stringify(op));
  assert.equal(formatMap(map), MAP_TEXT);
});

test('undoing an update of a field the block did not have restores the kind default', () => {
  const map = freshMap();
  const desk = map.zones.flatMap((z) => z.blocks).find((b) => b.kind === 'desk' && b.w === undefined);
  const inverse = applyOps(map, [{ op: 'update', id: desk.id, set: { w: 2 } }]);
  assert.deepEqual(inverse, [{ op: 'update', id: desk.id, set: { w: 1.55 } }]);
});

test('new ids are unique and follow the id format', () => {
  const map = freshMap();
  const id = newId(map, 'phoneBooth');
  assert.match(id, /^phone-booth-[a-z0-9]{5}$/);
  validateEntry({ ...plant(id) });
});

test('a copy keeps the id of its original under one suffix, even for a copy of a copy, and stays a valid id', () => {
  const map = freshMap();
  const longest = 'x'.repeat(52);
  const copy = copyId(map, longest);
  assert.match(copy, /^x{52}-copia-[a-z0-9]{5}$/);
  assert.equal(originalId(copy), longest);
  assert.equal(originalId(copyId(map, copy)), longest);
  validateEntry({ ...plant(copy) });
});

test('only custom blocks accept an optional boolean isPassable, including updates and undo', () => {
  const door = { id: 'door', kind: 'custom', label: 'Porta', pos: [0, 0, 0], rot: 0,
    parts: [{ mat: 'whiteWall', size: [1, 2, 0.1], at: [0, 1, 0] }] };
  const map = { zones: [{ name: 'Room', blocks: [door] }] };
  for (const isPassable of [true, false]) validateEntry({ ...door, isPassable });
  const update = (value) => applyOps(map, [{ op: 'update', id: door.id, set: { isPassable: value } }]);
  applyOps(map, update(true));
  assert.equal(locate(map, door.id).entry.isPassable, false);
  for (const value of ['true', 1, null]) assert.throws(() => update(value), MapOpError);
  assert.throws(() => validateEntry({ ...plant('plant'), isPassable: true }), MapOpError);
});

const { trail: TRAIL, stops: STOPS } = office.tour;

test('setTour sets trail and stops, and its inverse restores them, absent keys as absent', () => {
  const map = freshMap();
  // The seed carries its own tour; this test starts from a map without one.
  delete map.trail;
  delete map.stops;
  const untoured = formatMap(map);
  const inverse = applyOps(map, [{ op: 'setTour', trail: TRAIL, stops: STOPS }]);
  assert.deepEqual(map.trail, TRAIL);
  assert.deepEqual(map.stops, STOPS);
  assert.deepEqual(inverse, [{ op: 'setTour', trail: null, stops: null }]);
  const shorter = [TRAIL[0]];
  const inverse2 = applyOps(map, [{ op: 'setTour', trail: shorter }]);
  assert.deepEqual(map.trail, shorter);
  assert.deepEqual(map.stops, STOPS);
  assert.deepEqual(inverse2, [{ op: 'setTour', trail: TRAIL }]);
  assert.deepEqual(applyOps(map, [{ op: 'setTour', stops: null }]), [{ op: 'setTour', stops: STOPS }]);
  applyOps(map, [{ op: 'setTour', stops: STOPS }]);
  applyOps(map, inverse2);
  applyOps(map, inverse);
  assert.equal(formatMap(map), untoured);
  assert.ok(!('trail' in map) && !('stops' in map));
});

test('setTour rejects bad shapes and non-finite numbers, leaving the map unchanged', () => {
  const map = freshMap();
  const bad = [
    [{ op: 'setTour' }, /trail or stops/],
    [{ op: 'setTour', trail: 'x' }, /trail/],
    [{ op: 'setTour', trail: [{ t: '00:00', at: [0, 0], note: 'n' }] }, /at/],
    [{ op: 'setTour', trail: [{ t: '00:00', at: [0, 0, NaN], note: 'n' }] }, /at/],
    [{ op: 'setTour', trail: [{ t: '00:00', at: [0, 0, 0], note: 'n', extra: 1 }] }, /extra/],
    [{ op: 'setTour', trail: [{ t: '00:00', at: [0, 0, 0] }] }, /note/],
    [{ op: 'setTour', stops: [{ ...STOPS[0], target: [0, Infinity, 0] }] }, /target/],
    [{ op: 'setTour', stops: [{ ...STOPS[0], title: '' }] }, /title/],
    [{ op: 'setTour', stops: [{ ...STOPS[0], pinPos: undefined }] }, /pinPos/],
    [{ op: 'setTour', trail: TRAIL, zones: [] }, /zones/]
  ];
  for (const [op, reason] of bad) assert.throws(() => applyOps(map, [op]), (e) => e instanceof MapOpError && reason.test(e.message), JSON.stringify(op));
  assert.equal(formatMap(map), MAP_TEXT);
});

test('AddOp_AMisspelledModelWithoutParts_IsToldTheModelsNotToWriteParts', () => {
  const map = { zones: [{ name: 'Room', blocks: [] }] };
  assert.throws(() => applyOps(map, [{ op: 'add', zone: 'Room', entry: { id: 'a-couch', kind: 'custom', label: 'Couch', pos: [0, 0, 0], rot: 0, model: 'couch' } }]), /unknown model .*sofa/);
});
