import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import * as THREE from 'three';
import { map } from '../support/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { buildingOutline, roofLayout, solidsOfBlocks } = await import('../../src/scene/roof-zones.js');
const { roofScenery } = await import('../../src/scene/roof-props.js');
const { SHRINE_MODELS, DAIS, shrineScenery, shrineStand } = await import('../../src/scene/roof-shrine.js');
const { FOUNTAIN_MODEL, FOUNTAIN_RADIUS, FOUNTAIN_CLEARANCE, RIM_RADIUS, INNER_STEP_RADIUS } = await import('../../src/scene/roof-fountain.js');

const layout = roofLayout(buildingOutline(solidsOfBlocks(buildMap(new THREE.Scene(), map).blocks)));
const scenery = roofScenery(layout);
const zone = layout.zones.shrine;
const within = ([x, , z], r = zone) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1;
const inShrine = scenery.placements.filter(p => within(p.at));
const of = model => inShrine.filter(p => p.model === model);
const { ring, monolith, circle, wicks } = scenery.sanctuary;

test('RoofShrine_Bundled_EveryShrineModelStandsInsideZone10', () => {
  const shrinePieces = scenery.placements.filter(p => SHRINE_MODELS.includes(p.model));
  assert.equal(shrinePieces.filter(p => p.model.startsWith('shrine_runes')).length, 0, 'the runes are drawn by the shrine light, on the monolith');
  assert.ok(shrinePieces.length >= 12);
  for (const piece of shrinePieces) assert.ok(within(piece.at), JSON.stringify(piece));
});

test('RoofShrine_Bundled_HoldsGateFloorMonolithOfferingsLanternsAndCandles', () => {
  for (const model of ['shrine_gate', 'shrine_dais', 'shrine_monolith', 'shrine_offerings']) assert.equal(of(model).length, 1, model);
  assert.ok(of('stone_lantern').length >= 2);
  assert.ok(of('shrine_rubble').length >= 1, 'fallen chunks on the grass');
  assert.ok(of('shrine_candles').length >= 3);
  assert.equal(wicks.length, of('shrine_candles').length * 4, 'a flame on every wick');
});

test('RoofShrine_Bundled_NoWaterInTheShrine', () => {
  assert.deepEqual(of(FOUNTAIN_MODEL), []);
  assert.ok(!within([scenery.basin.x, 0, scenery.basin.z]), 'the fountain stands elsewhere');
});

test('RoofShrine_Bundled_GateStandsOnTheEastLawnPathAtTheSouthEdge', () => {
  const [gate] = of('shrine_gate'), east = layout.zones.eastLawn;
  assert.ok(Math.abs(gate.at[0] - (east.x0 + east.x1) / 2) < 1e-9, 'on the path axis');
  assert.ok(zone.z1 - gate.at[2] < 1, 'at the south edge');
  assert.equal(gate.rotY, 0, 'facing south, toward the path');
});

test('RoofShrine_Bundled_MonolithStandsAloneAtTheCentreOfItsCircle', () => {
  assert.equal(monolith.x, ring.x);
  assert.equal(monolith.z, ring.z);
  assert.equal(circle.radius, DAIS.radius);
  assert.ok(ring.x - DAIS.radius > zone.x0 && ring.x + DAIS.radius < zone.x1 && ring.z - DAIS.radius > zone.z0 && ring.z + DAIS.radius < zone.z1);
  const onFloor = new Set(['shrine_dais', 'shrine_monolith', 'shrine_offerings', 'shrine_candles']);
  const intruders = inShrine.filter(p => !onFloor.has(p.model) && Math.hypot(p.at[0] - ring.x, p.at[2] - ring.z) < DAIS.radius + 0.3);
  assert.deepEqual(intruders, []);
  // The offerings lie at its foot on the camera's side (the camera looks from the south-west: -x, +z).
  const [offerings] = of('shrine_offerings');
  assert.ok((-(offerings.at[0] - ring.x) + (offerings.at[2] - ring.z)) / Math.SQRT2 > 0.5);
});

test('RoofShrine_Bundled_SixToEightPillarsRingTheFloorEvenly', () => {
  const pillars = [...of('shrine_pillar'), ...of('shrine_pillar_broken')];
  assert.ok(pillars.length >= 6 && pillars.length <= 8);
  assert.ok(of('shrine_pillar_broken').length >= 1, 'some broken');
  const distances = pillars.map(p => Math.hypot(p.at[0] - ring.x, p.at[2] - ring.z));
  assert.ok(Math.max(...distances) - Math.min(...distances) < 0.01, 'all on one ring');
  assert.ok(Math.min(...distances) > DAIS.radius + 0.6, 'outside the floor');
  for (const side of [-1, 1]) assert.ok(pillars.filter(p => Math.sign(p.at[0] - ring.x) === side).length >= 3, 'both sides');
});

test('RoofShrine_Bundled_WarmLightsCarryNoHaloSprite', () => {
  assert.deepEqual(scenery.lanterns.filter(l => within(l.at)), []);
  assert.equal(scenery.lanterns.filter(l => l.isFire).length, 1, 'still one brazier on the roof');
});

test('RoofFountain_Bundled_OneFountainStandsClearInTheCourtyard', () => {
  const { basin } = scenery, court = layout.zones.courtyard;
  const fountains = scenery.placements.filter(p => p.model === FOUNTAIN_MODEL);
  assert.equal(fountains.length, 1, 'one fountain on the roof');
  assert.ok(basin.x - FOUNTAIN_CLEARANCE >= court.x0 && basin.x + FOUNTAIN_CLEARANCE <= court.x1 && basin.z - FOUNTAIN_CLEARANCE >= court.z0 && basin.z + FOUNTAIN_CLEARANCE <= court.z1 + 1e-9,
    '1 m clear of the courtyard edges');
  const lawn = { x0: court.x0 + 1.6, z0: court.z0 + 1.6, x1: court.x1 - 1.6, z1: court.z1 - 1.6 }; // the courtyard's lawn (roof-props.js)
  assert.ok(basin.x - FOUNTAIN_RADIUS >= lawn.x0 && basin.x + FOUNTAIN_RADIUS <= lawn.x1 && basin.z - FOUNTAIN_RADIUS >= lawn.z0 && basin.z + FOUNTAIN_RADIUS <= lawn.z1,
    'all on the lawn, off the deck border');
  // Boxes by their footprint's nearest point, models by their origin.
  const gap = ({ at: [x, , z], size: [sx, , sz] = [0, 0, 0] }) => Math.hypot(Math.max(Math.abs(x - basin.x) - sx / 2, 0), Math.max(Math.abs(z - basin.z) - sz / 2, 0));
  const crowding = [...scenery.placements.filter(p => p !== fountains[0]), ...scenery.boxes].filter(p => gap(p) < FOUNTAIN_CLEARANCE);
  assert.deepEqual(crowding, []);
  // The water fills the inner step's opening exactly, so its edge is where the stone begins.
  assert.ok(Math.abs(basin.opening - INNER_STEP_RADIUS * Math.cos(Math.PI / 8)) < 1e-9);
  assert.ok(INNER_STEP_RADIUS < RIM_RADIUS);
});

test('RoofShrine_Models_EveryFileIsThere', () => {
  for (const model of [...SHRINE_MODELS, FOUNTAIN_MODEL]) assert.ok(existsSync(new URL(`../../public/models/organico/${model}.glb`, import.meta.url)), model);
});

test('ShrineStand_IsInFrontOfTheMonolithFaceOnTheDais', () => {
  const { ring } = shrineScenery({ x0: 20, z0: 10, x1: 32, z1: 20 }, 25.6, -0.08);
  const stand = shrineStand(ring);
  const forward = [Math.sin(-Math.PI / 4), Math.cos(-Math.PI / 4)];
  const along = (stand.x - ring.x) * forward[0] + (stand.z - ring.z) * forward[1];
  assert.ok(along > 0.85, 'past the offerings, on the side the face looks');
  assert.ok(Math.hypot(stand.x - ring.x, stand.z - ring.z) < DAIS.radius, 'on the ritual floor');
});
