import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { FAMILIES, VARIANTS } from '../../src/shared/agent-look.js';
import { gaitOf } from '../../src/shared/agent-gait.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {}, clearRect() {}, save() {}, restore() {}, translate() {} }) }) };
const { creatureFigure, animate } = await import('../../src/viewer/game-creatures.js');
const { installFaces } = await import('../../src/scene/germoglio-face.js');
const { applyPose } = await import('../../src/viewer/agent-poses.js');
const { drawFeature } = await import('../../src/scene/figure-eyes.js');

const DENSITIES = [24, 48, 64];
const HEADINGS = Array.from({ length: 24 }, (_, i) => i * 15);
const ELEVATIONS = [0.5, 0.73]; // radians: the viewer's camera is at 0.73
const SEAT_LIFT = 0.19, UNIT = 1 / 12; // a unit of an eye: 4 pixels at 48 px/m
const EYE_UNITS = { macchinette: [2, 2], lumi: [1, 2], cappelli: [1, 2], germoglio: [1, 2] };
const EDGE_TOLERANCE = 0.75; // px: the pixel snap moves an eye by half a pixel at most
const MIDDLE_TOLERANCE = 1; // px, besides how far the eyes sink back from the head's front where it curves away from them
const BOTH_EYES_UNTIL = 46, ONE_EYE_UNTIL = 80; // degrees the head is turned from the camera
const POSES = ['standing', 'walking', 'seated'];

function cameraAt(density, elevation) {
  const width = 2 * density, height = 2.4 * density;
  const camera = new THREE.OrthographicCamera(-width / (2 * density), width / (2 * density), height / (2 * density), -height / (2 * density), 0.1, 60);
  camera.position.set(0, Math.sin(elevation), Math.cos(elevation)).multiplyScalar(20).add(new THREE.Vector3(0, 0.62, 0));
  camera.lookAt(0, 0.62, 0);
  camera.updateMatrixWorld();
  return camera;
}

function pose(figure, name, heading) {
  figure.rotation.y = heading * Math.PI / 180;
  const agent = figure.userData.agent;
  figure.position.y = name === 'seated' ? SEAT_LIFT : 0;
  if (name === 'seated') {
    const gait = gaitOf({ id: 'a', look: { species: agent.species } }).walk;
    applyPose(agent, {}, { activity: 'code', time: 0, cycle: 0, gait, isMoving: false, isSeated: true, lookYaw: null });
  } else if (name === 'walking') for (let step = 0; step < 6; step++) animate(figure, { seconds: 1 + step * 0.1, isMoving: true, dt: 0.1 });
  else animate(figure, { seconds: 0, isMoving: false, dt: 0 });
  agent.face.expr = 'open'; // a glance moves the eyes on purpose
}

const hull = points => { // monotone chain, counter-clockwise
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y), cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const build = list => { const out = []; for (const p of list) { while (out.length > 1 && cross(out.at(-2), out.at(-1), p) <= 0) out.pop(); out.push(p); } out.pop(); return out; };
  return [...build(sorted), ...build(sorted.reverse())];
};
const insideBy = (polygon, p) => Math.min(...polygon.map((a, i) => {
  const b = polygon[(i + 1) % polygon.length], length = Math.hypot(b.x - a.x, b.y - a.y);
  return ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length;
}));

/** What the face layer drew for one figure: its quads as pixel rectangles from the view's centre, and the head's outline. */
function seen(scene, mesh, camera, figure, density) {
  scene.updateMatrixWorld(true);
  scene.onBeforeRender(null, scene, camera, null);
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  const toPixels = p => ({ x: p.clone().sub(camera.position).dot(right) * density, y: p.clone().sub(camera.position).dot(up) * density });
  const positions = mesh.geometry.getAttribute('position'), quads = [];
  for (let q = 0; q < mesh.geometry.drawRange.count / 6; q++) {
    const corners = [0, 1, 2, 3].map(i => toPixels(new THREE.Vector3().fromBufferAttribute(positions, q * 4 + i)));
    quads.push({ corners, x: (corners[0].x + corners[3].x) / 2, y: (corners[0].y + corners[3].y) / 2, w: corners[1].x - corners[0].x, h: corners[0].y - corners[2].y });
  }
  const part = figure.userData.agent.headPart ?? figure.userData.head.children[0];
  const vertices = part.geometry.getAttribute('position'), point = new THREE.Vector3();
  const outline = hull(Array.from({ length: vertices.count }, (_, i) => toPixels(point.fromBufferAttribute(vertices, i).applyMatrix4(part.matrixWorld))));
  // Where the head looks crosses its surface: a ray along the head's own forward axis, at the eyes' row.
  const agent = figure.userData.agent, row = agent.eyes?.row ?? 0.2;
  const origin = new THREE.Vector3(0, row, 3).applyMatrix4(figure.userData.head.matrixWorld);
  const forward = new THREE.Vector3(0, 0, 1).transformDirection(figure.userData.head.matrixWorld);
  const hit = new THREE.Raycaster(origin, forward.clone().negate()).intersectObject(part)[0];
  const sideHit = new THREE.Raycaster(new THREE.Vector3(agent.eyes.apart, row, 3).applyMatrix4(figure.userData.head.matrixWorld), forward.clone().negate()).intersectObject(part)[0];
  const sink = sideHit.distance - hit.distance; // metres
  const headRight = new THREE.Vector3(1, 0, 0).transformDirection(figure.userData.head.matrixWorld);
  return { quads, outline, sink, front: hit && toPixels(hit.point), turnedRight: headRight.dot(right), forward };
}

for (const family of FAMILIES) for (const species of VARIANTS[family]) {
  test(`Eyes_${family}${species}_SitOnTheHeadWhereItLooksAtEveryHeadingDensityAndPose`, () => {
    const figure = creatureFigure({ agentId: 'e', equippedBySlot: {}, crowned: false, model: { family, species } });
    for (const elevation of ELEVATIONS) for (const density of DENSITIES) {
      const scene = new THREE.Scene(), camera = cameraAt(density, elevation);
      const mesh = installFaces(scene, () => ({ density, night: 0 }), () => ({ getContext: () => ({ fillRect() {}, clearRect() {}, save() {}, restore() {}, translate() {} }) }));
      scene.add(figure);
      for (const name of POSES) for (const heading of HEADINGS) {
        pose(figure, name, heading);
        const { quads, outline, sink, front, turnedRight, forward } = seen(scene, mesh, camera, figure, density);
        const label = `${family} ${species} ${name} ${heading} deg at ${density} px/m, camera ${elevation}`;
        const toCamera = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 2);
        const facing = forward.x * toCamera.x + forward.z * toCamera.z; // horizontal part: positive when the head looks at the camera
        if (facing <= 1e-6) { assert.equal(quads.length, 0, `${label}: from behind nothing is drawn`); continue; }
        assert.ok(quads.length <= (family === 'cappelli' ? 5 : 2), label); // the Cappelli's face has a mouth and two cheeks as well
        for (const quad of quads) for (const corner of quad.corners) assert.ok(insideBy(outline, corner) >= -EDGE_TOLERANCE, `${label}: an eye leaves the head by ${-insideBy(outline, corner)} px`);
        const eyes = quads.filter(quad => Math.abs(quad.h - Math.max(...quads.map(other => other.h))) < 1e-3).slice(0, 2); // the tallest features are the eyes, drawn before the rest of a face
        // Both eyes stay in sight well past 40 degrees, and one until the head is nearly side-on.
        const turned = Math.acos(Math.min(1, facing / Math.hypot(forward.x, forward.z) / Math.hypot(toCamera.x, toCamera.z))) * 180 / Math.PI;
        if (turned <= BOTH_EYES_UNTIL) assert.equal(eyes.length, 2, `${label}: turned ${turned} degrees it shows ${eyes.length} eyes`);
        else if (turned <= ONE_EYE_UNTIL) assert.ok(eyes.length >= 1, `${label}: turned ${turned} degrees it shows no eye`);
        if (eyes.length === 2) {
          assert.ok(Math.abs(eyes[0].h - eyes[1].h) < 1e-3, `${label}: both eyes are as tall`);
          assert.ok((eyes[1].x - eyes[0].x) * turnedRight > 0, `${label}: the head's left eye is the head's left eye`);
          const movedIn = name === 'standing' && turned <= 15 ? 0 : UNIT * density; // an eye at the edge of the head moves in by up to a unit to lie on it
          const middle = { x: (eyes[0].x + eyes[1].x) / 2, y: (eyes[0].y + eyes[1].y) / 2 };
          assert.ok(Math.hypot(middle.x - front.x, middle.y - front.y) <= MIDDLE_TOLERANCE + sink * density + movedIn, `${label}: the middle of the pair is ${Math.hypot(middle.x - front.x, middle.y - front.y)} px from where the head looks`);
        }
        if (heading === 0 && name === 'standing') {
          const [w, h] = EYE_UNITS[family];
          assert.equal(eyes.length, 2, label);
          for (const quad of eyes) assert.deepEqual([Math.round(quad.w), Math.round(quad.h)], [Math.max(1, Math.round(w * UNIT * density)), Math.max(1, Math.round(h * UNIT * density))], `${label}: eye size in whole pixels`);
        }
      }
    }
    figure.userData.dispose();
  });
}

// Every animation, frame by frame: the eyes keep to the head whatever the body does.
const ANIMATIONS = [
  { name: 'wait', activity: 'idle', isSeated: true }, { name: 'work', activity: 'code', isSeated: true }, { name: 'search', activity: 'search', isSeated: true },
  { name: 'reward', activity: 'reward', isSeated: true }, { name: 'sleep', activity: 'sleep', isSeated: true }, { name: 'sink', activity: 'sink', isSeated: false },
  { name: 'stretch', activity: 'idle', isSeated: false, moment: 'stretch' }, { name: 'doze', activity: 'idle', isSeated: false, moment: 'doze' }, { name: 'cheer', activity: 'code', isSeated: true, moment: 'cheer' }
];
const FRAMES = 60, FRAME_SECONDS = 1 / 12;

for (const family of FAMILIES) for (const species of VARIANTS[family].slice(0, 2)) {
  test(`Eyes_${family}${species}_StayOnTheHeadOnEveryFrameOfEveryAnimation`, () => {
    const density = 48, scene = new THREE.Scene(), camera = cameraAt(density, 0.73);
    const mesh = installFaces(scene, () => ({ density, night: 0 }), () => ({ getContext: () => ({ fillRect() {}, clearRect() {}, save() {}, restore() {}, translate() {} }) }));
    for (const id of ['a', 'b', 'c', 'd', 'e', 'f']) {
      const figure = creatureFigure({ agentId: id, equippedBySlot: {}, crowned: false, model: { family, species } });
      scene.add(figure);
      const agent = figure.userData.agent, gait = gaitOf({ id, look: { species: agent.species } }).walk;
      figure.rotation.y = 0.3;
      for (const animation of ANIMATIONS) {
        figure.position.y = animation.isSeated ? SEAT_LIFT : 0;
        for (let frame = 0; frame < FRAMES; frame++) {
          const time = frame * FRAME_SECONDS, moment = animation.moment ? { name: animation.moment, seconds: 4, progress: (frame / FRAMES) } : null;
          applyPose(agent, {}, { activity: animation.activity, time, cycle: 0, gait, isMoving: false, isSeated: animation.isSeated, lookYaw: null, moment, dt: FRAME_SECONDS });
          const { quads, outline, forward } = seen(scene, mesh, camera, figure, density);
          const label = `${family} ${species} ${id} ${animation.name} frame ${frame} (${agent.face.expr})`;
          const turned = Math.abs(Math.atan2(forward.x, forward.z)) * 180 / Math.PI; // the camera is at +z
          if (turned <= BOTH_EYES_UNTIL) assert.ok(quads.length >= 2, `${label}: turned ${turned} degrees it shows ${quads.length} features`);
          for (const quad of quads) for (const corner of quad.corners) assert.ok(insideBy(outline, corner) >= -EDGE_TOLERANCE, `${label}: an eye leaves the head by ${-insideBy(outline, corner)} px`);
        }
      }
      scene.remove(figure);
      figure.userData.dispose();
    }
  });
}

test('Eyes_MacchinettaAtWorkAtTheClosestZoomOfALargeRetinaScreen_AreStillDrawn', () => {
  const density = 192, scene = new THREE.Scene(), camera = cameraAt(density, 0.73);
  const mesh = installFaces(scene, () => ({ density, night: 0 }), () => ({ getContext: () => ({ fillRect() {}, clearRect() {}, save() {}, restore() {}, translate() {} }) }));
  const figure = creatureFigure({ agentId: 'a', equippedBySlot: {}, crowned: false, model: { family: 'macchinette', species: 'sky' } });
  scene.add(figure);
  pose(figure, 'standing', 0);
  figure.userData.agent.face.expr = 'work';
  assert.equal(seen(scene, mesh, camera, figure, density).quads.length, 2);
  figure.userData.dispose();
});

test('an eye three pixels across keeps its corners: without them it reads as a plus sign', () => {
  for (const [w, h] of [[3, 3], [3, 4], [3, 5]]) {
    const cleared = [];
    drawFeature({ fillRect() {}, clearRect: (...rect) => cleared.push(rect) }, { name: 'eye', shape: 'dot', w, h, unit: 2, ink: '#000', side: 1 });
    assert.deepEqual(cleared, [], `${w} by ${h}`);
  }
});

test('Faces_CameraPansByWholeArtPixels_StayPutWithoutBeingWorkedOutAgain', () => {
  const density = 48, figure = creatureFigure({ agentId: 'e', equippedBySlot: {}, crowned: false, model: { family: 'lumi', species: VARIANTS.lumi[0] } });
  pose(figure, 'standing', 20);
  const stage = () => {
    const scene = new THREE.Scene();
    return { scene, mesh: installFaces(scene, () => ({ density, night: 0 })) };
  };
  const drawn = ({ scene, mesh }, camera) => {
    scene.add(figure);
    scene.updateMatrixWorld(true);
    scene.onBeforeRender(null, scene, camera, null);
    return [...mesh.geometry.getAttribute('position').array.slice(0, mesh.geometry.drawRange.count * 2)];
  };
  const { matrixWorld } = figure.userData.head, { decompose } = matrixWorld;
  let laidOut = 0;
  matrixWorld.decompose = function (...args) { laidOut++; return decompose.apply(this, args); };
  const kept = stage(), camera = cameraAt(density, 0.73), first = drawn(kept, camera);
  assert.ok(first.length > 0, 'the face shows');
  const right = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 0), up = new THREE.Vector3().setFromMatrixColumn(camera.matrixWorld, 1);
  camera.position.addScaledVector(right, 7 / density).addScaledVector(up, -3 / density);
  camera.updateMatrixWorld();
  const panned = drawn(kept, camera);
  assert.equal(laidOut, 1, 'a pan by whole pixels moves the known face');
  drawn(stage(), camera).forEach((value, i) => assert.ok(Math.abs(value - panned[i]) < 1e-4, `corner value ${i}: ${panned[i]} instead of ${value}`));
  camera.position.addScaledVector(right, 0.4 / density);
  camera.updateMatrixWorld();
  const before = laidOut;
  drawn(kept, camera);
  assert.equal(laidOut, before + 1, 'part of a pixel aside, it is worked out again');
  figure.userData.dispose();
});
