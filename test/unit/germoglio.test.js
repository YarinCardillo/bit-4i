import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { ACCESSORIES, COLOURS, SPECIES } from '../../src/shared/agent-look.js';
import { gaitOf } from '../../src/shared/agent-gait.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { createGermoglio, liveFigures, SEAT_RISE, HIP_Y } = await import('../../src/scene/germoglio.js');
const { drawFace, installFaces } = await import('../../src/scene/germoglio-face.js');
const { addProps, applyPose } = await import('../../src/viewer/agent-poses.js');
const { createFigureBatch } = await import('../../src/scene/figure-batch.js');

const TABLE_TOP = 0.58, SEAT_LIFT = 0.19; // as agent-poses.js and agents.js have them
const standing = (figure, extra = {}) => ({ activity: 'idle', time: 0, cycle: 0, gait: gaitOf({ id: 'a', look: { species: figure.species } }).walk,
  isMoving: false, isSeated: false, lookYaw: null, ...extra });
const paw = (figure, i) => { figure.root.updateWorldMatrix(true, true); return figure.arms[i].children.at(-1).getWorldPosition(new THREE.Vector3()); };

test('Germoglio_EverySpeciesColourAndAccessory_KeepsTheLookAndTheJoints', () => {
  for (const species of SPECIES) for (const accessory of ACCESSORIES) {
    const figure = createGermoglio({ species, colour: COLOURS[1], accessory });
    assert.equal(figure.species, species);
    assert.equal(figure.mats.body.color.getHexString(), COLOURS[1].slice(1));
    for (const name of ['torso', 'head', 'arm_l', 'arm_r', 'leg_l', 'leg_r']) assert.ok(figure.root.getObjectByName(name), name);
    assert.equal(Boolean(figure.tail), species === 'cat');
    const bounds = new THREE.Box3().setFromObject(figure.root);
    assert.ok(bounds.min.y > -0.02 && bounds.max.y > 1 && bounds.max.y < 1.5, `${species} ${bounds.min.y} ${bounds.max.y}`);
    figure.dispose();
  }
  assert.equal(liveFigures.size, 0);
});

test('Germoglio_TypingAtADesk_KeepsBothHandsAboveIt', () => {
  const figure = createGermoglio({ species: 'cat' }), props = addProps(figure);
  figure.root.position.y = SEAT_LIFT;
  for (const time of [0, 0.1, 0.2, 0.3]) {
    applyPose(figure, props, standing(figure, { activity: 'code', isSeated: true, time }));
    for (const i of [0, 1]) assert.ok(paw(figure, i).y > SEAT_LIFT + TABLE_TOP + 0.05, `hand ${i} at ${paw(figure, i).y}`);
  }
  assert.ok(Math.abs(figure.legs[0].position.y - HIP_Y - SEAT_RISE) < 1e-9);
  figure.dispose();
});

test('Germoglio_Walking_StepsWithLegsAgainstEachOtherAndEarsAndTailFollow', () => {
  const figure = createGermoglio({ species: 'cat' }), props = addProps(figure);
  applyPose(figure, props, standing(figure));
  const tailAtRest = figure.tail.rotation.x;
  applyPose(figure, props, standing(figure, { activity: 'walk', isMoving: true, cycle: 0.25, time: 1, dt: 1 / 12 }));
  assert.ok(figure.legs[0].rotation.x * figure.legs[1].rotation.x < 0);
  applyPose(figure, props, standing(figure, { activity: 'walk', isMoving: true, cycle: 0.5, time: 1.1, dt: 1 / 12 }));
  assert.notEqual(figure.tail.rotation.x, tailAtRest);
  figure.dispose();
});

test('Germoglio_Turn_WindsUpTheOtherWayThenArrives', () => {
  const figure = createGermoglio({ species: 'bear' }), props = addProps(figure);
  applyPose(figure, props, standing(figure));
  figure.root.rotation.y = 1.5;
  const bodyYaw = () => figure.root.rotation.y + figure.spin.rotation.y;
  const seen = [];
  for (let i = 1; i <= 36; i++) {
    applyPose(figure, props, standing(figure, { time: i / 12, dt: 1 / 12 }));
    seen.push(bodyYaw());
  }
  assert.ok(seen[0] < 0, `anticipates: ${seen[0]}`);
  assert.ok(Math.abs(seen.at(-1) - 1.5) < 0.02, `arrives: ${seen.at(-1)}`);
  applyPose(figure, props, standing(figure));
  assert.equal(figure.spin.rotation.y, 0, 'without time passing there is no lag');
  figure.dispose();
});

test('Germoglio_Idle_GlancesAndBlinksWithoutRepeating_AndHoldsStillAtTimeZero', () => {
  const figure = createGermoglio({ species: 'frog' }), props = addProps(figure);
  const seen = Array.from({ length: 600 }, (_, i) => {
    applyPose(figure, props, standing(figure, { time: (i + 1) / 10 }));
    return `${figure.head.rotation.y}:${figure.face.expr}`;
  });
  assert.ok(new Set(seen.map(state => state.split(':')[1])).has('blink'));
  for (const period of [19, 30, 60, 100, 190]) assert.notDeepEqual(seen.slice(0, 200), seen.slice(period, period + 200), `repeats every ${period / 10} s`);
  applyPose(figure, props, standing(figure));
  assert.deepEqual([figure.head.rotation.y, figure.face.expr], [0, 'open']);
  figure.dispose();
});

// What drawFace paints, as rectangles by colour.
function paint(expr, s) {
  const rects = [];
  drawFace({ fillStyle: '', fillRect(x, y, w, h) { rects.push({ colour: this.fillStyle, x, y, w, h }); }, clearRect() {} }, expr, s);
  return rects;
}

test('Face_EveryExpression_KeepsTwoOpenCapsuleEyesAndNoMouthOrCheeks', () => {
  for (const s of [1, 2, 4]) for (const expr of ['open', 'happy', 'left', 'right', 'up', 'down']) {
    const ink = paint(expr, s).filter(({ colour }) => colour === '#33202e');
    assert.equal(ink.length, 2, `${expr} at ${s}: only the eyes are inked`);
    assert.deepEqual([ink[0].w, ink[0].h], [ink[1].w, ink[1].h], `${expr} at ${s}: both eyes are the same size`);
    assert.deepEqual([ink[0].w, ink[0].h], [s, Math.round(1.5 * s)], `${expr} at ${s}: a capsule 2 wide to 3 tall`);
    assert.ok(paint(expr, s).every(({ colour }) => ['#33202e', '#fff3df'].includes(colour)), `${expr} at ${s}: ink and one warm white only`);
  }
});

test('Face_Blink_IsAShortCloseNotASmile', () => {
  const eyes = paint('blink', 2).filter(({ colour }) => colour === '#33202e');
  assert.deepEqual(eyes.map(({ w, h }) => [w, h]), [[2, 1], [2, 1]]);
});

test('Face_EachOpenEye_HasOneCatchlightWhereThereArePixelsForIt', () => {
  assert.equal(paint('open', 1).filter(({ colour }) => colour === '#fff3df').length, 0);
  for (const s of [2, 4]) assert.equal(paint('open', s).filter(({ colour }) => colour === '#fff3df').length, 2, `${s}`);
});

test('Faces_OfAWholeCrowd_AreOneMesh', () => {
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-5, 5, 5, -5);
  camera.position.set(0, 0.8, 10);
  camera.updateMatrixWorld();
  const canvas = { getContext: () => ({ save() {}, restore() {}, translate() {}, fillRect() {}, clearRect() {} }) };
  const faces = installFaces(scene, () => ({ density: 24, night: 0 }), () => canvas);
  const batch = createFigureBatch(scene);
  const figures = Array.from({ length: 20 }, () => createGermoglio({}));
  for (const figure of figures) { scene.add(figure.root); batch.add(figure); }
  batch.flush();
  const draw = () => { scene.updateMatrixWorld(); scene.onBeforeRender(null, scene, camera, null); return faces.geometry.drawRange.count / 6; };
  assert.equal(draw(), 40, 'two eyes each');
  figures[0].root.visible = false;
  assert.equal(draw(), 38);
  for (const figure of figures) { batch.remove(figure); figure.dispose(); }
  assert.equal(draw(), 0);
});

test('Faces_NothingMoved_AreNotWorkedOutAgain', () => {
  const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera(-5, 5, 5, -5);
  camera.position.set(0, 0.8, 10);
  const faces = installFaces(scene, () => ({ density: 24, night: 0 }), () => ({ getContext: () => ({ save() {}, restore() {}, translate() {}, fillRect() {}, clearRect() {} }) }));
  const figure = createGermoglio({}), { surface } = figure.eyes;
  let reads = 0;
  figure.eyes = { ...figure.eyes };
  Object.defineProperty(figure.eyes, 'surface', { get() { reads++; return surface; } });
  scene.add(figure.root);
  const work = () => {
    reads = 0;
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    scene.onBeforeRender(null, scene, camera, null);
    assert.equal(faces.geometry.drawRange.count, camera.position.x > 50 ? 0 : 12, 'two eyes, or none out of view');
    return reads;
  };
  assert.ok(work() > 0);
  assert.equal(work(), 0, 'the second pass of a frame');
  figure.head.rotation.y = 0.3;
  assert.ok(work() > 0, 'the head turned');
  figure.face.expr = 'blink';
  assert.ok(work() > 0, 'a blink');
  camera.position.x = 1; // 24 whole pixels
  assert.equal(work(), 0, 'a pan by whole pixels takes the face along');
  camera.position.x = 1.02;
  assert.ok(work() > 0, 'the camera moved by part of a pixel');
  camera.position.x = 100;
  assert.equal(work(), 0, 'out of view');
  figure.dispose();
});

test('Faces_HighDensityScreen_KeepTheirSizeOnTheHead', () => {
  const widthAt = density => {
    const scene = new THREE.Scene(), camera = new THREE.OrthographicCamera();
    camera.position.set(0, 0, 10);
    const figure = createGermoglio({ species: 'cat', colour: COLOURS[0], accessory: 'none' });
    scene.add(figure.root);
    scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const mesh = installFaces(scene, () => ({ density, night: 0 }), () => ({ getContext: () => ({ fillRect() {}, clearRect() {}, save() {}, restore() {}, translate() {} }) }));
    scene.onBeforeRender(null, scene, camera, null);
    const positions = mesh.geometry.getAttribute('position');
    figure.dispose();
    return positions.getX(1) - positions.getX(0);
  };
  const desktop = widthAt(64); // the closest zoom on a plain desktop screen; Retina renders 128, a phone 144
  for (const density of [128, 144]) assert.ok(Math.abs(widthAt(density) - desktop) < 0.1, `${density}: ${widthAt(density)} against ${desktop}`);
});
