// The active clearings from the roof survey each get a piece to stop at: present, inside its patch, clear of
// every walkway and prop, and with the grass masked under it.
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
const { partsOf, setOrganicAssets, footprintOf } = await import('../../src/scene/organic.js');
const { withoutBuriedGreenery } = await import('../../src/scene/roof-footprints.js');
const { surfaceBounds } = await import('../../src/scene/vegetation-footprints.js');
const { createRoof } = await import('../../src/viewer/roof.js');

const scene = new THREE.Scene();
const { blocks } = buildMap(scene, map);
const layout = roofLayout(buildingOutline(solidsOfBlocks(blocks)));
const scenery = roofScenery(layout);
const modelNames = new Set([...scenery.placements.map(p => p.model), ...scenery.chess.map(p => p.model), 'shrine_runes', 'shrine_runes_halo']);
const parts = {};
for (const name of modelNames) {
  const file = readFileSync(modelFile(name));
  parts[name] = partsOf((await new GLTFLoader().parseAsync(Uint8Array.from(file).buffer, '')).scene);
}
setOrganicAssets({ parts });

// The survey's patches: the zone, the centre as metres from its north-west corner, and the size (x by z).
const SITES = {
  kitchenGarden: ['northLawn', 5, 11.5, 3, 2],
  crescentBed: ['northLawn', 20.5, 12.5, 3.4, 1.7],
  readingGazebo: ['northLawn', 34, 13, 3.2, 3.2],
  pearEspalier: ['eastLawn', 3.1, 13, 2.2, 0.65],
  drinkingFountain: ['eastPiazza', 8.1, 14.5, 2.2, 2.2],
  windbreakSeat: ['southGarden', 32, 9.8, 1.3, 2.8],
  pollinatorHotel: ['southGarden', 2.5, 6.6, 1.5, 0.6],
  listeningChair: ['westLawn', 3.5, 36.3, 1.3, 1.4]
};
const patch = ([zone, dx, dz, w, d]) => {
  const { x0, z0 } = layout.zones[zone];
  return new THREE.Box3(new THREE.Vector3(x0 + dx - w / 2, -1, z0 + dz - d / 2), new THREE.Vector3(x0 + dx + w / 2, 5, z0 + dz + d / 2));
};
const overlap = (a, b) => a.max.x > b.min.x && a.min.x < b.max.x && a.max.z > b.min.z && a.min.z < b.max.z;
const contains = (outer, inner) => outer.min.x <= inner.min.x && outer.max.x >= inner.max.x && outer.min.z <= inner.min.z && outer.max.z >= inner.max.z;

const { placements } = withoutBuriedGreenery(scenery);
const props = [...placements, ...scenery.chess].map(p => footprintOf(p)).filter(box => box && box.max.y > LAWN_TOP + 0.05);
const pieceOf = name => scenery.boxes.filter(b => b.piece === name);
const boundsOf = boxes => boxes.reduce((all, b) => all.union(surfaceBounds(b)), new THREE.Box3());

test('RoofClearings_EachPiece_StaysInsideItsPatch', () => {
  assert.deepEqual(new Set(scenery.boxes.flatMap(box => box.piece ? [box.piece] : [])), new Set(Object.keys(SITES)));
  for (const [name, site] of Object.entries(SITES)) {
    const own = pieceOf(name);
    assert.ok(own.length > 0, `${name} has no geometry`);
    assert.ok(contains(patch(site).expandByScalar(0.5), boundsOf(own)), `${name} leaves its patch`);
  }
});

test('RoofClearings_EachPiece_TouchesNoWalkwayStairOrOtherProp', () => {
  const lawnLevel = ({ at, size }) => at[1] + size[1] / 2 > LAWN_TOP + 0.001;
  const paved = scenery.ground.filter(lawnLevel).map(surfaceBounds);
  for (const name of Object.keys(SITES)) {
    const own = pieceOf(name);
    for (const box of own) {
      const bounds = surfaceBounds(box);
      for (const path of paved) assert.ok(!overlap(path, bounds) || contains(path, boundsOf(own)), `${name} straddles paving`);
      for (const prop of props) assert.ok(!overlap(prop, bounds), `${name} overlaps a prop`);
      for (const other of scenery.boxes.filter(b => b.piece !== name)) assert.ok(!overlap(surfaceBounds(other), bounds), `${name} overlaps ${other.piece ?? 'a box'}`);
    }
  }
});

test('RoofClearings_Grass_IsMaskedUnderEveryPiece', () => {
  createRoof({ scene, rig: { camera: new THREE.OrthographicCamera(), viewFrom: new THREE.Vector3(-1, 1, 1) },
    groundColor: hex => hex, mapMaterial: material => material, hasGrass: true }).refresh(blocks);
  const grass = scene.getObjectByName('roof').getObjectByName('grass');
  assert.ok(grass.count > 0);
  const matrix = new THREE.Matrix4(), root = new THREE.Vector3();
  const boxes = scenery.boxes.filter(b => b.piece).map(surfaceBounds);
  for (let i = 0; i < grass.count; i++) {
    grass.getMatrixAt(i, matrix);
    root.setFromMatrixPosition(matrix);
    assert.ok(!boxes.some(b => root.x > b.min.x && root.x < b.max.x && root.z > b.min.z && root.z < b.max.z), `tuft at ${root.x}, ${root.z} grows under a piece`);
  }
});

const piece = name => pieceOf(name);
const raise = box => box.at[1] + box.size[1] / 2 - LAWN_TOP;

test('RoofClearings_Gazebo_HasSeatsInsideAndNoSaturatedRoof', () => {
  const gazebo = piece('readingGazebo');
  assert.ok(gazebo.filter(b => b.role === 'seat').length >= 4, 'a ring of seats');
  assert.ok(!gazebo.some(b => b.material === 'red'), 'no plain red');
  assert.ok(gazebo.some(b => b.role === 'roof'));
  for (const roof of gazebo.filter(b => b.role === 'roof')) assert.ok(!['red', 'orange'].includes(roof.material), 'a muted roof, not a plain paint');
});

test('RoofClearings_Gazebo_HangsALanternThatTheRoofLightsRegister', () => {
  const bounds = boundsOf(piece('readingGazebo'));
  const inside = scenery.lanterns.filter(({ at: [x, y, z] }) => x > bounds.min.x && x < bounds.max.x && z > bounds.min.z && z < bounds.max.z && y > LAWN_TOP + 1.2 && y < bounds.max.y);
  assert.equal(inside.length, 1);
});

test('RoofClearings_Hotel_UsesTheGazebosMutedTerracotta', () => {
  const roofs = piece('pollinatorHotel').filter(b => b.role === 'roof');
  assert.ok(roofs.length > 0);
  for (const roof of roofs) assert.ok(!['red', 'orange'].includes(roof.material), 'a muted roof, not a plain paint');
});

test('RoofClearings_Fountain_IsStoneAndBigWithAWaterBowl', () => {
  const fountain = piece('drinkingFountain'), size = boundsOf(fountain).getSize(new THREE.Vector3());
  assert.ok(Math.min(size.x, size.z) >= 1.8, 'about two metres across');
  assert.ok(!fountain.some(b => b.material === 'white_furn'), 'not sanitary white');
  assert.ok(fountain.filter(b => b.role === 'water').length >= 2, 'two water levels');
});

test('RoofClearings_Chair_HasATallBackAndADistinctSeat', () => {
  const chair = piece('listeningChair');
  const seat = chair.filter(b => b.role === 'seat'), back = chair.filter(b => b.role === 'back');
  assert.ok(seat.length >= 1 && back.length >= 2);
  assert.ok(Math.max(...back.map(raise)) >= 1.1 && Math.max(...seat.map(raise)) < 0.6);
  assert.ok(chair.every(b => b.material !== 'grey'), 'warm stone, not blue-grey');
  assert.ok(new Set(back.map(b => b.at[2].toFixed(2))).size >= 3, 'a back that leans away in steps');
});

test('RoofClearings_KitchenGarden_GrowsLettuceCabbageStakedTomatoesAndACan', () => {
  const garden = piece('kitchenGarden');
  const count = role => garden.filter(b => b.role === role).length;
  assert.ok(count('lettuce') >= 3, 'three heads of lettuce');
  assert.ok(count('cabbage') >= 2, 'two cabbages');
  assert.ok(count('tomato') >= 3, 'three staked tomato plants');
  assert.ok(garden.filter(b => b.role === 'fruit' && b.material === 'red').length >= 6, 'red fruit on the stakes');
  assert.equal(count('can'), 1, 'one watering can');
  assert.ok(Math.max(...garden.filter(b => b.role === 'tomato').map(raise)) >= 0.6, 'tall stakes');
  const sizes = garden.filter(b => b.role === 'lettuce').map(b => b.size[0].toFixed(2));
  assert.ok(new Set(sizes).size >= 3, 'heads of different sizes');
});

test('RoofClearings_KitchenGarden_TomatoStakesLeanAndNoRowIsLevel', () => {
  const stakes = piece('kitchenGarden').filter(b => b.role === 'tomato');
  const heads = piece('kitchenGarden').filter(b => b.role === 'lettuce');
  const feet = piece('kitchenGarden').filter(b => b.role === 'stake');
  assert.ok(feet.length >= stakes.length, 'a stake in segments');
  const leans = stakes.map(top => Math.min(...feet.map(foot => Math.hypot(foot.at[0] - top.at[0], foot.at[2] - top.at[2]))));
  assert.ok(leans.every(l => l > 0.015) && new Set(leans.map(l => l.toFixed(2))).size >= 2, 'each stake leans by its own amount');
  const gaps = heads.slice(1).map((b, i) => Math.hypot(b.at[0] - heads[i].at[0], b.at[2] - heads[i].at[2]));
  assert.ok(Math.max(...gaps) - Math.min(...gaps) > 0.08, 'uneven spacing');
});
