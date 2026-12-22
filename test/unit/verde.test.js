import { test } from 'node:test';
import assert from 'node:assert/strict';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { placeVerde } = await import('../../src/scene/verde.js');

const lawn = { color: '#243b2f', at: [0, 0, 0], size: [40, 1, 40] };
// A path lying on top of the lawn, and a desk-sized footprint.
const path = { color: '#334155', at: [0, 0.1, 6], size: [40, 1, 4] };
const desk = { minX: -3, maxX: -1, minZ: -3, maxZ: -1 };
const tree = { x: 8, z: -8 };
const world = { lawns: [lawn], paths: [path], clear: [desk], trees: [tree], reach: { minX: -20, maxX: 20, minZ: -20, maxZ: 20 } };

const inside = (p, r) => Math.abs(p.x - r.at[0]) < r.size[0] / 2 && Math.abs(p.z - r.at[2]) < r.size[2] / 2;

test('placeVerde is deterministic', () => {
  assert.deepEqual(placeVerde(world), placeVerde(world));
});

test('placeVerde puts nothing on a path or under a footprint', () => {
  const { tufts, bushes } = placeVerde(world);
  assert.ok(tufts.length > 500 && bushes.length > 5, `${tufts.length} tufts, ${bushes.length} bushes`);
  for (const p of [...tufts, ...bushes]) {
    assert.ok(!inside(p, path), `on the path at ${p.x}, ${p.z}`);
    assert.ok(!(p.x > desk.minX && p.x < desk.maxX && p.z > desk.minZ && p.z < desk.maxZ), `under the desk at ${p.x}, ${p.z}`);
  }
});

test('placeVerde is thicker at the edge of a path and round a tree than on open lawn', () => {
  const { tufts } = placeVerde(world);
  const perSquareMetre = (inArea, area) => tufts.filter(inArea).length / area;
  const nearPath = perSquareMetre((p) => p.z > 3.5 && p.z < 4.5, 40);
  const nearTree = perSquareMetre((p) => Math.hypot(p.x - tree.x, p.z - tree.z) < 1.5, Math.PI * 1.5 * 1.5);
  const open = perSquareMetre((p) => p.x < -8 && p.z < -8 && p.z > -18 && p.x > -18, 100);
  assert.ok(nearPath > 2 * open, `path edge ${nearPath}, open ${open}`);
  assert.ok(nearTree > 2 * open, `tree ${nearTree}, open ${open}`);
});

test('placeVerde stays inside the reach rectangle', () => {
  const { tufts } = placeVerde({ ...world, reach: { minX: -5, maxX: 5, minZ: -5, maxZ: 5 } });
  assert.ok(tufts.length > 0 && tufts.every((p) => Math.abs(p.x) <= 5 && Math.abs(p.z) <= 5));
});

test('a second planting with one more footprint tests only the spots near it and plants as a fresh one would', () => {
  const memo = {};
  placeVerde(world, memo);
  const crate = { minX: 10, maxX: 12, minZ: 10, maxZ: 12 };
  const next = { ...world, clear: [desk, crate] };
  const edited = placeVerde(next, memo);
  assert.ok(memo.retested > 0 && memo.retested < 40, `retested ${memo.retested} spots`);
  assert.deepEqual(edited, placeVerde(next));
  placeVerde({ ...world, clear: [desk] }, memo);
  assert.ok(memo.retested < 40, `removing it retested ${memo.retested} spots`);
});

test('a second planting with the same footprints tests no spot again', () => {
  const memo = {};
  placeVerde(world, memo);
  placeVerde(world, memo);
  assert.equal(memo.retested, 0);
});
