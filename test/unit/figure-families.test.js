import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FAMILIES, VARIANTS } from '../../src/shared/agent-look.js';

// The figure's materials draw their textures on import. Only canvas dimensions matter here.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { creatureFigure, animate } = await import('../../src/viewer/game-creatures.js');
const { createCrowd } = await import('../../src/viewer/creature-crowd.js');
const { liveFigures } = await import('../../src/scene/germoglio.js');

const MOST_EXTRA_DRAWS = 6; // what one of each family adds to the four species: their own shapes, before the shared ones
const HATS = [undefined, 'paperPartyHat', 'stripedBeanie', 'unicornHorn'];
const build = (family, species, head, agentId = 'p') => creatureFigure({ agentId, equippedBySlot: { head }, crowned: false, model: { family, species } });
const drawn = scene => { const meshes = []; scene.traverseVisible(o => { if (o.isMesh) meshes.push(o); }); return meshes; };
const bounds = figure => { figure.updateMatrixWorld(true); return new THREE.Box3().setFromObject(figure); };

for (const family of FAMILIES) for (const species of VARIANTS[family]) {
  test(`CreatureFigure_${family}${species}_StandsOnTheFloorAndWalksThroughTheCrowd`, () => {
    const figure = build(family, species);
    assert.equal(figure.userData.agent.family, family);
    assert.ok(liveFigures.has(figure.userData.agent), 'the face layer draws its eyes');
    for (const key of ['head', 'arms', 'legs', 'agent', 'dispose']) assert.ok(figure.userData[key], key);
    animate(figure, { seconds: 1, isMoving: false, dt: 0 });
    const idle = bounds(figure);
    assert.ok(Math.abs(idle.min.y) < 0.06, `feet at ${idle.min.y}`);
    assert.ok(figure.userData.speechHeight > idle.max.y);
    for (let step = 0; step < 8; step++) animate(figure, { seconds: 1 + step * 0.1, isMoving: true, dt: 0.05 });
    const walking = bounds(figure);
    assert.ok(Number.isFinite(walking.min.y) && Math.abs(walking.min.y) < 0.2, `walking feet at ${walking.min.y}`);
    const scene = new THREE.Scene(), crowd = createCrowd(scene);
    crowd.add(figure);
    crowd.sync();
    assert.ok(drawn(scene).length > 0 && drawn(scene).every(mesh => mesh.isInstancedMesh));
    figure.userData.dispose();
    assert.ok(!liveFigures.has(figure.userData.agent));
  });

  test(`CreatureFigure_${family}${species}_WearsEveryHeadCosmeticWhereItsOwnHatSitsAndTakesItOffToo`, () => {
    const own = build(family, species).userData.agent;
    assert.ok(own.underHat.every(part => part.parent), `${family} ${species} shows its own hat or antenna`);
    assert.equal(own.hatAt.length() > 0, true, 'a place for a worn hat');
    for (const hat of HATS.slice(1)) {
      const figure = build(family, species, hat);
      const worn = figure.getObjectByName(hat);
      assert.ok(worn, hat);
      // What grows on top of the head (antenna, nub, hat) gives way: the cosmetic takes its place.
      assert.deepEqual(figure.userData.agent.underHat.filter(part => part.parent), [], `${hat} on ${family}`);
      figure.updateMatrixWorld(true);
      const head = new THREE.Box3().setFromObject(figure.userData.head.children[0]);
      const at = new THREE.Box3().setFromObject(worn);
      assert.ok(at.min.y >= head.max.y - 0.1, `${hat} sits on the ${family} head`);
      const { hatAt } = figure.userData.agent, wornAt = figure.userData.head.worldToLocal(at.getCenter(new THREE.Vector3()));
      assert.ok(Math.abs(wornAt.z - hatAt.z) < 0.2 && Math.abs(wornAt.x - hatAt.x) < 0.2, `${hat} is at the family's hat place`);
      figure.userData.dispose();
    }
    own.dispose();
  });
}

for (const species of VARIANTS.cappelli) {
  test(`Cappelli_${species}_HasItsOwnHatUntilACosmeticReplacesItAndTakingItOffBringsItBack`, () => {
    const meshesOf = figure => { let count = 0; figure.traverse(o => { if (o.isMesh) count++; }); return count; };
    const bare = build('cappelli', species);
    const bareCount = meshesOf(bare);
    assert.ok(bare.userData.agent.underHat.length >= 2, 'the hat is made of several parts');
    for (const hat of HATS.slice(1)) {
      const worn = build('cappelli', species, hat);
      assert.ok(bare.userData.agent.underHat.every(part => part.parent) && worn.userData.agent.underHat.every(part => !part.parent), hat);
      assert.ok(worn.getObjectByName(hat), hat);
      worn.userData.dispose();
    }
    const again = build('cappelli', species, undefined);
    assert.equal(meshesOf(again), bareCount);
    bare.userData.dispose();
    again.userData.dispose();
  });
}

test('CreatureFigure_NoModel_IsTheCatGermoglio', () => {
  const figure = creatureFigure({ agentId: 'p', equippedBySlot: {}, crowned: false });
  assert.equal(figure.userData.agent.torso.position.y, 0.14);
  assert.equal(figure.userData.color, '#ff7a66');
});

test('Germogli_EachSpecies_HasItsOwnColourAndItsOwnSproutOnItsHead', () => {
  const agents = VARIANTS.germoglio.map(species => build('germoglio', species).userData.agent);
  assert.equal(new Set(agents.map(agent => agent.nameColour)).size, VARIANTS.germoglio.length);
  for (const agent of agents) {
    assert.ok(agent.head.getObjectByName('sprout'), agent.species);
    agent.dispose();
  }
});

test('Headwear_EveryItemTheCrownAndTheMotes_AreShadedLikeTheFigure', () => {
  for (const head of HATS) {
    const figure = creatureFigure({ agentId: 'p', equippedBySlot: { head, effect: 'emberMotes' }, crowned: true });
    figure.traverse(mesh => assert.ok(!mesh.isMesh || mesh.material.isMeshToonMaterial, `${head}: ${mesh.name}`));
    figure.userData.dispose();
  }
});

test('Crown_OverAnyHeadwear_FloatsClearAndTakesNothingOffTheHead', () => {
  for (const family of FAMILIES) for (const species of VARIANTS[family]) for (const head of HATS) {
    const [bare, champion] = [false, true].map(crowned => creatureFigure({ agentId: 'p', equippedBySlot: { head }, crowned, model: { family, species } }).userData.agent);
    const crown = champion.root.getObjectByName('crown');
    for (const agent of [bare, champion]) agent.root.updateMatrixWorld(true);
    const [top, bottom] = [new THREE.Box3().setFromObject(bare.head, true).max.y, new THREE.Box3().setFromObject(crown, true).min.y];
    assert.ok(bottom - top > 0.25 && bottom - top < 0.4, `${species} in ${head}: ${bottom - top} over the head`);
    if (!head) for (const part of champion.underHat) assert.equal(part.parent, champion.head, `${species} keeps what is on its head`);
    for (const agent of [bare, champion]) agent.dispose();
  }
});

test('Crown_HeadDownAsleep_StaysLevelAndAboveTheHead', () => {
  const figure = creatureFigure({ agentId: 'p', equippedBySlot: {}, crowned: true });
  figure.position.set(3, 0, 2);
  figure.rotation.y = 1;
  for (let i = 0; i < 40; i++) animate(figure, { seconds: i / 12, isMoving: false, dt: i ? 1 / 12 : 0, activity: 'sleep' });
  figure.updateMatrixWorld(true);
  const crown = figure.getObjectByName('crown'), { head } = figure.userData.agent;
  assert.ok(Math.abs(head.rotation.x) > 0.3, 'the head hangs');
  assert.ok(new THREE.Vector3(0, 1, 0).transformDirection(crown.matrixWorld).y > 0.999, 'level');
  assert.ok(new THREE.Box3().setFromObject(crown, true).min.y > new THREE.Box3().setFromObject(head, true).max.y, 'above');
  figure.userData.dispose();
});

test('CreatureFigure_FormWorn_ColoursTheFamilyAndItsNameTag', () => {
  for (const family of FAMILIES.slice(1)) {
    const figure = creatureFigure({ agentId: 'p', equippedBySlot: { form: 'coral' }, crowned: false, model: { family, species: VARIANTS[family][0] } });
    assert.equal(figure.userData.color, '#ff7a66', family);
  }
});

// A model's draws do not grow with the number of figures wearing it, and one figure of each family stays close to
// the Germogli's own species: the shapes are shared.
for (const family of FAMILIES) {
  test(`Crowd_ManyFiguresOfOneModel_${family}DrawsStayConstant`, () => {
    const draws = count => {
      const scene = new THREE.Scene(), crowd = createCrowd(scene);
      for (let i = 0; i < count; i++) crowd.add(build(family, VARIANTS[family][1], undefined, 'm' + i));
      crowd.sync();
      return drawn(scene).length;
    };
    assert.equal(draws(30), draws(1));
  });
}

test('Crowd_OneOfEachFamily_AddsAtMostSixDrawsToFourGermogli', () => {
  const draws = list => {
    const scene = new THREE.Scene(), crowd = createCrowd(scene);
    for (const [family, species] of list) crowd.add(build(family, species));
    crowd.sync();
    return drawn(scene).length;
  };
  const germogli = draws(VARIANTS.germoglio.map(species => ['germoglio', species]));
  const mixed = draws(FAMILIES.map(family => [family, VARIANTS[family][0]]));
  assert.ok(mixed - germogli <= MOST_EXTRA_DRAWS, `${mixed} against ${germogli}`);
});

for (const species of VARIANTS.lumi) {
  test(`Lumi_${species}_HasAHelmetThatIsNotWhiteAndNoVisor`, () => {
    const { mats } = build('lumi', species).userData.agent;
    assert.notEqual(mats.body.color.getHexString(), 'ffffff', 'helmet has some colour');
    assert.equal(mats.visor, undefined, 'the eyes sit on the helmet itself');
  });
}
