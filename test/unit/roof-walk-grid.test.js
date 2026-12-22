// The walk grid over the office and the roof, on the bundled map and the roof's real props.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelFile, map, office } from '../support/office.js';
import { ROOF_GUESTS } from '../../server/agent-presence.js';
import { cellOf, findPath } from '../../src/shared/walk-grid.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { buildingOutline, roofLayout, solidsOfBlocks } = await import('../../src/scene/roof-zones.js');
const { roofScenery } = await import('../../src/scene/roof-props.js');
const { standingFootprints } = await import('../../src/scene/roof-footprints.js');
const { partsOf, setOrganicAssets } = await import('../../src/scene/organic.js');
const { roofWalkGrid } = await import('../../src/scene/roof-walk-grid.js');

const { blocks } = buildMap(new THREE.Scene(), map);
const building = buildingOutline(solidsOfBlocks(blocks));
const layout = roofLayout(building);
const scenery = roofScenery(layout);
const parts = {};
for (const name of new Set([...scenery.placements, ...scenery.chess].map(placement => placement.model))) {
  const file = readFileSync(modelFile(name));
  parts[name] = partsOf((await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '')).scene);
}
setOrganicAssets({ parts });
const grid = roofWalkGrid(map, layout, building, scenery);

const [x, , z] = map.zones.flatMap(({ blocks }) => blocks).find(({ id }) => id === office.people.stops.mainCorridor.block).pos, OFFICE = { x, z };
const isOpen = ({ x, z }) => grid.cells[cellOf(grid, x, z)] === 1;
const centreOf = ({ x0, x1, z0, z1 }) => ({ x: (x0 + x1) / 2, z: (z0 + z1) / 2 });
const SNAP = 1;
const near = (a, b) => Math.hypot(a.x - b.x, a.z - b.z) <= SNAP + 1e-9;

function assertRouteTo(goal) {
  const path = findPath(grid, OFFICE, goal);
  assert.ok(path, 'a route exists');
  assert.ok(near(path.at(-1), goal), 'it ends within a metre of the goal');
  for (let i = 1; i < path.length; i++) {
    const length = Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z), steps = Math.ceil(length / (grid.cell / 2));
    for (let k = 0; k <= steps; k++) {
      const t = k / steps;
      assert.ok(isOpen({ x: path[i - 1].x + (path[i].x - path[i - 1].x) * t, z: path[i - 1].z + (path[i].z - path[i - 1].z) * t }), 'the route stays on open cells');
    }
  }
  return path;
}

test('RoofWalkGrid_Bundled_RouteFromOfficeToPark', () => {
  const garden = layout.zones.southGarden;
  assertRouteTo({ x: garden.x0 + 4, z: garden.z0 + 4 });
});

test('RoofWalkGrid_Bundled_RouteFromOfficeToPicnicTable', () => {
  const { at: [x, , z] } = scenery.placements.find(placement => placement.model === 'picnic_table');
  assert.ok(!isOpen({ x, z }), 'the table itself blocks');
  const seat = Array.from({ length: 16 }, (_, i) => ({ x: x + 1.5 * Math.cos(i * Math.PI / 8), z: z + 1.5 * Math.sin(i * Math.PI / 8) })).find(isOpen);
  assert.ok(seat, 'a free spot stands beside the table');
  assertRouteTo(seat);
});

test('RoofWalkGrid_Bundled_RouteFromOfficeToPoolEdge', () => {
  // The middle of the terrace may be under a lounger: the open floor of it nearest to that.
  const terrace = scenery.pool.terrace[0], middle = centreOf(terrace), open = [];
  for (let x = terrace.x0; x < terrace.x1; x += grid.cell) for (let z = terrace.z0; z < terrace.z1; z += grid.cell) if (isOpen({ x, z })) open.push({ x, z });
  assertRouteTo(open.reduce((a, b) => Math.hypot(b.x - middle.x, b.z - middle.z) < Math.hypot(a.x - middle.x, a.z - middle.z) ? b : a));
});

test('RoofWalkGrid_Bundled_PropsBlockTheGrid', () => {
  const tall = standingFootprints(scenery).filter(({ box }) => box.max.y > 1);
  assert.ok(tall.length > 20);
  for (const { model, box } of tall) {
    assert.ok(!isOpen({ x: (box.min.x + box.max.x) / 2, z: (box.min.z + box.max.z) / 2 }), `${model} stands on a blocked cell`);
  }
});

test('RoofWalkGrid_Bundled_VisitorsAtTheShrineAndTheBoardStandOnFreeGround', () => {
  assert.ok(ROOF_GUESTS.every(isOpen));
});

test('RoofWalkGrid_Bundled_NoOneWalksThroughWater', () => {
  const { pond, pool } = scenery;
  const step = grid.cell;
  for (const { x0, x1, z0, z1 } of pool.openings) {
    for (let x = x0 + step; x < x1; x += 3 * step) for (let z = z0 + step; z < z1; z += 3 * step) assert.ok(!isOpen({ x, z }), `pool water at ${x}, ${z}`);
  }
  for (let angle = 0; angle < 2 * Math.PI; angle += 0.1) {
    for (const scale of [0.2, 0.6, 1]) assert.ok(!isOpen({ x: pond.x + Math.cos(angle) * pond.rx * scale, z: pond.z + Math.sin(angle) * pond.rz * scale }), 'pond water');
  }
});

test('RoofWalkGrid_Bundled_NoOneWalksThroughPlants', () => {
  const plants = scenery.placements.filter(({ model }) => ['tree_1', 'bush', 'hedge', 'potted_plant', 'planter'].includes(model));
  assert.ok(plants.length > 20);
  for (const { model, at } of plants) assert.ok(!isOpen({ x: at[0], z: at[2] }), `${model} at ${at[0]}, ${at[2]}`);
});

test('RoofWalkGrid_Bundled_RoofStaysOnTheDeckAndInsideTheParapet', () => {
  const { roof } = layout, { x, z } = centreOf(roof);
  for (const point of [{ x: roof.x0 + 0.1, z }, { x: roof.x1 - 0.1, z }, { x, z: roof.z0 + 0.1 }, { x, z: roof.z1 - 0.1 }]) {
    assert.ok(!isOpen(point), 'no cell past the parapet');
  }
});
