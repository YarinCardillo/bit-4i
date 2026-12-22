import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../support/office.js';
import { buildTower, towerPlan } from '../../src/viewer/roof-tower.js';
import { exposedBoxFaces } from '../../src/scene/box-faces.js';
import { poolPlan } from '../../src/scene/roof-pool.js';
import { GLASS_THICKNESS } from '../../src/scene/roof-props.js';

const roof = { x0: 0, z0: 0, x1: 70, z1: 60 };
const DECK_TOP = -0.1, BOTTOM = -48;
const SHEET_DEPTH = 40;
const pool = poolPlan({ x0: 44.5, z0: 48.7, x1: 68.5, z1: 60 }, roof, -0.06, GLASS_THICKNESS / 2);
const plan = towerPlan(roof, { deckTop: DECK_TOP, bottom: BOTTOM, recess: pool });
const solids = plan.filter(b => b.kind !== 'fin');
const contains = (b, x, y, z) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1 && z >= b.z0 && z <= b.z1;
const isInside = (x, y, z) => solids.some(b => contains(b, x, y, z));
const depths = [];
for (let y = DECK_TOP - 0.3; y > BOTTOM; y -= 0.7) depths.push(y);

test('TowerPlan_EverySide_HasFacadeFromDeckToBottom', () => {
  for (const y of depths) {
    if (y > pool.floorY) continue; // the pool has a glazed section at the top
    for (let t = 0.02; t < 1; t += 0.07) {
      const x = roof.x0 + t * (roof.x1 - roof.x0), z = roof.z0 + t * (roof.z1 - roof.z0);
      assert.ok(isInside(x, y, roof.z1 - 0.05), `south at x ${x.toFixed(1)}, y ${y.toFixed(1)}`);
      assert.ok(isInside(roof.x0 + 0.05, y, z), `west at z ${z.toFixed(1)}, y ${y.toFixed(1)}`);
      assert.ok(isInside(x, y, roof.z0 + 0.05), `north at x ${x.toFixed(1)}, y ${y.toFixed(1)}`);
      assert.ok(isInside(roof.x1 - 0.05, y, z), `east at z ${z.toFixed(1)}, y ${y.toFixed(1)}`);
    }
  }
});

test('TowerPlan_TopStaysUnderTheDeck', () => {
  assert.ok(plan.every(b => b.y1 <= DECK_TOP), 'nothing stands above the paving');
});

test('TowerPlan_ReachesTheBottom', () => {
  assert.ok(Math.min(...plan.map(b => b.y0)) <= BOTTOM);
});

test('TowerPlan_LowerTiers_StepOutOnTheCameraSides', () => {
  const at = y => solids.filter(b => y >= b.y0 && y <= b.y1);
  const crown = at(DECK_TOP - 3), base = at(BOTTOM + 1);
  const westOf = boxes => Math.min(...boxes.map(b => b.x0)), southOf = boxes => Math.max(...boxes.map(b => b.z1));
  assert.ok(westOf(crown) - westOf(base) >= 1, 'west steps out');
  assert.ok(southOf(base) - southOf(crown) >= 1, 'south steps out');
});

test('TowerPlan_BasinAndGlazedSection_ContainNoTowerGeometryAboveThePoolFloor', () => {
  for (const cut of pool.openings) {
    const intersects = box => box.x1 > cut.x0 && box.x0 < cut.x1 && box.z1 > cut.z0 && box.z0 < cut.z1;
    assert.ok(plan.every(box => box.y1 <= pool.floorY || !intersects(box)));
    assert.ok(isInside((cut.x0 + cut.x1) / 2, pool.liningBaseY - 0.1, (cut.z0 + cut.z1) / 2));
  }
});

test('TowerPlan_GlassSection_OpensThroughTheCapAndExteriorFins', () => {
  const [main, turn] = pool.water;
  for (const y of [DECK_TOP - 0.15, pool.floorY + 0.1]) {
    const capProbe = 0.15;
    for (let x = main.x0 + 0.1; x < main.x1; x += 0.1) {
      assert.ok(!plan.some(b => contains(b, x, y, roof.z1 + capProbe)), `clear south glass sightline at ${x}, ${y}`);
    }
    for (let z = turn.z0 + 0.1; z < main.z1; z += 0.1) {
      assert.ok(!plan.some(b => contains(b, roof.x1 + capProbe, y, z)), `clear east glass sightline at ${z}, ${y}`);
    }
    assert.ok(!plan.some(b => contains(b, roof.x1 + capProbe, y, roof.z1 + capProbe)), 'clear corner');
  }
  assert.ok(isInside(main.x0 - 1, DECK_TOP - 0.15, roof.z1 + 0.15), 'dry section keeps its stone cap');
});

test('TowerPlan_UnderTheBasin_LedgesAndFinsAreWhole', () => {
  const [main] = pool.water;
  assert.ok(isInside((main.x0 + main.x1) / 2, -11.5, roof.z1 + 1), 'the first ledge runs under the roof');
  assert.ok(plan.some(b => b.kind === 'fin' && b.z0 >= roof.z1 && b.x0 > main.x0 && b.x1 < main.x1 && b.y1 > -2), 'the fins resume below the glass section');
});

test('TowerPlan_AtBothWetEdges_StoneSlabStartsAtTheBottomOfTheGlass', () => {
  const [main, turn] = pool.water;
  const southX = (main.x0 + main.x1) / 2;
  const eastZ = (turn.z0 + turn.z1) / 2;
  const halfGlass = GLASS_THICKNESS / 2;
  for (const [x, z] of [[southX, roof.z1 + halfGlass], [roof.x1 + halfGlass, eastZ], [roof.x1 + halfGlass, roof.z1 + halfGlass]]) {
    const stone = plan.find(b => b.kind === 'cap' && b.y1 === pool.floorY && contains(b, x, pool.liningBaseY, z));
    assert.ok(stone, 'stone closes the edge beneath the glass');
    assert.ok(stone.y1 - stone.y0 <= 0.08, 'the stone sill is at most 8 cm tall');
    assert.ok(!plan.some(b => contains(b, x, pool.floorY + 0.01, z)));
  }
});

test('the full one-metre facade band continues under the pool glass', () => {
  const faces = exposedBoxFaces(plan);
  const pieces = plan.map(({ kind }, index) => ({ kind, faces: faces[index] }));
  const { inked } = buildTower(pieces, {}, DECK_TOP, SHEET_DEPTH);
  const { fragmentShader } = inked.material;
  assert.match(fragmentShader, /\bSPANDREL = 1\.0;/);
  assert.match(fragmentShader, /if \(inFloor < SPANDREL\) c = cSpandrel;/,
    'the same band covers the entire top floor, including both pool runs');

  const bandBottom = DECK_TOP - 2;
  let wetPanes = 0;
  for (const { x0, x1, z0, z1 } of pool.openings) {
    const probes = [];
    if (z1 === roof.z1) probes.push([(x0 + x1) / 2, z1]);
    if (x1 === roof.x1) probes.push([x1, (z0 + z1) / 2]);
    for (const [x, z] of probes) {
      assert.ok(isInside(x, bandBottom, z), 'facade supports the band down to its original sill');
      assert.ok(isInside(x, pool.floorY, z), 'the band reaches the bottom of the pool glass');
      wetPanes++;
    }
  }
  assert.equal(wetPanes, 3);
});

test('TowerPlan_Fins_GiveTheFacadeRelief', () => {
  const fins = plan.filter(b => b.kind === 'fin');
  assert.ok(fins.filter(f => f.z1 > roof.z1).length >= 6, 'on the south face');
  assert.ok(fins.filter(f => f.x0 < roof.x0).length >= 6, 'on the west face');
});


test('TowerPlan_NearTheDeck_NoFaceSharesAPlaneWithTheDeckSlabSides', () => {
  const SLAB = 0.8; // the deck slab under the paving (roof-props)
  const nearDeck = plan.filter(b => b.y1 > DECK_TOP - SLAB);
  const onEdge = nearDeck.filter(b => b.x0 === roof.x0 || b.x1 === roof.x1 || b.z0 === roof.z0 || b.z1 === roof.z1);
  assert.deepEqual(onEdge, []);
});
