import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import '../support/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { modelFor, partsOf, setOrganicAssets, modelParts } = await import('../../src/scene/organic.js');
const { createBlockRegistry } = await import('../../src/scene/blocks.js');
const { boxGeo } = await import('../../src/scene/materials.js');

// kind, the model the block names if any, the file it is drawn with
const examples = [
  ['phoneBooth', undefined, 'phone_booth'],
  ['bubbleDivider', undefined, 'bubble_divider'],
  ['custom', 'stool', 'stool'],
  ['custom', 'sofa', 'sofa'],
  ['custom', 'sofa-burgundy', 'sofa_burgundy'],
  ['custom', 'beanbag', 'beanbag'],
  ['custom', 'bleachers', 'bleachers'],
  ['custom', 'bleacher-cushion', 'bleacher_cushion'],
  ['custom', 'round-table', 'round_table'],
  ['custom', 'cafe-table', 'cafe_table'],
  ['custom', 'cafe-chair', 'cafe_chair'],
  ['desk', 'meeting-table', 'meeting_table']
];

test('seats and tables are drawn with the file of their kind or of the model they name; a desk with no name stays a desk', () => {
  for (const [kind, model, glb] of examples) assert.equal(modelFor({ kind, model }), glb);
  assert.equal(modelFor({ kind: 'desk' }), undefined);
});

test('each seating GLB replaces the boxes at their original bounds and fits the rendering budgets', async () => {
  const entries = examples.map(([kind, model, glb]) => ({
    kind, model, id: glb, pos: [1, 0.3, 2], rot: 90, w: 3, d: 0.9,
    parts: [{ mat: 'whiteFurn', size: [1.7, 0.75, 0.9], at: [0.2, 0.4, -0.1] }]
  }));
  const boxes = createBlockRegistry(new THREE.Group());
  for (const entry of entries) boxes.add(entry);

  const parts = {};
  for (const name of ['desk', ...examples.map(([,, glb]) => glb)]) {
    const buf = readFileSync(new URL(`../../public/models/organico/${name}.glb`, import.meta.url));
    const { scene } = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
    parts[name] = partsOf(scene);
    assert.ok(parts[name].length > 0 && parts[name].length <= 4, name);
    assert.ok(parts[name].reduce((sum, p) => sum + p.geometry.index.count / 3, 0) < 1500, name);
    assert.ok(Math.abs(new THREE.Box3().setFromObject(scene).min.y) < 1e-6, name);
  }
  setOrganicAssets({ parts });
  const models = createBlockRegistry(new THREE.Group());
  for (const entry of entries) {
    const block = models.add(entry);
    const original = boxes.byId.get(entry.id);
    for (const key of ['localSize', 'localCenter']) {
      assert.ok(block.userData[key].distanceTo(original.userData[key]) < 1e-6, entry.id);
    }
    const model = modelFor(entry);
    const drawn = modelParts(model);
    assert.equal(block.children.length, drawn.length);
    for (const [i, child] of block.children.entries()) {
      assert.equal(child.geometry, drawn[i].geometry);
      assert.ok(child.userData.isInstanced);
      // Booth glazing merges with box-built windows in the same render batch.
      if (child.material.transparent) assert.deepEqual(Object.keys(child.geometry.attributes).sort(), Object.keys(boxGeo.attributes).sort());
    }
  }
});

test('the meeting and whiteboard tables keep a grey base under the top, as the box desks do', () => {
  const buf = readFileSync(new URL('../../public/models/organico/meeting_table.glb', import.meta.url));
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString());
  assert.deepEqual(json.materials.map(m => m.name).sort(), ['desk_top', 'metal_grey']);
});

test('the bleachers use the shared bleacher wood, so the time-of-day palette tints them like the box steps', () => {
  const buf = readFileSync(new URL('../../public/models/organico/bleachers.glb', import.meta.url));
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString());
  assert.deepEqual(json.materials.map(m => m.name), ['trunk']);
});

test('the bubble divider pads use the four colours of the box pads, all from shared materials', () => {
  const buf = readFileSync(new URL('../../public/models/organico/bubble_divider.glb', import.meta.url));
  const json = JSON.parse(buf.subarray(20, 20 + buf.readUInt32LE(12)).toString());
  assert.deepEqual(json.materials.map(m => m.name).sort(), ['alu_frame', 'bubble_blue', 'bubble_teal', 'white_furn']);
});

test('the bubble divider draws its four pad colours on one opaque material, equal to the palette entries', async t => {
  t.after(() => setOrganicAssets(null));
  const { MAT } = await import('../../src/scene/materials.js');
  const buf = readFileSync(new URL('../../public/models/organico/bubble_divider.glb', import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  setOrganicAssets({ parts: { bubble_divider: partsOf(scene) } });
  const drawn = modelParts('bubble_divider');
  assert.equal(drawn.length, 1);
  assert.equal(drawn[0].material.name, 'organicSurface');
  const colours = drawn[0].geometry.attributes.color;
  const seen = new Set(Array.from({ length: colours.count }, (_, i) => new THREE.Color().fromBufferAttribute(colours, i).getHexString()));
  const expected = [MAT.whiteFurn, MAT.bubbleTeal, MAT.bubbleBlue, MAT.aluFrame].map(m => m.color.getHexString());
  assert.deepEqual([...seen].sort(), expected.sort());
});

test('a meeting table with an open end keeps its box version', () => {
  for (const openEnds of ['-x', '+x', 'both']) assert.equal(modelFor({ kind: 'desk', model: 'meeting-table', openEnds }), undefined, openEnds);
  assert.equal(modelFor({ kind: 'desk', model: 'meeting-table', openEnds: 'none' }), 'meeting_table');
});

test('the phone booth keeps its two frosted windows as separate parts', async () => {
  const buf = readFileSync(new URL('../../public/models/organico/phone_booth.glb', import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  assert.equal(partsOf(scene).filter(p => p.material.name === 'frosted').length, 2);
});

// The glass walls count the frost texture in tiles of 4 m (patterns.js): the booth glass must match, at the same size in metres.
test('the booth glass shows horizontal frost bands at the size the glass walls use', async () => {
  const { patternTexture } = await import('../../src/scene/patterns.js');
  const tileMetres = patternTexture('frost').userData.tileMetres;
  const buf = readFileSync(new URL('../../public/models/organico/phone_booth.glb', import.meta.url));
  const { scene } = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  const EDGE = 1e-6;
  let checked = 0;
  scene.traverse(mesh => {
    if (!mesh.isMesh || !['frosted', 'glass_ext'].includes(mesh.material.name)) return;
    const { position, uv, normal } = mesh.geometry.attributes;
    const index = mesh.geometry.index;
    for (let t = 0; t < index.count; t += 3) {
      const ids = [0, 1, 2].map(k => index.getX(t + k));
      if (!ids.every(i => Math.abs(normal.getY(i)) < 0.01 && (Math.abs(normal.getX(i)) > 0.99 || Math.abs(normal.getZ(i)) > 0.99))) continue;
      for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) {
        const [i, j] = [ids[a], ids[b]];
        const across = Math.hypot(position.getX(i) - position.getX(j), position.getZ(i) - position.getZ(j));
        const up = position.getY(i) - position.getY(j);
        const [du, dv] = [uv.getX(i) - uv.getX(j), uv.getY(i) - uv.getY(j)];
        if (Math.abs(up) > EDGE && across < EDGE) { assert.ok(Math.abs(du) < EDGE && Math.abs(Math.abs(dv) * tileMetres - Math.abs(up)) < 1e-4, mesh.material.name + ' vertical edge'); checked++; }
        if (Math.abs(up) < EDGE && across > EDGE) { assert.ok(Math.abs(dv) < EDGE && Math.abs(Math.abs(du) * tileMetres - across) < 1e-4, mesh.material.name + ' horizontal edge'); checked++; }
      }
    }
  });
  assert.ok(checked > 20);
});
