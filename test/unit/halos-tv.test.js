import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

globalThis.document = { addEventListener() {}, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { createBlockRegistry } = await import('../../src/scene/blocks.js');
const { screenLightCentres } = await import('../../src/viewer/halos.js');

const entry = (id, mat, pos) => ({ id, kind: 'custom', pos, parts: [{ mat, size: [1.2, 0.7, 0.05], at: [0, 1.2, 0] }, { mat: 'darkMetal', size: [1.3, 0.8, 0.04], at: [0, 1.2, -0.05] }] });

test('LiveTvScreen_LightsItsSurroundings_AtTheScreenFace', () => {
  const registry = createBlockRegistry(new THREE.Group());
  registry.add(entry('tv-1', 'blueTv', [4, 0, 2]));
  registry.add(entry('shelf-1', 'darkMetal', [0, 0, 0]));
  const sources = screenLightCentres(registry.blocks);
  assert.equal(sources.length, 1);
  assert.ok(Math.abs(sources[0].x - 4) < 1e-6 && Math.abs(sources[0].y - 1.2) < 1e-6 && Math.abs(sources[0].z - 2) < 1e-6);
  assert.ok(sources[0].radius > 0);
});
