import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelFile as fileOf, office, map } from '../support/office.js';
import { assertStandsOnBench } from '../support/roof-figure.js';
import { setOffice } from '../../src/shared/office.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { buildingOutline, roofLayout, solidsOfBlocks } = await import('../../src/scene/roof-zones.js');
const { LAWN, LIGHT_PAVERS, PERGOLA_FRAME, ROOF_MODELS, roofScenery } = await import('../../src/scene/roof-props.js');
const { batchModels, buildStatic, partsOf, recolourOrganic, setOrganicAssets } = await import('../../src/scene/organic.js');
const { SHRINE_MODELS } = await import('../../src/scene/roof-shrine.js');
const { FOUNTAIN_MODEL, FOUNTAIN_RADIUS } = await import('../../src/scene/roof-fountain.js');

// The invented office has no figures of its own on its benches: two of the engine's small models stand in for them.
const figures = { pond: 'blue_bottle', brazier: 'bottle' };
setOffice({ ...office, roof: { ...office.roof, figures } });
const layout = roofLayout(buildingOutline(solidsOfBlocks(buildMap(new THREE.Scene(), map).blocks)));
const scenery = roofScenery(layout);
const within = (rect, [x, , z]) => x >= rect.x0 && x <= rect.x1 && z >= rect.z0 && z <= rect.z1;
const SMALL_PROP = 500, STRUCTURE = 1600;
// Structures that may use the furniture line of the triangle budget; the rest are small props.
const STRUCTURES = ['pergola', 'kiosk', 'ac_unit', 'ac_screen', 'jetty', 'picnic_table', 'swing', 'pingpong', 'outdoor_sofa', 'outdoor_sofa_with_cushion', 'chess_board'];

async function loadModel(name) {
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(fileOf(name))).buffer, '');
  return scene;
}

for (const [spot, benchModel] of [['pond', 'bench'], ['brazier', 'fire_bench']]) {
  test(`RoofProps_TheFigureByThe_${spot}_StandsOnItsSeatClearOfBackrestsAndFences`, () => assertStandsOnBench(scenery, figures[spot], benchModel, loadModel));
}

test('RoofProps_EveryRoofModel_HasItsFileUnderTheBudget', async () => {
  for (const name of ROOF_MODELS) {
    assert.ok(existsSync(fileOf(name)), `${name}.glb`);
    const parts = partsOf(await loadModel(name));
    const triangles = parts.reduce((sum, { geometry }) => sum + (geometry.index ?? geometry.attributes.position).count / 3, 0);
    assert.ok(triangles <= (STRUCTURES.includes(name) ? STRUCTURE : SMALL_PROP), `${name} has ${triangles} triangles`);
  }
});

test('RoofProps_EveryPlacedModel_IsLoaded', () => {
  const loaded = new Set([...ROOF_MODELS, 'tree_1', 'tree_2', 'bush', 'rock_1', 'rock_2', 'rock_3', 'ruin_pillar', 'cafe_table', 'cafe_chair', 'bicycle', 'brazier', 'fire_bench', ...SHRINE_MODELS, FOUNTAIN_MODEL, 'potted_plant', 'bollard', 'post_lantern', ...Object.values(figures)]);
  for (const { model } of [...scenery.placements, ...scenery.chess]) assert.ok(loaded.has(model), model);
});

test('RoofProps_Wayfinding_MarksThePathCrossingsAndKeepsTheElevatorApproachClear', () => {
  const { breakCorner, courtyard, eastPiazza, northLawn, walkway } = layout.zones;
  const sites = [
    { area: { x0: walkway.x0 + 2, x1: walkway.x0 + 3, z0: walkway.z1, z1: walkway.z1 + 1 }, routes: { PERGOLA: [-1, 0] } },
    { area: { x0: eastPiazza.x0 + 2.5, x1: eastPiazza.x0 + 3.5, z0: breakCorner.z1 + 1.5, z1: breakCorner.z1 + 2.5 },
      routes: { POOL: [0, 1], OFFICES: [-1, 0] } },
    { area: { x0: courtyard.x1 - 1.5, x1: courtyard.x1 - 0.5, z0: northLawn.z1 - 0.5, z1: courtyard.z0 },
      routes: { CHESS: [-1, 0], GAZEBO: [0, -1] } },
  ];
  const posts = scenery.boxes.filter(box => box.isWayfindingPost);
  const boards = scenery.boxes.filter(box => box.destination);
  assert.equal(posts.length, sites.length);
  assert.equal(boards.length, 5);
  assert.ok(!scenery.placements.some(p => ['direction_sign', 'signpost'].includes(p.model)));
  for (const { area, routes } of sites) {
    const post = posts.find(box => within(area, box.at));
    assert.ok(post, `missing post for ${Object.keys(routes).join(', ')}`);
    for (const [destination, [dx, dz]] of Object.entries(routes)) {
      const board = boards.find(box => box.destination === destination);
      assert.ok(board, destination);
      const x = board.at[0] - post.at[0], z = board.at[2] - post.at[2];
      assert.ok(dx * x + dz * z > 0.3 && Math.abs(dx * z - dz * x) < 0.01, `${destination} points down its path`);
    }
  }
});

test('RoofProps_ChessBoard_KeepsAMetreFromTheFountainAndTheLawnEdge', () => {
  const [x, , z] = scenery.placements.find(p => p.model === 'chess_board').at;
  const half = 4.3 / 2, court = layout.zones.courtyard;
  const FOUNTAIN = { x: scenery.basin.x, z: scenery.basin.z, radius: FOUNTAIN_RADIUS }; // the shrine's courtyard fountain
  const gap = Math.hypot(Math.max(0, Math.abs(FOUNTAIN.x - x) - half), Math.max(0, Math.abs(FOUNTAIN.z - z) - half)) - FOUNTAIN.radius;
  assert.ok(gap >= 1, `fountain gap ${gap.toFixed(2)}`);
  const lawn = { x0: court.x0 + 1.6, z0: court.z0 + 1.6, x1: court.x1 - 1.6, z1: court.z1 - 1.6 };
  assert.ok(x - half >= lawn.x0 + 1 && x + half <= lawn.x1 - 1 && z - half >= lawn.z0 + 1 && z + half <= lawn.z1 - 1, 'a metre inside the lawn');
});

test('RoofProps_PergolaAirConditioningAndPiazza_AreModelsNotBoxes', () => {
  const { pergola, airConditioning, eastPiazza } = layout.zones;
  assert.deepEqual(scenery.boxes.filter(b => within(pergola, b.at)), [], 'pergola');
  assert.deepEqual(scenery.boxes.filter(b => within(airConditioning, b.at)), [], 'air conditioning');
  assert.deepEqual(scenery.boxes.filter(b => !b.piece && within(eastPiazza, b.at)), [], 'piazza');
  const placed = name => scenery.placements.filter(p => p.model === name).length;
  assert.equal(placed('pergola'), 1);
  assert.ok(placed('bench') >= 5 && placed('ac_unit') >= 6);
});

test('RoofProps_PergolaLounge_UsesDistinctChairTurnsAndNonParallelGroupAxes', () => {
  const { pergola } = layout.zones;
  // A translated plan changes the position seed while preserving the pergola's dimensions.
  const moved = { x0: pergola.x0 + 1.23, x1: pergola.x1 + 1.23, z0: pergola.z0 + 1.4, z1: pergola.z1 + 1.4 };
  const movedLayout = { ...layout, zones: { ...layout.zones, pergola: moved } };
  const radians = degrees => degrees * Math.PI / 180;
  const axisGap = (a, b) => Math.abs(Math.asin(Math.sin(a - b)));

  for (const plan of [layout, movedLayout]) {
    const paving = plan.zones.pergola;
    const furniture = roofScenery(plan).placements.filter(p => within(paving, p.at));
    const chairs = furniture.filter(p => p.model === 'outdoor_armchair');
    const tables = furniture.filter(p => p.model === 'garden_table');
    const rugs = furniture.filter(p => p.model === 'outdoor_rug');
    assert.ok(axisGap(tables[0].rotY, tables[1].rotY) >= radians(8), 'the table axes differ by at least 8°');
    for (const [index, chair] of chairs.entries()) {
      for (const other of chairs.slice(index + 1)) {
        assert.ok(axisGap(chair.rotY, other.rotY) >= radians(2), 'chair axes are at least 2° apart');
      }
      const [x, , z] = chair.at;
      const table = tables.find(p => Math.abs(p.at[2] - z) < 2);
      const aim = Math.atan2(table.at[0] - x, table.at[2] - z);
      const toe = axisGap(chair.rotY, aim);
      assert.ok(toe >= radians(2) && toe <= radians(10), 'the chair faces slightly to one side of the table');
    }
    assert.equal(rugs.filter(rug => axisGap(rug.rotY, 0) >= radians(3)).length, 1, 'one rug sits askew on the paving');
    assert.deepEqual(roofScenery(plan).placements.filter(p => within(paving, p.at)), furniture);
  }
});

test('RoofProps_PergolaLounge_TwoRugGroupsFaceLowTablesAcrossAnOpenWalkway', async t => {
  t.after(() => setOrganicAssets(null));
  const { pergola } = layout.zones;
  const [frame] = scenery.placements.filter(p => p.model === 'pergola');
  const models = { outdoor_sofa: 1, outdoor_sofa_with_cushion: 1, outdoor_armchair: 4, garden_table: 2, outdoor_rug: 2 };
  const lounge = scenery.placements.filter(p => within(pergola, p.at) && Object.hasOwn(models, p.model));
  for (const [model, count] of Object.entries(models)) {
    assert.equal(lounge.filter(p => p.model === model).length, count, model);
  }
  assert.ok(!scenery.placements.some(p => p.model.startsWith('bench') && within(pergola, p.at)));
  const entries = await Promise.all([...Object.keys(models), 'potted_plant'].map(async model => [model, await loadModel(model)]));
  const bounds = Object.fromEntries(entries.map(([model, scene]) => [model, new THREE.Box3().setFromObject(scene)]));
  const up = new THREE.Vector3(0, 1, 0);
  const transform = ({ at, rotY, scale }) => new THREE.Matrix4().compose(
    new THREE.Vector3(...at), new THREE.Quaternion().setFromAxisAngle(up, rotY),
    new THREE.Vector3(...(Array.isArray(scale) ? scale : [scale, scale, scale]))
  );
  const footprint = placement => bounds[placement.model].clone().applyMatrix4(transform(placement));
  const rugs = lounge.filter(p => p.model === 'outdoor_rug').sort((a, b) => a.at[2] - b.at[2]);
  const [first, second] = rugs.map(footprint);
  assert.ok(second.min.z - first.max.z >= 1.15, 'a clear walkway divides the two rugs');
  const floor = scenery.ground.find(slab => slab.at[0] === frame.at[0] && slab.at[2] === frame.at[2]);
  const posts = [-1, 1].flatMap(x => [-1, 1].map(z => new THREE.Box3().setFromCenterAndSize(
    new THREE.Vector3(frame.at[0] + x * PERGOLA_FRAME.width * frame.scale[0] / 2, 0.3,
      frame.at[2] + z * PERGOLA_FRAME.depth * frame.scale[2] / 2),
    new THREE.Vector3(0.8 * frame.scale[0], 1, 0.8 * frame.scale[2]),
  )));
  const plants = scenery.placements.filter(p => p.model === 'potted_plant' && within(pergola, p.at)).map(footprint);
  const isOnPaving = ({ min, max }) => within(pergola, min.toArray()) && within(pergola, max.toArray());
  for (const piece of lounge) {
    const box = footprint(piece);
    assert.ok(isOnPaving(box), `${piece.model} stays on its paving, clear of adjoining paths and lawn`);
    assert.ok([...posts, ...plants].every(obstacle => !box.intersectsBox(obstacle)), `${piece.model} clears posts and plants`);
  }
  for (const [i, rug] of [first, second].entries()) {
    assert.ok(Math.abs(rug.min.y - (floor.at[1] + floor.size[1] / 2)) < 0.0001);
    const group = lounge.filter(p => p.model !== 'outdoor_rug' &&
      (p.at[2] - frame.at[2]) * (i === 0 ? -1 : 1) > 0);
    assert.deepEqual(group.map(p => p.model.replace('_with_cushion', '')).sort(),
      ['garden_table', 'outdoor_armchair', 'outdoor_armchair', 'outdoor_sofa']);
    const { at: [tableX, , tableZ] } = group.find(p => p.model === 'garden_table');
    const footprints = group.map(footprint);
    const rugInverse = transform(rugs[i]).invert();
    group.forEach((piece, index) => {
      const { model, at: [x, , z], rotY } = piece;
      const { min, max } = footprints[index];
      const local = bounds[model].clone().applyMatrix4(rugInverse.clone().multiply(transform(piece)));
      const rugBounds = bounds.outdoor_rug;
      assert.ok(local.min.x >= rugBounds.min.x && local.max.x <= rugBounds.max.x &&
        local.min.z >= rugBounds.min.z && local.max.z <= rugBounds.max.z, `${model} stays on the turned rug`);
      assert.ok(Math.abs(min.y - rug.max.y) < 0.0001, `${model} rests on the rug`);
      assert.ok(footprints.slice(index + 1).every(other => !footprints[index].intersectsBox(other)), `${model} has a clear footprint`);
      if (model === 'garden_table') assert.ok(max.y - min.y < 0.5, 'coffee table height');
      else assert.ok((tableX - x) * Math.sin(rotY) + (tableZ - z) * Math.cos(rotY) > 0, `${model} faces its own table`);
    });
  }
  const variations = list => list.filter(p => p.model === 'outdoor_armchair').map(p => p.shade);
  assert.equal(new Set(variations(lounge).map(String)).size, 4);
  assert.deepEqual(variations(lounge), variations(roofScenery(layout).placements));
  const cushion = partsOf(entries.find(([model]) => model === 'outdoor_sofa_with_cushion')[1]);
  assert.ok(cushion.some(({ material }) => material.name === 'canvas_cream'));
  setOrganicAssets({ parts: Object.fromEntries(entries.map(([model, scene]) => [model, partsOf(scene)])) });
  assert.equal(buildStatic(lounge).length, 1);

});

test('RoofProps_Pool_LoungersFaceBothLegsFromTheStoneTerrace', async () => {
  const { pool } = scenery;
  const furniture = ['lounger', 'lounger_with_towel', 'pool_umbrella', 'pool_planter_round', 'pool_planter_trough'];
  const furnishings = scenery.placements.filter(p => furniture.includes(p.model));
  assert.equal(furnishings.filter(p => p.model.startsWith('lounger')).length, 7);
  assert.equal(furnishings.filter(p => p.model === 'pool_umbrella').length, 3);
  for (const { model, at, rotY } of furnishings) {
    assert.ok(pool.terrace.some(rect => within(rect, at)) && at[1] === pool.surfaceY, model);
    const prop = await loadModel(model);
    prop.position.fromArray(at);
    prop.rotation.y = rotY;
    const bounds = new THREE.Box3().setFromObject(prop);
    assert.ok(pool.openings.every(rect => bounds.max.x <= rect.x0 || bounds.min.x >= rect.x1 ||
      bounds.max.z <= rect.z0 || bounds.min.z >= rect.z1), model);
  }
  const loungers = furnishings.filter(p => p.model.startsWith('lounger'));
  assert.equal(loungers.filter(p => p.at[2] < pool.innerZ && p.rotY === 0).length, 5);
  assert.equal(loungers.filter(p => p.at[0] < pool.innerX && p.rotY === Math.PI / 2).length, 2);
});

test('RoofProps_PoolTerrace_GrassFreeWithAPavedPathFromThePiazza', () => {
  const { pool } = scenery;
  const { eastPiazza } = layout.zones;
  const [main] = pool.water, [terrace] = pool.terrace;
  const centreX = (terrace.x0 + terrace.x1) / 2, centreZ = (main.z0 + main.z1) / 2;
  const hasGround = (color, x, z) => scenery.ground.some(({ color: slabColor, at: [cx, , cz], size: [w, , d] }) =>
    slabColor === color && Math.abs(x - cx) < w / 2 && Math.abs(z - cz) < d / 2);
  assert.ok(!hasGround(LAWN, main.x0 - 1.3, centreZ), 'grass-free paving beside the west terrace');
  assert.ok(hasGround(LIGHT_PAVERS, centreX, terrace.z0 + 0.05), 'stone paving meets the path');
  assert.ok(scenery.ground.some(({ color, at: [, , z], size: [, , depth] }) =>
    color === LIGHT_PAVERS && z - depth / 2 <= eastPiazza.z1 && z + depth / 2 >= terrace.z0 && z < terrace.z0),
  'a continuous path from the piazza to the stone band');
});

test('RoofProps_PergolaModel_ContainsTheTimberAndStoneFrame', async () => {
  const names = partsOf(await loadModel('pergola')).map(({ material }) => material.name);
  assert.deepEqual([...new Set(names)].sort(), ['stone', 'timber', 'timber_top']);
});

test('RoofProps_AirConditioning_UnitsHiddenBehindTheScreenSouthAndWest', async () => {
  const ac = layout.zones.airConditioning;
  const of = name => scenery.placements.filter(p => p.model === name && within(ac, p.at));
  const units = of('ac_unit'), screens = of('ac_screen');
  assert.ok(units.length >= 4 && screens.length === 2);
  const height = name => loadModel(name).then(s => new THREE.Box3().setFromObject(s).max.y);
  assert.ok(await height('ac_screen') > await height('ac_unit'), 'the screen is taller than the units');
  assert.ok(screens.some(s => s.at[2] > Math.max(...units.map(u => u.at[2])) + 0.5), 'a screen south of the units');
  assert.ok(screens.some(s => s.at[0] < Math.min(...units.map(u => u.at[0])) - 0.5), 'a screen west of the units');
});

test('RoofProps_EveryModelFootprint_InsideTheParapet', async () => {
  const { edge } = scenery;
  const bounds = Object.fromEntries(await Promise.all(ROOF_MODELS.map(async n => [n, new THREE.Box3().setFromObject(await loadModel(n))])));
  const matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
  for (const { model, at, rotY = 0, scale = 1 } of scenery.placements) {
    if (!bounds[model]) continue;
    const s = Array.isArray(scale) ? scale : [scale, scale, scale];
    const box = bounds[model].clone().applyMatrix4(matrix.compose(new THREE.Vector3(...at), turn.setFromAxisAngle(up, rotY), new THREE.Vector3(...s)));
    assert.ok(box.min.x >= edge.x0 && box.max.x <= edge.x1 && box.min.z >= edge.z0 && box.max.z <= edge.z1, `${model} at ${at}`);
  }
});

test('BuildStatic_ScaleAsArray_StretchesEachAxis', t => {
  t.after(() => setOrganicAssets(null));
  const cube = new THREE.BoxGeometry(1, 1, 1);
  setOrganicAssets({ parts: { cube: [{ geometry: cube, material: new THREE.MeshLambertMaterial({ name: 'oak' }) }] } });
  const [mesh] = buildStatic([{ model: 'cube', at: [0, 0, 0], scale: [3, 1, 2] }]);
  mesh.geometry.computeBoundingBox();
  const size = mesh.geometry.boundingBox.getSize(new THREE.Vector3());
  assert.deepEqual(size.toArray().map(v => Math.round(v * 100) / 100), [3, 1, 2]);
});

test('BatchModels_PlacementsAndScenery_OneMeshOneMovableObjectEachInPaletteColours', t => {
  t.after(() => setOrganicAssets(null));
  const own = new THREE.MeshLambertMaterial({ name: 'timber', color: '#8a7a68' });
  setOrganicAssets({ parts: { cube: [{ geometry: new THREE.BoxGeometry(1, 1, 1), material: own }] } });
  const [scenery] = buildStatic([{ model: 'cube', at: [0, 0, 9] }]);
  const mesh = batchModels([{ model: 'cube', at: [2, 0, 0] }, { model: 'cube', at: [-2, 0, 1], rotY: 1 }], scenery.geometry);
  assert.ok(mesh.isBatchedMesh);
  assert.equal(mesh.geometry.attributes.position.count, 3 * 24, 'the two placements and the scenery they join, in one draw');
  const moved = new THREE.Matrix4();
  mesh.getMatrixAt(1, moved);
  assert.deepEqual(new THREE.Vector3().setFromMatrixPosition(moved).toArray(), [-2, 0, 1], 'each placement is an object a move can set');
  const colours = mesh.geometry.attributes.color;
  const before = colours.getX(0);
  assert.ok(before > 0, 'painted');
  own.userData.organic.color.setRGB(0.1, 0.1, 0.1);
  recolourOrganic();
  assert.notEqual(colours.getX(0), before, 'repainted with the palettes');
});

test('BatchModels_PlacementShade_ScalesItsColours', t => {
  t.after(() => setOrganicAssets(null));
  setOrganicAssets({ parts: { cube: [{ geometry: new THREE.BoxGeometry(1, 1, 1), material: new THREE.MeshLambertMaterial({ name: 'timber', color: '#8a7a68' }) }] } });
  const mesh = batchModels([{ model: 'cube', at: [0, 0, 0] }, { model: 'cube', at: [2, 0, 0], shade: 1.1 }]);
  const colours = mesh.geometry.attributes.color;
  assert.ok(Math.abs(colours.getX(24) / colours.getX(0) - 1.1) < 1e-6, 'the second cube one step lighter');
});

test('RoofProps_CopingSandboxAndLandingRailing_AreModelsNotBoxes', () => {
  const { pool, eastLawn, breakCorner } = layout.zones;
  assert.deepEqual(scenery.boxes.filter(b => b.material === 'pot_grey' && b.size[1] === 0.14), [], 'pool coping');
  assert.deepEqual(scenery.boxes.filter(b => b.material === 'oak' && within(eastLawn, b.at)), [], 'sandbox rails');
  assert.deepEqual(scenery.boxes.filter(b => b.material === 'metal_dark' && within(breakCorner, b.at)), [], 'break-corner railing');
  assert.ok(scenery.placements.filter(p => p.model === 'coping').length >= (pool.x1 - pool.x0) / 1.5);
});

test('RoofProps_Models_UseNoSaturatedPaints', async () => {
  const SATURATED = ['orange', 'pouf_blue', 'blue', 'bubble_blue'];
  for (const name of ROOF_MODELS) {
    const used = [];
    (await loadModel(name)).traverse(o => { if (o.isMesh) used.push(o.material.name); });
    assert.deepEqual(used.filter(m => SATURATED.includes(m)), [], name);
  }
});

test('RoofProps_EveryModelMaterial_IsKnownToTheMap', async () => {
  const { organicMaterial } = await import('../../src/scene/organic.js');
  for (const name of ROOF_MODELS) {
    (await loadModel(name)).traverse(o => { if (o.isMesh) assert.doesNotThrow(() => organicMaterial(o.material.name, o.material), `${name}: ${o.material.name}`); });
  }
});

test('RoofProps_Swing_LegsAndHangersSeatInsideTheTopBeam', async () => {
  const parts = partsOf(await loadModel('swing'));
  const timber = parts.find(({ material }) => material.name === 'oak').geometry;
  const metal = parts.find(({ material }) => material.name === 'steel').geometry.attributes.position;
  timber.computeBoundingBox();
  const top = timber.boundingBox.max.y;
  const timberPoints = timber.attributes.position;
  const hasPoint = (positions, accept) => Array.from({ length: positions.count }, (_, i) => i)
    .some(i => accept(positions.getX(i), positions.getY(i), positions.getZ(i)));
  const inBeam = y => y > top - 0.13 && y < top - 0.025;
  for (const end of [-1, 1]) {
    for (const side of [-1, 1]) {
      assert.ok(hasPoint(timberPoints, (x, y, z) => end * x > 1.02 && end * x < 1.18
        && inBeam(y) && side * z > 0.025 && side * z < 0.075), 'each leg enters the beam');
    }
    assert.ok(hasPoint(metal, (x, y, z) => Math.abs(x - end * 0.28) < 0.04
      && inBeam(y) && Math.abs(z) > 0.075), 'each chain hanger wraps onto the beam');
  }
});

test('RoofProps_Swing_HasOneNearbyPostLanternInTheSharedRoofLights', () => {
  const { at: [x, , z] } = scenery.placements.find(({ model }) => model === 'swing');
  const lamps = scenery.placements.filter(({ model, at }) => model === 'post_lantern' && Math.hypot(at[0] - x, at[2] - z) < 3);
  assert.equal(lamps.length, 1);
  const { at: [lx, ly, lz] } = lamps[0];
  assert.ok(within(layout.zones.northLawn, lamps[0].at));
  assert.ok(Math.hypot(lx - x, lz - z) > 1.5, 'the post clears the swing footprint');
  assert.equal(scenery.lanterns.filter(({ at }) => at[0] === lx && at[2] === lz && at[1] > ly + 1.9).length, 1);
});

test('RoofProps_Bicycles_StandOnThePaversAndLeanIntoOneRack', async t => {
  const bikes = scenery.placements.filter(({ model }) => model === 'bicycle');
  const rack = scenery.placements.filter(({ model }) => model === 'bike_rack');
  assert.equal(bikes.length, 2);
  assert.equal(rack.length, 1);
  const parking = [...bikes, ...rack];
  const paverTop = scenery.ground.find(({ color, at, size }) => color === LIGHT_PAVERS &&
    Math.abs(at[0] - rack[0].at[0]) < size[0] / 2 && Math.abs(at[2] - rack[0].at[2]) < size[2] / 2);
  for (const { at, model } of parking) {
    assert.ok(within(layout.zones.walkway, at));
    assert.ok(Math.abs(at[1] - (paverTop.at[1] + paverTop.size[1] / 2)) < 1e-6, model);
  }
  assert.deepEqual(roofScenery(layout).placements.filter(({ model }) => model === 'bicycle'), bikes);

  const bicycle = await loadModel('bicycle');
  const bikeParts = partsOf(bicycle);
  const rackParts = partsOf(await loadModel('bike_rack'));
  const frame = bikeParts.find(({ material }) => material.name === 'bike_frame');
  assert.ok(frame);
  const { position } = frame.geometry.attributes;
  const upper = new THREE.Box3(), lower = new THREE.Box3(), vertex = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    vertex.fromBufferAttribute(position, i);
    if (vertex.y > 0.75) upper.expandByPoint(vertex);
    if (vertex.y < 0.4) lower.expandByPoint(vertex);
  }
  assert.ok(upper.getCenter(vertex).z - lower.getCenter(new THREE.Vector3()).z > 0.07, 'frame leans towards the rack');
  assert.ok(Math.abs(new THREE.Box3().setFromObject(bicycle).min.y) < 1e-5, 'tyres reach the floor');
  const frameIndex = bikeParts.slice(0, bikeParts.indexOf(frame)).reduce((count, part) => count + part.geometry.attributes.position.count, 0);
  const bikeSize = bikeParts.reduce((count, part) => count + part.geometry.attributes.position.count, 0);
  const wheels = bikeParts.find(({ material }) => material.name === 'bike_spoke');
  assert.ok(wheels && wheels.geometry.attributes.position.count > 16, 'both wheels have spoke hints');
  const rim = bikeParts.find(({ material }) => material.name === 'metal_grey');
  const rimMesh = new THREE.Mesh(rim.geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, 0, -1));
  for (const axle of [-0.56, 0.56]) {
    ray.ray.origin.set(axle, 0.34, 1);
    assert.equal(ray.intersectObject(rimMesh).length, 0, 'the rim has an open centre');
    ray.ray.origin.x += 0.273;
    assert.ok(ray.intersectObject(rimMesh).length > 0, 'the same ray meets the rim at the edge');
  }

  t.after(() => setOrganicAssets(null));
  setOrganicAssets({ parts: { bicycle: bikeParts, bike_rack: rackParts } });
  const meshes = buildStatic(parking);
  assert.equal(meshes.length, 1);
  const colours = meshes[0].geometry.attributes.color;
  const first = new THREE.Color().fromBufferAttribute(colours, frameIndex);
  const second = new THREE.Color().fromBufferAttribute(colours, frameIndex + bikeSize);
  assert.ok((first.r - first.b) * (second.r - second.b) < 0, 'the frames have visibly different hues');
});
