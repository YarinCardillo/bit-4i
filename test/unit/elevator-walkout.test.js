// The walk out of the pavilion, on the bundled map and the roof's real props.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelFile, map } from '../support/office.js';
import { footprintsOf } from '../../src/shared/walk-grid.js';
import { CAMERA_GROUND, PAVILION, SHAFTS, canSink, sillLightAt, walkOutPath, walkOutPoint } from '../../src/shared/elevator.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { buildingOutline, roofLayout, solidsOfBlocks } = await import('../../src/scene/roof-zones.js');
const { roofScenery } = await import('../../src/scene/roof-props.js');
const { roofProps } = await import('../../src/scene/roof-footprints.js');
const { partsOf, setOrganicAssets } = await import('../../src/scene/organic.js');

const { blocks } = buildMap(new THREE.Scene(), map);
const scenery = roofScenery(roofLayout(buildingOutline(solidsOfBlocks(blocks))));
const parts = {};
for (const name of new Set([...scenery.placements, ...scenery.chess].map(placement => placement.model))) {
  const file = readFileSync(modelFile(name));
  parts[name] = partsOf((await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '')).scene);
}
setOrganicAssets({ parts });
const props = roofProps(scenery);
const rects = footprintsOf(map);
const southFace = PAVILION.cz + PAVILION.depth / 2;
const MAX_STEP = 0.1, FRAMES = 54; // 0.9 s at 60 frames a second
const FOOTPRINT_RADIUS = 0.2, SWEEP = 2;
const pavilionBox = { x0: PAVILION.cx - PAVILION.width / 2, x1: PAVILION.cx + PAVILION.width / 2, z0: PAVILION.cz - PAVILION.depth / 2, z1: southFace };

const isOnBlock = ({ x, z }) => rects.some(rect => {
  const dx = x - rect.cx, dz = z - rect.cz;
  return Math.abs(dx * rect.cos - dz * rect.sin) <= rect.w / 2 && Math.abs(dx * rect.sin + dz * rect.cos) <= rect.d / 2;
});
const isNearProp = ({ x, z }, margin = 0) => props.some(box => x > box.x0 - margin && x < box.x1 + margin && z > box.z0 - margin && z < box.z1 + margin);
const isOnProp = point => isNearProp(point);

test('WalkOut_OnTheRealMap_StopsOnAFreeSpotOutsideThePavilionWithoutJumps', () => {
  for (const shaft of SHAFTS) {
    const path = walkOutPath(map, shaft.id, props);
    const stop = path[path.length - 1];
    assert.ok(!isOnBlock(stop) && !isNearProp(stop, 0.8), 'no block occupies the stop and no prop stands within 0.8 m (it would hide the player)');
    assert.ok(stop.z >= sillLightAt(shaft.id)[2] + 0.9, 'at least 0.9 m past the sill');
    assert.ok(stop.z >= southFace + 1.8, 'about 2 m from the glass');
    // The footprint swept 2 m toward the camera: no prop, no block, no pavilion wall or glass in the strip.
    for (let along = 0; along <= SWEEP; along += 0.05) {
      for (const side of [-1, 0, 1]) {
        const point = { x: stop.x + CAMERA_GROUND.x * along - CAMERA_GROUND.z * side * FOOTPRINT_RADIUS, z: stop.z + CAMERA_GROUND.z * along + CAMERA_GROUND.x * side * FOOTPRINT_RADIUS };
        assert.ok(!isOnBlock(point) && !isOnProp(point), 'the strip toward the camera crosses no block or prop');
        assert.ok(!(point.x > pavilionBox.x0 && point.x < pavilionBox.x1 && point.z > pavilionBox.z0 && point.z < pavilionBox.z1), 'nor the pavilion');
      }
    }
    assert.ok(stop.z > southFace, 'outside the pavilion footprint');
    assert.ok(!canSink(shaft.id, [path[0]]) && canSink(shaft.id, [stop]));
    let previous = walkOutPoint(path, 0);
    for (let frame = 1; frame <= FRAMES; frame++) {
      const point = walkOutPoint(path, frame / FRAMES);
      assert.ok(Math.hypot(point.x - previous.x, point.z - previous.z) <= MAX_STEP, 'no jump');
      if (point.z > southFace) assert.ok(!isOnBlock(point) && !isOnProp(point), 'the walk on the lawn crosses nothing');
      previous = point;
    }
    assert.ok(Math.hypot(previous.x - stop.x, previous.z - stop.z) < 1e-9, 'the walk ends at the stop');
  }
});

test('WalkOut_WithAPropOnTheOldStop_GoesRoundIt', () => {
  const shaft = SHAFTS[1];
  const free = walkOutPath(map, shaft.id, []);
  const stop = free[2];
  const blocker = { x0: stop.x - 0.3, x1: stop.x + 0.3, z0: stop.z - 0.3, z1: stop.z + 0.3 };
  const moved = walkOutPath(map, shaft.id, [blocker])[2];
  assert.ok(moved.x !== stop.x || moved.z !== stop.z);
  assert.ok(!(moved.x > blocker.x0 && moved.x < blocker.x1 && moved.z > blocker.z0 && moved.z < blocker.z1));
});

test('WalkOut_TheFirstMetreOutsideEachShaft_IsClearOfRoofProps', () => {
  for (const shaft of SHAFTS) {
    assert.ok(!isNearProp({ x: shaft.x, z: southFace + 1 }, 0.8), `${shaft.id} has a clear approach`);
  }
});
