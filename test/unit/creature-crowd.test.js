import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

// The figure's materials draw their textures on import. Only canvas dimensions matter here.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { createGermoglio } = await import('../../src/scene/germoglio.js');
const { createCrowd } = await import('../../src/viewer/creature-crowd.js');

const drawn = scene => { const meshes = []; scene.traverseVisible(o => { if (o.isMesh) meshes.push(o); }); return meshes; };
const instanceAt = (mesh, i) => {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(i, matrix);
  return new THREE.Vector3().setFromMatrixPosition(matrix);
};
const colourAt = (mesh, i) => {
  const colour = new THREE.Color();
  mesh.getColorAt(i, colour);
  return colour.getHexString();
};

function figures(count, colours) {
  return Array.from({ length: count }, (_, i) => createGermoglio({ species: 'cat', colour: colours[i % colours.length], accessory: 'cap' }));
}

test('Crowd_ManyFigures_DrawsStayConstant', () => {
  const scene = new THREE.Scene();
  const crowd = createCrowd(scene);
  const meshesOf = n => { const list = figures(n, ['#ff7a66', '#5fc4ff']); list.forEach(f => crowd.add(f.root)); crowd.sync(); return drawn(scene).length; };
  const few = meshesOf(1);
  const many = meshesOf(30);
  assert.ok(few > 0 && few <= 12, `${few} draws for one figure`);
  assert.equal(many, few);
});

test('Crowd_AddedFigure_OriginalMeshesAreHiddenAndInstancesFollowIt', () => {
  const scene = new THREE.Scene();
  const crowd = createCrowd(scene);
  const [figure] = figures(1, ['#ff7a66']);
  crowd.add(figure.root);
  figure.root.position.set(3, 0, 2);
  crowd.sync();
  figure.root.traverse(o => { if (o.isMesh) assert.equal(o.visible, false); });
  const bodies = drawn(scene).filter(m => m.isInstancedMesh);
  const xs = bodies.flatMap(m => Array.from({ length: m.count }, (_, i) => instanceAt(m, i).x));
  assert.ok(xs.length > 10 && xs.every(x => Math.abs(x - 3) < 1));
});

test('Crowd_ArmRotation_MovesItsInstance', () => {
  const scene = new THREE.Scene();
  const crowd = createCrowd(scene);
  const [figure] = figures(1, ['#ff7a66']);
  crowd.add(figure.root);
  const snapshot = () => drawn(scene).flatMap(m => Array.from({ length: m.count }, (_, i) => instanceAt(m, i).toArray().join()));
  crowd.sync();
  const before = snapshot();
  figure.arms[0].rotation.x = -1;
  crowd.touch(figure.root);
  crowd.sync();
  assert.notDeepEqual(snapshot(), before);
});

test('Crowd_AFigureThatDidNotMove_IsNotCopiedAgain', () => {
  const scene = new THREE.Scene();
  const crowd = createCrowd(scene);
  const [still, walker] = figures(2, ['#ff7a66', '#5fc4ff']);
  crowd.add(still.root);
  crowd.add(walker.root);
  crowd.sync();
  const versions = () => drawn(scene).filter(m => m.isInstancedMesh).map(m => m.instanceMatrix.version);
  const first = versions();
  crowd.sync();
  assert.deepEqual(versions(), first, 'nothing moved');
  walker.root.position.x = 2;
  crowd.sync();
  assert.ok(versions().every((version, i) => version > first[i]), 'one moved, the parts they share are copied');
});

test('Crowd_PerFigureColour_StaysPerInstance_AndRemoveFreesTheInstances', () => {
  const scene = new THREE.Scene();
  const crowd = createCrowd(scene);
  const [a, b] = figures(2, ['#ff7a66', '#5fc4ff']);
  crowd.add(a.root); crowd.add(b.root);
  crowd.sync();
  const colours = new Set();
  for (const m of drawn(scene)) for (let i = 0; i < m.count; i++) colours.add(colourAt(m, i));
  assert.ok(colours.has(new THREE.Color('#ff7a66').getHexString()) && colours.has(new THREE.Color('#5fc4ff').getHexString()));
  crowd.remove(a.root); crowd.remove(b.root);
  crowd.sync();
  assert.equal(drawn(scene).length, 0);
});

// Per-agent behaviours that read the figure: each is checked through the crowd, the way the game scene drives it.
const { creatureFigure } = await import('../../src/viewer/game-creatures.js');
const instances = scene => drawn(scene).filter(m => m.isInstancedMesh).reduce((sum, m) => sum + m.count, 0);
const partCount = figure => { let n = 0; figure.traverse(o => { if (o.isMesh) n++; }); return n; };
const dressed = { agentId: 'a', crowned: true, equippedBySlot: { form: 'golden', head: 'stripedBeanie', effect: 'emberMotes' } };

test('Crowd_WalkAndSit_PositionAndHeadingMoveEveryInstance', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const figure = creatureFigure(dressed);
  crowd.add(figure);
  figure.position.set(1, 0, 1);
  figure.rotation.y = 0;
  crowd.sync();
  const forward = drawn(scene).flatMap(m => Array.from({ length: m.count }, (_, i) => instanceAt(m, i).toArray().join()));
  figure.position.set(4, 0, -2);
  figure.rotation.y = Math.PI / 2;
  crowd.sync();
  const turned = drawn(scene).flatMap(m => Array.from({ length: m.count }, (_, i) => instanceAt(m, i)));
  assert.equal(turned.length, forward.length);
  assert.ok(turned.every(p => Math.abs(p.x - 4) < 1.2 && Math.abs(p.z + 2) < 1.2));
});

test('Crowd_Shrug_ArmInstanceMovesAndReturnsWhenTheArmIsReset', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const figure = creatureFigure(dressed);
  crowd.add(figure);
  const snapshot = () => drawn(scene).flatMap(m => Array.from({ length: m.count }, (_, i) => instanceAt(m, i).toArray().join())).join(';');
  crowd.sync();
  const down = snapshot();
  figure.userData.arms.forEach(arm => { arm.rotation.x = -.8; });
  crowd.touch(figure);
  crowd.sync();
  assert.notEqual(snapshot(), down);
  figure.userData.arms.forEach(arm => { arm.rotation.x = 0; });
  crowd.touch(figure);
  crowd.sync();
  assert.equal(snapshot(), down);
});

test('Crowd_Cosmetics_BeanieCrownAndMotesAreDrawnAndKeepTheirNamedRigParts', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const figure = creatureFigure(dressed);
  const plain = creatureFigure({ agentId: 'b', equippedBySlot: {} });
  crowd.add(figure);
  crowd.sync();
  assert.equal(instances(scene), partCount(figure));
  assert.ok(partCount(figure) > partCount(plain));
  for (const name of ['crown', 'stripedBeanie']) assert.equal(figure.getObjectByName(name).visible, false);
  const [crown, beanie] = ['crown', 'stripedBeanie'].map(name => figure.getObjectByName(name).getWorldPosition(new THREE.Vector3()).y);
  assert.ok(crown > beanie);
});

test('Crowd_CosmeticChange_RemovingTheOldFigureAndAddingANewOneReplacesItsParts', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const old = creatureFigure(dressed), fresh = creatureFigure({ agentId: 'a', equippedBySlot: {} });
  crowd.add(old);
  crowd.sync();
  crowd.remove(old);
  crowd.add(fresh);
  crowd.sync();
  assert.equal(instances(scene), partCount(fresh));
});

test('Crowd_AgentLeaves_OnlyItsInstancesGoAndTheOthersKeepTheirColour', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const [a, b] = [creatureFigure({ agentId: 'a', equippedBySlot: { form: 'coral' } }), creatureFigure({ agentId: 'b', equippedBySlot: { form: 'ink' } })];
  crowd.add(a); crowd.add(b);
  crowd.sync();
  crowd.remove(a);
  a.userData.dispose();
  crowd.sync();
  assert.equal(instances(scene), partCount(b));
  const colours = new Set(drawn(scene).flatMap(m => Array.from({ length: m.count }, (_, i) => colourAt(m, i))));
  assert.ok(colours.has(new THREE.Color(b.userData.color).getHexString()));
  assert.ok(!colours.has(new THREE.Color(a.userData.color).getHexString()));
});

test('Crowd_GrowingCrowd_KeepsEarlierFiguresWhenTheInstanceBuffersGrow', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const first = creatureFigure(dressed);
  first.position.set(5, 0, 0);
  crowd.add(first);
  crowd.sync();
  const many = Array.from({ length: 30 }, (_, i) => creatureFigure({ agentId: 'm' + i, equippedBySlot: {} }));
  many.forEach(f => crowd.add(f));
  crowd.sync();
  assert.equal(instances(scene), partCount(first) + 30 * partCount(many[0]));
  assert.ok(drawn(scene).some(m => Array.from({ length: m.count }, (_, i) => instanceAt(m, i).x).some(x => Math.abs(x - 5) < 1)));
});

test('Crowd_Shadows_CastingAndReceivingFlagsFollowTheFigureParts', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const figure = creatureFigure(dressed);
  crowd.add(figure);
  crowd.sync();
  const flags = new Set(), seen = new Set();
  figure.traverse(o => { if (o.isMesh) flags.add(o.castShadow + '|' + o.receiveShadow); });
  for (const m of drawn(scene)) seen.add(m.castShadow + '|' + m.receiveShadow);
  assert.deepEqual([...seen].sort(), [...flags].sort());
});

test('Crowd_RigsStayInTheirScene_HiddenMeshesDoNotReachTheOutlineNormalsPass', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const figure = creatureFigure(dressed);
  scene.add(figure);
  crowd.add(figure);
  crowd.sync();
  assert.equal(scene.getObjectByName('agent:a'), figure);
  const visibleRigMeshes = [];
  scene.traverseVisible(o => { if (o.isMesh && !o.isInstancedMesh) visibleRigMeshes.push(o); });
  assert.equal(visibleRigMeshes.length, 0);
});

test('Crowd_CoveredFigure_ASilhouetteIsDrawnOverWhatHidesItAndGoesWhenItIsSeenAgain', () => {
  const scene = new THREE.Scene(), crowd = createCrowd(scene);
  const figure = creatureFigure(dressed);
  crowd.add(figure);
  crowd.sync();
  const plain = instances(scene);
  figure.userData.isCovered = true;
  crowd.sync();
  const silhouettes = drawn(scene).filter(m => m.material.depthFunc === THREE.GreaterDepth);
  assert.equal(silhouettes.reduce((sum, m) => sum + m.count, 0), partCount(figure));
  // In the figure's own colours, so it reads as that agent seen through whoever hides it.
  const coloursOf = meshes => meshes.flatMap(m => Array.from({ length: m.count }, (_, i) => m.instanceColor ? colourAt(m, i) : null)).sort();
  assert.deepEqual(coloursOf(silhouettes), coloursOf(drawn(scene).filter(m => !silhouettes.includes(m))));
  // Before the agents, so an agent never tints itself.
  assert.ok(silhouettes.every(m => !m.material.depthWrite && !m.castShadow && drawn(scene).every(o => silhouettes.includes(o) || o.renderOrder > m.renderOrder)));
  figure.userData.isCovered = false;
  crowd.sync();
  assert.equal(instances(scene), plain);
});
