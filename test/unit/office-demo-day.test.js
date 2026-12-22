// Two days in the invented office (offices/demo): everybody comes by the elevator, gets to their place and to their breaks and
// leaves again, and nobody is stuck, through a wall or without a way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import '../support/office.js';
import { gltfs } from './office-fixture.js';
import { watch } from './office-days.js';
import { loadOffice } from '../../server/office.js';
import { receptionistRoutes, colleagueRoutes } from '../../src/scene/receptionist-routes.js';
import { visitPlacesOf } from '../../src/scene/visit-places.js';
import { characterStates, droneGaps, resolveStop } from '../../src/shared/characters.js';
import { coffeeSpotsOf } from '../../src/shared/coffee-spots.js';
import { PAVILION } from '../../src/shared/elevator.js';
import { setOffice } from '../../src/shared/office.js';
import { isShownPerson } from '../../src/shared/office-people.js';
import { workersOf } from '../../src/shared/office-workers.js';
import { buildWalkGrid, findPath } from '../../src/shared/walk-grid.js';
import { CHESS_POINTS, SHRINE_POINT } from '../../server/map-roles.js';
import { buildMap } from '../../src/scene/map.js';
import { partsOf, setOrganicAssets } from '../../src/scene/organic.js';
import { roofScenery } from '../../src/scene/roof-props.js';
import { roofWalkGrid } from '../../src/scene/roof-walk-grid.js';
import { buildingOutline, roofLayout, solidsOfBlocks } from '../../src/scene/roof-zones.js';

const { office, map } = loadOffice(fileURLToPath(new URL('../../offices/demo', import.meta.url)));
const people = map.zones.flatMap(({ blocks }) => blocks).filter(({ kind }) => kind === 'person');
setOffice(office);

// The map as boxes, then the roof's own models: what stands on the lawns is in the way.
setOrganicAssets(null);
const { blocks } = buildMap(new THREE.Scene(), map);
const layout = roofLayout(buildingOutline(solidsOfBlocks(blocks))), scenery = roofScenery(layout), parts = {};
for (const model of new Set([...scenery.placements, ...scenery.chess].map((placement) => placement.model))) {
  const file = readFileSync(new URL(`../../public/models/organico/${model}.glb`, import.meta.url));
  parts[model] = partsOf((await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '')).scene);
}
setOrganicAssets({ parts, people: gltfs });

const isEverybody = () => true;
for (const from of ['09:30:00', '13:15:00', '18:30:00']) {
  test(`DemoOffice_TwoDaysFrom${from.slice(0, 5)}_NobodyJumpsPopsCrossesAWallOrLocksTheElevator`, () => watch(map, 2, 5, { from, isWalled: isEverybody }));
}

test('DemoOffice_ATvThatCutsItsView_NobodyJumpsPopsCrossesAWallOrLocksTheElevator', () => {
  const views = ['reception', 'openSpace', 'kitchen', 'reception', 'cedarRoom', 'lounge'].map(name => { const { x, z } = resolveStop(map, buildWalkGrid(map), office.people.stops[name]); return [x, z]; });
  watch(map, 2, 4, { isTv: true, views });
});

test('DemoOffice_Everybody_HasAWayToTheElevatorTheCoffeeAndTheRoof', () => {
  assert.ok(PAVILION);
  assert.ok(people.length >= 12, `${people.length} placed people`);
  assert.ok(coffeeSpotsOf(map).some(({ kind }) => kind === 'machine'));
  for (const { id, pos, rot = 0 } of [...workersOf(map), ...people.filter(isShownPerson)]) {
    const ways = colleagueRoutes(map, { x: pos[0], z: pos[2] }, rot * Math.PI / 180, blocks);
    assert.ok(ways.toLift, `${id} has no way to the elevator`);
    assert.ok(ways.toCoffee(), `${id} has no way to the coffee`);
    assert.ok(ways.toRoofStand(0), `${id} has no way to the roof`);
    for (const stop of office.people.colleagueStops) assert.ok(ways.toStop(stop), `${id} has no way to ${stop}`);
  }
  const { places } = visitPlacesOf(map, blocks);
  for (const [kind, list] of Object.entries(places)) assert.ok(list.length, `visitors have no ${kind}`);
});

test('DemoOffice_TheReceptionistTheCleanerAndTheDrone_HaveTheirWays', () => {
  const { pos, rot } = people.find(({ id }) => id === office.people.receptionist.block);
  const ways = receptionistRoutes(map, blocks, { x: pos[0], z: pos[2] }, rot * Math.PI / 180);
  assert.ok(ways.toLift && ways.toAshtray);
  const seen = new Set();
  for (let minute = 0; minute < 60; minute++) {
    const { cleaner, drone } = characterStates(map, new Date(Date.parse('2026-12-21T07:30:00Z') + minute * 60_000));
    assert.ok(cleaner && drone);
    seen.add(cleaner.activity).add(drone.activity);
  }
  assert.ok(seen.has('walking') && seen.has('paused') && seen.has('docked'), [...seen].join());
  for (const day of [21, 22, 23, 24, 25]) assert.equal(characterStates(map, new Date(`2026-12-${day}T08:30:05Z`)).drone.activity, 'flying', `${day} December`);
  assert.deepEqual(droneGaps(map), []);
});

test('DemoOffice_TheRoof_StandsOutsideTheBuildingAndEveryPartIsReachedOnFoot', () => {
  const building = buildingOutline(solidsOfBlocks(blocks)), grid = roofWalkGrid(map, layout, building, scenery);
  const [x, z] = office.roof.elevator.landing;
  const open = Object.entries(layout.zones).filter(([name]) => !['airConditioning', 'pool'].includes(name));
  for (const [name, zone] of open) {
    const goals = [0.2, 0.35, 0.5, 0.65, 0.8].flatMap((a) => [0.2, 0.5, 0.8].map((c) => ({ x: zone.x0 + (zone.x1 - zone.x0) * a, z: zone.z0 + (zone.z1 - zone.z0) * c })));
    assert.ok(goals.some((goal) => findPath(grid, { x, z }, goal)), name);
  }
  for (const guest of [SHRINE_POINT, ...Object.values(CHESS_POINTS)]) assert.ok(findPath(grid, { x, z }, guest), 'the shrine and the board');
  const { x0, x1, z0, z1 } = scenery.edge;
  for (const { at: [px, , pz] } of [...scenery.placements, ...scenery.boxes, ...scenery.lanterns]) {
    assert.ok(px >= x0 && px <= x1 && pz >= z0 && pz <= z1, `${px}, ${pz} is off the roof`);
    assert.ok(!building.solids.some((s) => px > s.x0 && px < s.x1 && pz > s.z0 && pz < s.z1), `${px}, ${pz} is inside the building`);
  }
});
