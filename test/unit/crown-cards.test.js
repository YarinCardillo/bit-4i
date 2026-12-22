import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { crownCardGeometry, crownCards, crownHoles, inCrownHole } from '../../src/scene/crown-cards.js';
import { VIEW_FROM } from '../../src/viewer/camera-rig.js';

const CROWN = { centre: [3, 2.5, -4], radii: [1, 0.9, 1] };
const SEED = 'tree-3-4';

// Screen-plane position of a card: right and up as the camera sees them.
const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), VIEW_FROM).normalize();
const up = new THREE.Vector3().crossVectors(VIEW_FROM, right).normalize();
const onScreen = ({ at }) => {
  const d = new THREE.Vector3(...at).sub(new THREE.Vector3(...CROWN.centre));
  return [d.dot(right), d.dot(up)];
};

test('CrownCards_SameSeed_SameCardsAndOtherSeedDiffers', () => {
  assert.deepEqual(crownCards(CROWN, SEED), crownCards(CROWN, SEED));
  assert.notDeepEqual(crownCards(CROWN, SEED), crownCards(CROWN, 'tree-9-9'));
});

test('CrownCards_PlacementIsIrregularNotAGrid', () => {
  const points = crownCards(CROWN, SEED).map(onScreen);
  assert.ok(points.length >= 100, `${points.length} cards`);
  const nearest = points.map((p, i) => Math.min(...points.filter((_, j) => j !== i).map(q => Math.hypot(p[0] - q[0], p[1] - q[1]))));
  const mean = nearest.reduce((a, b) => a + b) / nearest.length;
  const spread = Math.sqrt(nearest.reduce((a, b) => a + (b - mean) ** 2, 0) / nearest.length);
  assert.ok(spread / mean > 0.5, `nearest-neighbour variation ${spread / mean}`);
});

test('CrownCards_DensityIsUnevenAroundTheCrownWithHoles', () => {
  const sectors = new Array(12).fill(0);
  for (const card of crownCards(CROWN, SEED)) {
    const [x, y] = onScreen(card);
    sectors[Math.floor(((Math.atan2(y, x) + Math.PI) / (2 * Math.PI)) * 12) % 12]++;
  }
  const mean = sectors.reduce((a, b) => a + b) / 12;
  assert.ok(Math.min(...sectors) < 0.6 * mean && Math.max(...sectors) > 1.3 * mean, sectors.join());
});

test('CrownCards_SizesVaryAndLowClumpsComeDownOverTheTopOfTheTrunk', () => {
  const cards = crownCards(CROWN, SEED);
  const widths = new Set(cards.map(card => card.width.toFixed(3)));
  assert.ok(widths.size > 10);
  assert.ok(cards.every(card => card.at[1] >= CROWN.centre[1] - 1.75 * CROWN.radii[1]));
  assert.ok(cards.some(card => card.at[1] < CROWN.centre[1] - 1.2 * CROWN.radii[1]), 'a clump reaches the trunk');
  assert.ok(cards.every(card => Math.hypot(...card.at.map((v, i) => (v - CROWN.centre[i]) / CROWN.radii[i])) < 1.9));
});

test('CrownCards_LightClumpsSitOnTheSideFacingTheLight', () => {
  const cards = crownCards(CROWN, SEED);
  const meanBand = list => list.reduce((sum, card) => sum + card.band, 0) / list.length;
  const lit = cards.filter(card => onScreen(card).reduce((a, b, i) => a + (i ? b : -b), 0) > 0.4);
  const shaded = cards.filter(card => onScreen(card).reduce((a, b, i) => a + (i ? b : -b), 0) < -0.4);
  assert.ok(lit.length > 5 && shaded.length > 5);
  assert.ok(meanBand(lit) - meanBand(shaded) > 0.8, `${meanBand(lit)} vs ${meanBand(shaded)}`);
});

test('CrownCards_FiveToEightDistinctClumpsPerTreeAndTwoToThreePerBush', () => {
  const clumps = cards => new Set(cards.map(card => card.pivot.join())).size;
  for (const seed of ['a', 'b', 'c', 'd', 'e', 'f']) {
    const trees = clumps(crownCards(CROWN, seed));
    assert.ok(trees >= 5 && trees <= 8, `${trees} clumps`);
    const bush = clumps(crownCards(CROWN, seed, { clumps: [2, 3], hasTrunk: false, hasHoles: false }));
    assert.ok(bush >= 2 && bush <= 3, `${bush} bush clumps`);
  }
});

test('CrownCards_HolesOpenTheInsideOfTheCrownAndNoCardCoversThem', () => {
  const holes = crownHoles(CROWN, SEED);
  const mean = (CROWN.radii[0] + CROWN.radii[1] + CROWN.radii[2]) / 3;
  assert.ok(holes.length >= 3);
  assert.ok(holes.every(hole => Math.hypot(hole.x, hole.y) + hole.radius < mean), 'holes lie inside the crown');
  assert.ok(crownCards(CROWN, SEED).every(card => !inCrownHole(holes, CROWN.centre, card.at)));
});

test('CrownCards_NoDetachedLeavesEveryCardHasANeighbour', () => {
  const points = crownCards(CROWN, SEED).map(onScreen);
  const mean = (CROWN.radii[0] + CROWN.radii[1] + CROWN.radii[2]) / 3;
  for (const [i, p] of points.entries()) {
    const near = Math.min(...points.filter((_, j) => j !== i).map(q => Math.hypot(p[0] - q[0], p[1] - q[1])));
    assert.ok(near < 0.3 * mean, `card ${i} stands ${near} from the next`);
  }
});

test('CrownCards_PaletteHasAtLeastFourTonesAndTheEdgeFraysIntoSmallLeaflets', () => {
  const cards = crownCards(CROWN, SEED);
  assert.ok(new Set(cards.map(card => card.band)).size >= 4);
  const mean = (CROWN.radii[0] + CROWN.radii[1] + CROWN.radii[2]) / 3;
  assert.ok(cards.filter(card => card.width < 0.17 * mean).length > cards.length * 0.2);
  assert.ok(cards.some(card => card.width > 0.2 * mean));
});

test('CrownCardGeometry_OneQuadPerCardWithClumpNormalsAndBandRuns', () => {
  const cards = crownCards(CROWN, SEED);
  const { geometry, runs } = crownCardGeometry(cards);
  assert.equal(geometry.attributes.position.count, cards.length * 4);
  assert.equal(geometry.index.count, cards.length * 6);
  assert.equal(runs.reduce((sum, run) => sum + run.count, 0), cards.length * 4);
  assert.deepEqual(runs.map(run => run.name), ['leaf_gap', 'leaf_dark', 'leaf', 'leaf_light', 'leaf_sun']);
  const first = [...cards].sort((a, b) => a.band - b.band)[0];
  const normal = new THREE.Vector3().fromBufferAttribute(geometry.attributes.normal, 0);
  const outward = new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, 0).sub(new THREE.Vector3(...first.pivot));
  assert.ok(normal.dot(outward.normalize()) > 0.99);
});
