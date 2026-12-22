// Outside, the characteristic pieces are unique: one of each on the roof, and no
// placeholder box left where its model stands. Only minor furnishings repeat.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { map } from '../support/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { buildingOutline, roofLayout, solidsOfBlocks } = await import('../../src/scene/roof-zones.js');
const { roofScenery } = await import('../../src/scene/roof-props.js');

const scenery = roofScenery(roofLayout(buildingOutline(solidsOfBlocks(buildMap(new THREE.Scene(), map).blocks))));

// Each unique element and the models that stand for it (two models of one element still make two of it).
const UNIQUE = {
  fountain: ['fountain', 'fountain_basin'], birdbath: ['birdbath'], brazier: ['brazier'], chess: ['chess_board'], monolith: ['shrine_monolith'],
  shrineGate: ['shrine_gate'], swing: ['swing'], pergola: ['pergola'], clock: ['garden_clock'], whiteboard: ['whiteboard_easel'],
  kiosk: ['kiosk'], pingpong: ['pingpong'], hammock: ['hammock'], grill: ['grill'], jetty: ['jetty'], vending: ['vending'],
  poolFloat: ['pool_float'], lifebuoy: ['lifebuoy_stand']
};
// A box this close to a unique piece's base (metres, on the ground plane) is a placeholder left beside its model.
const PLACEHOLDER_REACH = 1.5;

test('RoofScenery_UniquePieces_StandOnceEach', () => {
  for (const [element, models] of Object.entries(UNIQUE)) {
    const found = scenery.placements.filter(p => models.includes(p.model));
    assert.ok(found.length <= 1, `${element}: ${found.map(p => `${p.model} at ${p.at[0].toFixed(1)}, ${p.at[2].toFixed(1)}`).join('; ')}`);
  }
});

test('RoofScenery_UniquePieces_KeepNoPlaceholderBox', () => {
  const models = Object.values(UNIQUE).flat();
  for (const { model, at: [x, y, z] } of scenery.placements.filter(p => models.includes(p.model))) {
    const near = scenery.boxes.filter(({ at: [bx, by, bz], size: [sx, sy, sz] }) => {
      if (model === 'chess_board' && bx === x && bz === z && Math.abs(by + sy / 2 - y) < 1e-9) return false; // its plinth
      return Math.hypot(Math.max(Math.abs(bx - x) - sx / 2, 0), Math.max(Math.abs(bz - z) - sz / 2, 0)) < PLACEHOLDER_REACH;
    });
    assert.deepEqual(near.map(b => b.material), [], model);
  }
});
