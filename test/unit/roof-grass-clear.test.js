// Check the actual roof batches built from the bundled map and models.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelFile, map } from '../support/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { buildingOutline, roofLayout, solidsOfBlocks } = await import('../../src/scene/roof-zones.js');
const { LAWN_TOP, roofScenery } = await import('../../src/scene/roof-props.js');
const { partsOf, setOrganicAssets, buildStatic } = await import('../../src/scene/organic.js');
const { standingFootprints, withoutBuriedGreenery } = await import('../../src/scene/roof-footprints.js');
const { createRoof } = await import('../../src/viewer/roof.js');
const { poolSpotlights } = await import('../../src/scene/roof-pool.js');
const { buildGrass } = await import('../../src/scene/grass.js');

const scene = new THREE.Scene();
const { blocks } = buildMap(scene, map);
const scenery = roofScenery(roofLayout(buildingOutline(solidsOfBlocks(blocks))));
const names = new Set([...scenery.placements.map(p => p.model), ...scenery.chess.map(p => p.model), 'shrine_runes', 'shrine_runes_halo']);
const parts = {};
for (const name of names) {
  const file = readFileSync(modelFile(name));
  parts[name] = partsOf((await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '')).scene);
}
setOrganicAssets({ parts });
createRoof({ scene, rig: { camera: new THREE.OrthographicCamera(), viewFrom: new THREE.Vector3(-1, 1, 1) },
  groundColor: hex => hex, mapMaterial: material => material, hasGrass: true }).refresh(blocks);
const roof = scene.getObjectByName('roof');
const grass = roof.getObjectByName('grass');
const overlap = (a, b) => a.max.x > b.min.x && a.min.x < b.max.x && a.max.z > b.min.z && a.min.z < b.max.z;
const margin = 0.15;
const matrix = new THREE.Matrix4();

function renderedBounds(placement) {
  const box = new THREE.Box3();
  for (const mesh of buildStatic([placement])) box.union(new THREE.Box3().setFromObject(mesh));
  return box;
}

const { pool } = scenery;
const boundsOf = ({ x0, x1, z0, z1 }) => new THREE.Box3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x1, 1, z1));
const poolAndStoneBand = [...pool.openings, ...pool.stone].map(boundsOf);
const reachesPool = footprint => poolAndStoneBand.some(rect => overlap(rect, footprint));

function assertPoolHasNoTufts(mesh) {
  mesh.geometry.computeBoundingBox();
  const spriteReach = mesh.geometry.boundingBox.max.x + 0.02 + 2 * 0.12;
  const footprint = new THREE.Box3();
  const root = new THREE.Vector3();
  assert.ok(mesh.count > 0, 'tufts grow outside the pool');
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    root.setFromMatrixPosition(matrix);
    footprint.set(root, root).expandByScalar(spriteReach);
    assert.ok(!reachesPool(footprint), `tuft at ${root.x}, ${root.z} reaches the water or stone band`);
  }
}

test('RoofGrass_BuiltRoof_KeepsTuftsAndDensePlantingOutOfThePoolAndStoneBand', () => {
  assertPoolHasNoTufts(grass);
  const greens = new Set(['bush', 'hedge', 'planter', 'potted_plant', 'tree_1', 'tree_2']);
  for (const placement of withoutBuriedGreenery(scenery).placements.filter(p => greens.has(p.model))) {
    assert.ok(!reachesPool(renderedBounds(placement)), `${placement.model} at ${placement.at} reaches the water or stone band`);
  }
});

test('RoofGrass_PoolClearing_CoversTheWaterAndStoneBandEvenWithoutModels', () => {
  const band = poolAndStoneBand.reduce((all, box) => all.union(box), new THREE.Box3());
  const mid = band.getCenter(new THREE.Vector3()), size = band.getSize(new THREE.Vector3());
  const lawn = { at: [mid.x, LAWN_TOP - 0.1, mid.z], size: [size.x + 8, 0.2, size.z + 8], color: '#243b2f' };
  const { blockers } = withoutBuriedGreenery({ ...scenery, placements: [], boxes: [], chess: [] });
  assertPoolHasNoTufts(buildGrass([lawn], [], hex => hex, material => material, 70, blockers));
});

test('RoofGrass_PoolClearing_RejectsScatterAndDensePlantingThatReachTheStoneBand', () => {
  const [main, turn] = pool.water;
  const middleZ = (main.z0 + main.z1) / 2;
  const bush = { model: 'bush', at: [main.x0 + 0.5, LAWN_TOP, middleZ], isScattered: true };
  const hedge = { model: 'hedge', at: [turn.x0 - 3.2, LAWN_TOP, (turn.z0 + turn.z1) / 2] };
  const planter = { model: 'planter', at: [main.x0 + 4, LAWN_TOP, pool.terrace[0].z0 - 0.1] };
  const outside = { model: 'hedge', at: [main.x0 - 2.2, LAWN_TOP, middleZ] };
  assert.ok(reachesPool(renderedBounds(bush)), 'the bush reaches the basin');
  assert.ok(reachesPool(renderedBounds(hedge)), 'the hedge reaches the return terrace');
  assert.ok(reachesPool(renderedBounds(planter)), 'the flowering shrubs reach the main terrace');
  assert.ok(!reachesPool(renderedBounds(outside)), 'the other hedge clears the band');
  const { placements } = withoutBuriedGreenery({ ...scenery, placements: [bush, hedge, planter, outside], boxes: [], chess: [] });
  assert.deepEqual(placements, [outside]);
});

test('RoofGrass_ChessPlinth_HasNoTuftsOrBushesWithinItsMargin', () => {
  const { at: [cx, boardY, cz] } = scenery.placements.find(p => p.model === 'chess_board');
  const plinth = scenery.boxes.find(({ at: [x, , z] }) => x === cx && z === cz);
  assert.ok(plinth && plinth.size[0] > 8 * 0.5 + 0.3, 'a plinth wider than the board carries it');
  assert.ok(Math.abs(plinth.at[1] + plinth.size[1] / 2 - boardY) < 1e-9, 'the board stands on the plinth');
  assert.ok(boardY - LAWN_TOP >= 0.10 && boardY - LAWN_TOP <= 0.15);
  const half = plinth.size[0] / 2 + margin;
  const inside = (x, z) => Math.abs(x - cx) < half && Math.abs(z - cz) < half;
  const root = new THREE.Vector3();
  for (let i = 0; i < grass.count; i++) {
    grass.getMatrixAt(i, matrix);
    root.setFromMatrixPosition(matrix);
    assert.ok(!inside(root.x, root.z), `tuft at ${root.x}, ${root.z} inside the chess clearing`);
  }
  for (const { model, at: [x, , z] } of withoutBuriedGreenery(scenery).placements.filter(p => p.model === 'bush' || p.model === 'hedge')) {
    assert.ok(!inside(x, z), `${model} inside the chess clearing`);
  }
});

test('RoofWater_BuiltPool_KeepsItsTiledBedWithoutALaneMarking', () => {
  const material = roof.getObjectByName('roof-pool-lining').material;
  assert.ok(material.uniforms.cTile && material.uniforms.cGrout);
  assert.doesNotMatch(material.fragmentShader, /\blane\b|\bcLane\b/i);
});

test('RoofWater_BuiltPool_ReachesTheRoofEdgeAtTerraceLevel', () => {
  const water = roof.getObjectByName('roof-pool');
  const { pool, edge } = scenery;
  assert.equal(pool.water?.length, 2, 'two joined legs make the L');
  const [main, returnLeg] = pool.water;
  assert.equal(main.z0, returnLeg.z1);
  assert.ok(main.x0 < returnLeg.x0 && main.x1 === returnLeg.x1);
  const area = ({ x0, x1, z0, z1 }) => (x1 - x0) * (z1 - z0);
  assert.ok(area(main) + area(returnLeg) > 160, 'room to swim in both legs');
  assert.equal(pool.openings[0].z1, edge.z1);
  assert.equal(pool.openings[0].x1, edge.x1);
  assert.ok(pool.steps.length >= 3 && pool.steps.every((step, index, steps) => !index || step.top < steps[index - 1].top));
  assert.ok(pool.seat.top < pool.surfaceY && pool.seat.top > pool.floorY);
  const meshY = water.geometry.getAttribute('position').getY(0) + water.position.y;
  assert.ok(Math.abs(meshY - pool.surfaceY) < 0.00001);
  const terraceY = scenery.ground.find(slab => slab.color === '#475569' &&
    Math.abs(slab.at[0] - (pool.terrace[0].x0 + pool.terrace[0].x1) / 2) < 0.00001 &&
    Math.abs(slab.at[2] - (pool.terrace[0].z0 + pool.terrace[0].z1) / 2) < 0.00001);
  assert.ok(terraceY && Math.abs(terraceY.at[1] + terraceY.size[1] / 2 - meshY) < 0.00001);
});

test('RoofWater_Spotlights_CoverTheSolidWallsAndFaceIntoBothLegs', () => {
  const fixtures = poolSpotlights(pool);
  let onWallCount = 0;
  for (const wall of pool.shores) {
    const { x0, x1, z0, z1 } = wall;
    const onWall = fixtures.filter(({ at: [x, , z] }) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
    assert.ok(onWall.length > 0);
    onWallCount += onWall.length;
    for (const [index, { at: [x, y, z], direction: [dx, , dz] }] of onWall.entries()) {
      assert.ok(y < pool.surfaceY && y > pool.floorY);
      assert.ok(pool.water.some(rect => x + dx * 0.1 > rect.x0 && x + dx * 0.1 < rect.x1
        && z + dz * 0.1 > rect.z0 && z + dz * 0.1 < rect.z1));
      assert.ok([...pool.steps, pool.seat].every(ledge =>
        x < ledge.x0 || x > ledge.x1 || z < ledge.z0 || z > ledge.z1 || y > ledge.top));
      if (index > 0) {
        const [prevX, , prevZ] = onWall[index - 1].at;
        const spacing = Math.hypot(x - prevX, z - prevZ);
        assert.ok(spacing >= 2.4 && spacing <= 4.5);
      }
    }
  }
  assert.equal(onWallCount, fixtures.length);
});

test('RoofWater_BuiltPool_JoinsTheInsideFacesOfTheGlassAndTheInnerCoping', () => {
  const glass = roof.getObjectByName('roof-glass');
  const surface = roof.getObjectByName('roof-pool');
  const positions = surface.geometry.getAttribute('position');
  const vertices = Array.from({ length: positions.count }, (_, index) =>
    new THREE.Vector3().fromBufferAttribute(positions, index));
  const water = new THREE.Box3().setFromPoints(vertices);
  const paneBounds = new THREE.Box3();
  const epsilon = 0.00001;
  glass.geometry.computeBoundingBox();
  for (const [index, pane] of scenery.panes.entries()) {
    if (pane.y0 !== pool.floorY) continue;
    const normal = pane.z0 === pane.z1 ? 'z' : 'x';
    glass.getMatrixAt(index, matrix);
    paneBounds.copy(glass.geometry.boundingBox).applyMatrix4(matrix);
    assert.ok(paneBounds.min.y >= pool.floorY - epsilon, 'the glass starts at or above the slab top');
    assert.ok(Math.abs(water.max[normal] - paneBounds.min[normal]) < epsilon,
      `the ${normal} water edge ends at the glass's inside face`);
    assert.ok(water.max[normal] < paneBounds.max[normal]);
  }
  assert.ok(vertices.some(point => Math.abs(point.x - water.max.x) < epsilon &&
    Math.abs(point.z - water.max.z) < epsilon), 'both wet glass runs meet the same water corner');
  assert.ok(vertices.some(point => Math.abs(point.x - pool.innerX) < epsilon &&
    Math.abs(point.z - pool.innerZ) < epsilon), 'the inside L corner reaches both coping runs');
  const waterLegs = [vertices.slice(0, 4), vertices.slice(4)].map(leg => new THREE.Box3().setFromPoints(leg));
  for (const bank of pool.banks) {
    const bankBounds = boundsOf(bank).expandByScalar(-epsilon);
    assert.ok(waterLegs.every(leg => !overlap(bankBounds, leg)),
      'the water does not project through the coping');
  }
  assert.ok(vertices.every(point => Math.abs(point.y - pool.surfaceY) < epsilon), 'the water has no separate side face');
});

test('RoofWater_BuiltSurface_DrawsAContinuousRimOnBothGlassRunsAndTheirCorner', () => {
  const { material } = roof.getObjectByName('roof-pool');
  const [main, turn] = pool.water;
  const [south, east] = material.uniforms.shore.value.slice(4);
  assert.deepEqual(south.toArray(), [main.x0, main.z1, main.x1, main.z1]);
  assert.deepEqual(east.toArray(), [main.x1, turn.z0, main.x1, main.z1]);
  assert.match(material.fragmentShader, /vec2 glassPixel = fwidth\(glassDistance\);/);
  assert.match(material.fragmentShader,
    /1\.0 - smoothstep\(glassPixel \* 0\.8, glassPixel \* 1\.8, glassDistance\)/,
    'each side has a solid core and covers partial pixels at the staircase joins');
  assert.match(material.fragmentShader, /max\(glassRim\.x, glassRim\.y\)/,
    'the waterline lights a pixel covered by either side');
});

test('RoofWater_BuiltPool_HasAnInsetLiningAndOneInstancedRoofParapet', () => {
  for (const opening of pool.openings) {
    const footprint = boundsOf(opening);
    for (const slab of scenery.ground.filter(slab => slab.color === '#334155')) {
      const box = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...slab.at), new THREE.Vector3(...slab.size));
      assert.ok(!overlap(box.expandByScalar(-0.00001), footprint), 'the deck slab leaves the water open');
    }
  }
  const lining = roof.getObjectByName('roof-pool-lining');
  lining.geometry.computeBoundingBox();
  assert.ok(lining.geometry.boundingBox.min.y < pool.floorY);
  assert.ok(lining.geometry.boundingBox.max.y < pool.surfaceY);
  const glass = roof.getObjectByName('roof-glass');
  assert.ok(glass.isInstancedMesh && glass.material.transparent && glass.count === scenery.panes.length);
  assert.ok(scenery.placements.every(({ model }) => model !== 'parapet_post'));
  assert.ok(!scenery.boxes.some(({ material, at }) => material === 'steel' && at[1] === scenery.panes[0].y1));
  assert.equal(roof.getObjectByName('roof-pool-overflow'), undefined);

  const { edge, panes } = scenery;
  const [main, turn] = pool.water;
  const top = panes[0].y1;
  for (const [run, axis, from, to, start] of [
    [panes.filter(p => p.z0 === p.z1 && p.z0 === edge.z0), 'x', edge.x0, edge.x1, Infinity],
    [panes.filter(p => p.x0 === p.x1 && p.x0 === edge.x0), 'z', edge.z0, edge.z1, Infinity],
    [panes.filter(p => p.z0 === p.z1 && p.z0 === edge.z1), 'x', edge.x0, edge.x1, main.x0],
    [panes.filter(p => p.x0 === p.x1 && p.x0 === edge.x1), 'z', edge.z0, edge.z1, turn.z0]
  ]) {
    let next = from;
    for (const pane of run) {
      assert.equal(pane[axis + '0'], next, 'adjacent panels share an edge');
      next = pane[axis + '1'];
      assert.equal(pane.y1, top);
      if (pane[axis + '0'] >= start) assert.equal(pane.y0, pool.floorY);
      else {
        assert.ok(next <= start, 'dry panels stop at the edge of the basin');
        assert.ok(pane.y0 >= pool.surfaceY - 0.1);
      }
    }
    assert.equal(next, to, 'the whole side is enclosed');
  }
});

test('RoofGrass_EveryStandingObject_HasAFootprint', () => {
  assert.equal(standingFootprints(scenery).length, scenery.placements.length + scenery.chess.length + scenery.boxes.length);
});

test('RoofGrass_InstancedBladesAndFlowers_ClearObjectAndWaterMargins', () => {
  const board = scenery.placements.find(p => p.model === 'chess_board');
  const { pond, pool } = scenery;
  const { placements } = withoutBuriedGreenery(scenery);
  const standing = standingFootprints({ ...scenery, placements })
    .filter(({ box }) => box.max.y >= LAWN_TOP).map(({ box }) => box);
  const paving = scenery.ground.filter(({ color, at, size }) =>
    ['#334155', '#475569'].includes(color) && at[1] + size[1] / 2 >= LAWN_TOP)
    .map(({ at, size }) => new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...at), new THREE.Vector3(...size)));
  const keepClear = [renderedBounds(board),
    new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(pond.x, 0, pond.z), new THREE.Vector3(pond.rx * 2, 1, pond.rz * 2)),
    ...[...pool.openings, ...pool.stone].map(({ x0, x1, z0, z1 }) =>
      new THREE.Box3(new THREE.Vector3(x0, 0, z0), new THREE.Vector3(x1, 0, z1))),
    ...standing, ...paving].map(box => box.clone().expandByScalar(margin));
  // The rendered quad turns with the camera, with additional displacement from wind and figures.
  grass.geometry.computeBoundingBox();
  const spriteReach = grass.geometry.boundingBox.max.x + 0.02 + 2 * 0.12;
  const footprint = new THREE.Box3();
  const root = new THREE.Vector3();
  assert.ok(grass.count > 1000, 'the roof still has grass');
  for (let i = 0; i < grass.count; i++) {
    grass.getMatrixAt(i, matrix);
    root.setFromMatrixPosition(matrix);
    footprint.set(root, root).expandByScalar(spriteReach);
    assert.ok(!keepClear.some(box => overlap(box, footprint)), `tuft at ${root.x}, ${root.z} reaches a clearing`);
  }
});

test('RoofGrass_ActualBushBatch_KeepsFoliageClearOfPropsAndAuthoredPlanting', () => {
  const props = standingFootprints(scenery).filter(f => f.box.max.y >= LAWN_TOP && !['bush', 'tree_1', 'tree_2', 'rock_1', 'rock_2', 'rock_3'].includes(f.model));
  const blockers = props.map(({ box }) => box.clone().expandByScalar(margin));
  const position = roof.getObjectByName('roof-chess').geometry.attributes.position;
  const vertexKey = (attribute, i) => `${attribute.getX(i)},${attribute.getY(i)},${attribute.getZ(i)}`;
  const roofVertices = new Set(Array.from({ length: position.count }, (_, i) => vertexKey(position, i)));
  let surviving = 0;
  let clipped = 0;
  for (const bush of scenery.placements.filter(p => p.model === 'bush')) {
    const [mesh] = buildStatic([bush]);
    const isDrawn = roofVertices.has(vertexKey(mesh.geometry.attributes.position, 0));
    const box = new THREE.Box3().setFromObject(mesh);
    if (blockers.some(blocker => overlap(blocker, box))) {
      assert.equal(isDrawn, false, `bush at ${bush.at} intersects an object margin`);
      clipped++;
    } else if (isDrawn) surviving++;
  }
  assert.ok(clipped > 0 && surviving > 0, 'the fixture has both conflicting and clear bushes');
  for (const plant of scenery.placements.filter(p => ['hedge', 'potted_plant'].includes(p.model))) {
    const [mesh] = buildStatic([plant]);
    assert.ok(roofVertices.has(vertexKey(mesh.geometry.attributes.position, 0)), `authored ${plant.model} at ${plant.at}`);
  }
});

test('RoofGrass_TreeTrunks_BlockTuftsWhileCrownsLetThemGrow', () => {
  const tree = scenery.placements.find(p => p.model === 'tree_1' && !p.isScattered);
  const crown = renderedBounds(tree);
  const x = tree.at[0], z = tree.at[2];
  const base = withoutBuriedGreenery(scenery).blockers.find(({ min, max }) => x > min.x && x < max.x && z > min.z && z < max.z);
  assert.ok(base && base.max.x - base.min.x < (crown.max.x - crown.min.x) / 2, 'only the tree base is a blocker');
  const root = new THREE.Vector3();
  let underCrown = 0;
  for (let i = 0; i < grass.count; i++) {
    grass.getMatrixAt(i, matrix);
    root.setFromMatrixPosition(matrix);
    if (root.x > crown.min.x && root.x < crown.max.x && root.z > crown.min.z && root.z < crown.max.z) underCrown++;
  }
  assert.ok(underCrown > 0, 'grass grows below the crown');
});

test('RoofGrass_RaisedChessPlinth_BlocksBushEdgesOutsideItsFootprint', () => {
  const x = 0, z = 0, plinthHalfWidth = 2.4, height = 0.12;
  const bush = { model: 'bush', at: [plinthHalfWidth + 0.35, LAWN_TOP, z], isScattered: true, rotY: 0.5 };
  const raisedChess = { ...scenery, placements: [bush], chess: [], clearings: [],
    boxes: [{ material: 'steel', at: [x, LAWN_TOP + height / 2, z], size: [plinthHalfWidth * 2, height, 4.8] }] };
  const [plinth] = standingFootprints({ ...raisedChess, placements: [] });
  assert.ok(bush.at[0] > plinth.box.max.x, 'the bush centre is outside the plinth');
  assert.ok(overlap(renderedBounds(bush), plinth.box.clone().expandByScalar(margin)), 'its foliage reaches the margin');
  assert.deepEqual(withoutBuriedGreenery(raisedChess).placements, []);
});

test('RoofGrass_ProjectsTheMovedBoardFurnitureAndPavingFromThePlacedObjects', () => {
  const x = 70, z = 70;
  const lawn = { at: [x, LAWN_TOP - 0.1, z], size: [18, 0.2, 18], color: '#243b2f' };
  const raisedBoard = { model: 'chess_board', at: [x, LAWN_TOP + 0.5, z], rotY: Math.PI / 8 };
  const raisedBench = { model: 'bench', at: [x + 5, LAWN_TOP + 0.5, z], rotY: Math.PI / 4 };
  const floor = { color: '#475569', size: [2, 0.16, 3], at: [x - 5, LAWN_TOP, z] };
  const moved = { ...scenery, placements: [raisedBoard, raisedBench], boxes: [], chess: [], ground: [lawn, floor] };
  const { blockers } = withoutBuriedGreenery(moved);
  const vegetation = buildGrass([lawn], [], hex => hex, material => material, 150, blockers);
  const objects = [renderedBounds(raisedBoard), renderedBounds(raisedBench),
    new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...floor.at), new THREE.Vector3(...floor.size))];
  const root = new THREE.Vector3();
  const counts = objects.map(() => 0);
  assert.ok(vegetation.count > 500, 'the surrounding lawn still has vegetation');
  for (let i = 0; i < vegetation.count; i++) {
    vegetation.getMatrixAt(i, matrix);
    root.setFromMatrixPosition(matrix);
    for (const [j, box] of objects.entries()) {
      if (root.x > box.min.x && root.x < box.max.x && root.z > box.min.z && root.z < box.max.z) counts[j]++;
    }
  }
  assert.deepEqual(counts, [0, 0, 0], 'roots under the moved board, bench and upper floor');
});
