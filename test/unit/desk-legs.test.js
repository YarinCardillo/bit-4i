import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { BUILDERS, paramsOf } = await import('../../src/scene/kind-builders.js');
const { MAT } = await import('../../src/scene/materials.js');

const W = 1.55, D = 0.78;
// Metal parts of a desk as [sizeX, sizeZ, x, z]; the crossbar and the panels are told apart by size.
function metalParts(entry) {
  const g = new THREE.Group();
  BUILDERS.desk(g, paramsOf({ kind: 'desk', w: W, d: D, ...entry }));
  return g.children.filter(m => m.material === MAT.greyMetal).map(m => {
    return { sx: m.scale.x, sz: m.scale.z, x: m.position.x, z: m.position.z };
  });
}
const panels = (parts) => parts.filter(p => p.sz > 0.1 && p.sx < 0.1);
const posts = (parts) => parts.filter(p => Math.abs(p.sz - 0.06) < 1e-6 && Math.abs(p.sx - 0.06) < 1e-6);

test('desk default draws two end panels and no posts', () => {
  const p = metalParts({});
  assert.equal(panels(p).length, 2);
  assert.equal(posts(p).length, 0);
});

test('desk openEnds -x replaces the -x panel with two corner posts', () => {
  const p = metalParts({ openEnds: '-x' });
  assert.deepEqual(panels(p).map(q => q.x), [W / 2 - 0.06]);
  assert.deepEqual(posts(p).map(q => [q.x, Math.abs(q.z)]).sort(), [[-(W / 2 - 0.06), D / 2 - 0.06], [-(W / 2 - 0.06), D / 2 - 0.06]]);
});

test('desk openEnds both draws four posts and no panel', () => {
  const p = metalParts({ openEnds: 'both' });
  assert.equal(panels(p).length, 0);
  assert.equal(posts(p).length, 4);
});
