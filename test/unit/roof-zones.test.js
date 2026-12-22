import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { map } from '../support/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { buildingOutline, roofLayout, solidsOfBlocks, ZONE_NAMES } = await import('../../src/scene/roof-zones.js');

const solidsOf = data => solidsOfBlocks(buildMap(new THREE.Scene(), data).blocks);
const outline = buildingOutline(solidsOf(map));
const layout = roofLayout(outline);
const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
const inside = (a, b) => a.x0 >= b.x0 && a.x1 <= b.x1 && a.z0 >= b.z0 && a.z1 <= b.z1;
const OPEN_TO_SKY = ['courtyard'];

test('RoofLayout_Bundled_HasEveryZoneOnce', () => {
  assert.equal(ZONE_NAMES.length, 12);
  assert.deepEqual(Object.keys(layout.zones).sort(), [...ZONE_NAMES].sort());
});

test('RoofLayout_Bundled_EveryZoneInsideRoof', () => {
  for (const [name, zone] of Object.entries(layout.zones)) assert.ok(inside(zone, layout.roof), name);
});

test('RoofLayout_Bundled_NoZoneOverlapsBuilding', () => {
  for (const [name, zone] of Object.entries(layout.zones)) {
    if (OPEN_TO_SKY.includes(name)) continue;
    for (const solid of outline.solids) assert.ok(!overlaps(zone, solid), `${name} overlaps the building`);
  }
});

test('RoofLayout_Bundled_ZonesDoNotOverlapEachOther', () => {
  const names = Object.keys(layout.zones);
  for (let i = 0; i < names.length; i++) {
    for (let j = i + 1; j < names.length; j++) assert.ok(!overlaps(layout.zones[names[i]], layout.zones[names[j]]), `${names[i]} / ${names[j]}`);
  }
});

test('RoofLayout_Bundled_LeavesSpaceForThePoolAlongTheSouthAndEastEdges', () => {
  const { pool } = layout.zones;
  assert.ok(pool.z0 >= outline.z1, 'south of the building');
  assert.ok(pool.z1 <= layout.roof.z1 && pool.x1 < layout.roof.x1);
  assert.ok(pool.x0 > (outline.x0 + outline.x1) / 2, 'east half');
  assert.ok(pool.x1 - pool.x0 > 20);
  assert.ok(pool.z1 - pool.z0 > 10);
});

test('RoofLayout_Bundled_AirConditioningNorthWest', () => {
  const { airConditioning: a } = layout.zones;
  assert.ok(a.x1 < outline.x0 && a.z1 < outline.z0);
});

test('RoofLayout_BuildingGrowsEast_EasternZonesFollow', () => {
  const grown = roofLayout({ ...outline, x1: outline.x1 + 3, solids: outline.solids });
  assert.equal(grown.zones.eastPiazza.x0, layout.zones.eastPiazza.x0 + 3);
  assert.equal(grown.zones.southGarden.x0, layout.zones.southGarden.x0);
});

test('BuildingOutline_NoBlocks_IsNullAndNoRoof', () => {
  assert.equal(buildingOutline(solidsOf({ ground: [], zones: [] })), null);
  assert.equal(roofLayout(null), null);
});

const wall = (id, pos, rot, extra = {}) => ({ id, kind: 'wall', pos, rot, ...extra });
const withBlocks = blocks => solidsOf({ ground: [], zones: [{ name: 'z', blocks }] });

test('SolidsOfBlocks_WallWithoutLenAndThick_UsesKindDefaults', () => {
  const [solid] = withBlocks([wall('w', [0, 0, 0], 0)]);
  assert.ok(Number.isFinite(solid.x0) && solid.x1 - solid.x0 > 1 && solid.z1 - solid.z0 > 0);
});

test('SolidsOfBlocks_RotatedAndHalfTurnWalls_AreRightWayRound', () => {
  const [plain] = withBlocks([wall('a', [0, 0, 0], 0, { len: 6, thick: 0.4 })]);
  const [quarter] = withBlocks([wall('b', [0, 0, 0], 90, { len: 6, thick: 0.4 })]);
  const [half] = withBlocks([wall('c', [0, 0, 0], 180, { len: 6, thick: 0.4 })]);
  assert.ok(plain.x1 - plain.x0 > plain.z1 - plain.z0);
  assert.ok(quarter.z1 - quarter.z0 > quarter.x1 - quarter.x0);
  assert.ok(Math.abs((half.x1 - half.x0) - (plain.x1 - plain.x0)) < 1e-6 && Math.abs((half.z1 - half.z0) - (plain.z1 - plain.z0)) < 1e-6);
});

test('SolidsOfBlocks_RotatedFloor_FollowsItsRotation', () => {
  const [floor] = withBlocks([{ id: 'f', kind: 'custom', pos: [0, 0, 0], rot: 90, isFloor: true, parts: [{ mat: 'oakFloor', size: [10, 0.16, 4], at: [0, -0.08, 0] }] }]);
  assert.ok(Math.abs(floor.x1 - floor.x0 - 4) < 1e-6 && Math.abs(floor.z1 - floor.z0 - 10) < 1e-6);
});

test('RoofLayout_CompactMapThatInvertsTheZones_IsNull', () => {
  const room = withBlocks([{ id: 'floor', kind: 'custom', pos: [5, 0, 2], isFloor: true, parts: [{ mat: 'oakFloor', size: [10, 0.16, 10], at: [0, -0.08, 0] }] }]);
  assert.equal(roofLayout(buildingOutline(room)), null);
});

const { roofScenery } = await import('../../src/scene/roof-props.js');
const scenery = roofScenery(layout);
const zoneAt = (x, z) => Object.entries(layout.zones).filter(([, r]) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1).map(([n]) => n);
const onRoof = ({ at: [x, , z] }) => x >= layout.roof.x0 && x <= layout.roof.x1 && z >= layout.roof.z0 && z <= layout.roof.z1;

test('RoofScenery_Bundled_EveryPieceOnTheRoofAndOutsideTheBuilding', () => {
  for (const piece of [...scenery.placements, ...scenery.boxes, ...scenery.lanterns]) {
    assert.ok(onRoof(piece), JSON.stringify(piece));
    if (zoneAt(piece.at[0], piece.at[2]).includes('courtyard')) continue;
    for (const s of outline.solids) assert.ok(!(piece.at[0] > s.x0 && piece.at[0] < s.x1 && piece.at[2] > s.z0 && piece.at[2] < s.z1), JSON.stringify(piece));
  }
});

test('RoofScenery_Bundled_OneBrazierInTheCourtyard', () => {
  const fires = scenery.lanterns.filter(l => l.isFire);
  assert.equal(fires.length, 1);
  assert.deepEqual(zoneAt(fires[0].at[0], fires[0].at[2]), ['courtyard']);
});

test('RoofScenery_Bundled_BrazierModelUnderTheFireInARingOfFourBenchesFacingIt', async () => {
  const { FIRE_RING } = await import('../../src/scene/roof-props.js');
  const fire = scenery.lanterns.find(l => l.isFire);
  const braziers = scenery.placements.filter(p => p.model === 'brazier');
  assert.equal(braziers.length, 1);
  assert.deepEqual([braziers[0].at[0], braziers[0].at[2]], [fire.at[0], fire.at[2]]);
  const benches = scenery.placements.filter(p => p.model === 'fire_bench');
  assert.equal(benches.length, 4);
  for (const { at: [x, , z], rotY } of benches) {
    const away = Math.hypot(fire.at[0] - x, fire.at[2] - z);
    assert.ok(Math.abs(away - FIRE_RING) < 1e-9, `bench ${away} m from the fire`);
    // A model's front is +Z: turned by rotY it points at (sin, cos), which must be the fire.
    assert.ok(Math.abs(Math.sin(rotY) - (fire.at[0] - x) / away) < 1e-9 && Math.abs(Math.cos(rotY) - (fire.at[2] - z) / away) < 1e-9);
    assert.deepEqual(zoneAt(x, z), ['courtyard']);
  }
  const near = scenery.boxes.filter(b => Math.hypot(b.at[0] - fire.at[0], b.at[2] - fire.at[2]) < 2.5);
  assert.deepEqual(near, [], 'no box stands in for the brazier or its seats');
});

test('RoofScenery_Bundled_PondInsideTheSouthGarden', () => {
  const { pond } = scenery, garden = layout.zones.southGarden;
  assert.ok(pond.x - pond.rx > garden.x0 && pond.x + pond.rx < garden.x1 && pond.z - pond.rz > garden.z0 && pond.z + pond.rz < garden.z1);
});

const { CITY_BY_DAY } = await import('../../src/viewer/roof-clouds.js');
const luma = hex => { const n = parseInt(hex.slice(1), 16); return (0.2126 * (n >> 16) + 0.7152 * ((n >> 8) & 255) + 0.0722 * (n & 255)) / 255; };

test('RoofSky_CityByDay_IsLightNotDarkSquares', () => {
  for (const hex of [...CITY_BY_DAY.roofs, CITY_BY_DAY.street, CITY_BY_DAY.haze]) assert.ok(luma(hex) > 0.6, hex);
});

const count = rect => [...scenery.placements.map(p => p.at), ...scenery.chess.map(p => p.at), ...scenery.boxes.map(b => b.at)].filter(([x, , z]) => x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1).length;

test('RoofScenery_Bundled_LawnsAreFurnished', () => {
  for (const name of ['westLawn', 'northLawn', 'eastLawn', 'southGarden', 'courtyard', 'eastPiazza']) assert.ok(count(layout.zones[name]) >= 15, name + ' ' + count(layout.zones[name]));
});

test('RoofScenery_Bundled_EveryBoxFootprintInsideTheParapet', () => {
  const { edge } = scenery;
  for (const { size: [sx, , sz], at: [x, , z], material } of scenery.boxes) {
    assert.ok(x - sx / 2 >= edge.x0 && x + sx / 2 <= edge.x1 && z - sz / 2 >= edge.z0 && z + sz / 2 <= edge.z1, JSON.stringify({ material, x, z, sx, sz }));
  }
});

test('RoofScenery_Bundled_ParapetSpansBothEdgesBeyondThePool', () => {
  const { edge, panes } = scenery;
  const south = panes.filter(pane => pane.z0 === edge.z1 && pane.z1 === edge.z1);
  const east = panes.filter(pane => pane.x0 === edge.x1 && pane.x1 === edge.x1);
  assert.deepEqual([south[0].x0, south.at(-1).x1], [edge.x0, edge.x1]);
  assert.deepEqual([east[0].z0, east.at(-1).z1], [edge.z0, edge.z1]);
  assert.ok(south.slice(1).every(({ x0 }, index) => x0 === south[index].x1));
  assert.ok(east.slice(1).every(({ z0 }, index) => z0 === east[index].z1));
});
