// What a receptionist with a model of the office's own does, for the office that is set: the model is the office's, or a stand-in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelFile as fileOf, map, office as folder, officeTime } from './office.js';
import { SMOKE_SECONDS } from '../../src/shared/receptionist-day.js';
import { cabinPoint } from '../../src/shared/elevator.js';

globalThis.document = { hidden: false, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { addEventListener() {} };
let reducesMotion = false;
globalThis.matchMedia = () => ({ get matches() { return reducesMotion; } });
const { toonMaterial } = await import('../../src/scene/toon.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');
const { createBlockRegistry } = await import('../../src/scene/blocks.js');
const { partsOf, setOrganicAssets } = await import('../../src/scene/organic.js');
const { installReceptionist } = await import('../../src/viewer/receptionist.js');
const { createElevator } = await import('../../src/viewer/elevator.js');
const { attachPointer } = await import('../../src/editor/pointer.js');
const { buildMap } = await import('../../src/scene/map.js');
const { roofScenery } = await import('../../src/scene/roof-props.js');
const { buildingOutline, roofLayout, solidsOfBlocks } = await import('../../src/scene/roof-zones.js');

useMetricTiling();
const loadModel = name => new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(fileOf(name))).buffer, '');
const { block, hours, model: { name: MODEL } = {} } = folder.people.receptionist;

const entry = map.zones.flatMap(zone => zone.blocks).find(({ id }) => id === block);
const colleague = { id: 'colleague', kind: 'person', pos: [0, 0, 0] };
const AT_WORK = officeTime('12:00:00', '2026-12-18');
const LONGEST_WALK = 180, SPARE_SECONDS = 10; // over the walk
const onFriday = minute => officeTime(`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`, '2026-12-18');
const layout = blocks => ({ zones: [{ name: 'office', blocks }] });

/** @param {() => Promise<any>} loadPerson her model as the loader gives it */
export function receptionistTests(loadPerson) {
async function office(blocks = [entry, colleague], { hasModel = true } = {}) {
  setOrganicAssets(hasModel ? { parts: {}, people: { [MODEL]: await loadPerson() } } : null);
  const scene = new THREE.Scene(), world = new THREE.Group();
  scene.add(world);
  const registry = createBlockRegistry(world, toonMaterial, new THREE.Vector3(1, 1, 1));
  for (const block of blocks) registry.add(block, 'office');
  const events = new THREE.EventDispatcher();
  const receptionist = installReceptionist({ scene, registry, events }, layout(blocks), { getTime: () => AT_WORK });
  const frame = elapsed => { events.dispatchEvent({ type: 'frame', elapsed }); registry.batches.flush(); scene.updateMatrixWorld(true); };
  frame(0);
  const drawn = () => {
    const meshes = [];
    scene.traverseVisible(mesh => { if (mesh.isMesh) meshes.push(mesh); });
    return meshes;
  };
  return { registry, receptionist, frame, drawn, person: () => drawn().find(mesh => mesh.isSkinnedMesh) };
}

const bodyBox = person => { person.computeBoundingBox(); return person.boundingBox.clone().applyMatrix4(person.matrixWorld); };
const CUSHION_TOP = 0.48;
/** The lowest point of the hips and thighs. */
function seatContact(person) {
  const { position, skinIndex, skinWeight } = person.geometry.attributes, { bones } = person.skeleton, point = new THREE.Vector3();
  let lowest = Infinity;
  for (let i = 0; i < position.count; i++) {
    const weights = [0, 1, 2, 3].map(k => skinWeight.getComponent(i, k));
    const { name } = bones[skinIndex.getComponent(i, weights.indexOf(Math.max(...weights)))];
    if (/^(pelvis|thigh_|spine_01)/.test(name)) lowest = Math.min(lowest, person.getVertexPosition(i, point).applyMatrix4(person.matrixWorld).y);
  }
  return lowest;
}
const isInside = (box, [x, , z]) => x > box.min.x && x < box.max.x && z > box.min.z && z < box.max.z;

test('the receptionist is drawn once, by her own model, in place of the placed figure', async () => {
  const { drawn, person } = await office();
  assert.equal(drawn().filter(mesh => mesh.isSkinnedMesh).length, 1);
  assert.ok(isInside(bodyBox(person()), entry.pos));
  assert.equal(drawn().filter(mesh => !mesh.isSkinnedMesh).length, 0, 'no placed figure is drawn: creatures are the agents');
});

test('she sits on the chair and faces the desk', async () => {
  const { person } = await office();
  const bone = name => person().skeleton.getBoneByName(name).getWorldPosition(new THREE.Vector3());
  const pelvis = bone('pelvis');
  assert.ok(pelvis.y > 0.5 && pelvis.y < 0.7, `pelvis at ${pelvis.y}`);
  assert.ok(Math.hypot(pelvis.x - entry.pos[0], pelvis.z - entry.pos[2]) < 0.2);
  assert.ok(Math.abs(seatContact(person()) - CUSHION_TOP) < 0.02, 'the measures of people.json match the model');
  const turn = (entry.rot ?? 0) * Math.PI / 180, ahead = hand => (hand.x - pelvis.x) * Math.sin(turn) + (hand.z - pelvis.z) * Math.cos(turn);
  assert.ok(ahead(bone('hand_l')) > 0.2 && ahead(bone('hand_r')) > 0.2, 'her hands are on the side of the desk');
});

test('she moves on held steps, and stays still with reduced motion', async t => {
  t.after(() => { reducesMotion = false; });
  const { frame, person } = await office();
  const pose = () => person().skeleton.bones.flatMap(bone => bone.matrixWorld.toArray());
  frame(1);
  const first = pose();
  frame(1.05);
  assert.deepEqual(pose(), first);
  frame(2);
  assert.notDeepEqual(pose(), first);
  reducesMotion = true;
  frame(3);
  const still = pose();
  frame(4);
  assert.deepEqual(pose(), still);
});

test('she follows her block when the map is edited, and goes with it', async () => {
  const { registry, receptionist, frame, person } = await office();
  registry.remove(entry.id);
  const moved = { ...entry, pos: [entry.pos[0] - 3, 0, entry.pos[2]] };
  registry.add(moved, 'office');
  receptionist.mapChanged(layout([moved, colleague]));
  frame(1);
  assert.ok(isInside(bodyBox(person()), moved.pos));
  registry.remove(entry.id);
  receptionist.mapChanged(layout([colleague]));
  frame(2);
  assert.equal(person(), undefined);
});

test('without her model nothing is drawn at her desk', async () => {
  const { drawn, person } = await office(undefined, { hasModel: false });
  assert.equal(person(), undefined);
  assert.equal(drawn().length, 0);
});

test('a copy that stood in for her does not keep her figure when she returns', async () => {
  const copy = { ...entry, id: `${entry.id}-copia-abc12`, pos: [entry.pos[0] - 3, 0, entry.pos[2]] };
  const { registry, receptionist, frame, drawn, person } = await office([entry, copy]);
  registry.remove(entry.id);
  receptionist.mapChanged(layout([copy]));
  frame(1);
  assert.ok(isInside(bodyBox(person()), copy.pos));
  registry.add(entry, 'office');
  receptionist.mapChanged(layout([entry, copy]));
  frame(2);
  assert.ok(isInside(bodyBox(person()), entry.pos));
  assert.ok(drawn().every(mesh => mesh.isSkinnedMesh), 'the copy that stood in for her is not drawn');
});

test('set to standing, she is not drawn: the model has only a place on her chair', async () => {
  const { drawn, person } = await office([{ ...entry, seated: false }]);
  assert.ok(!person());
  assert.equal(drawn().length, 0);
});

test('a comment tapped on her lands on her block, not behind her', async () => {
  const { registry } = await office([entry]);
  const canvas = { parentElement: { addEventListener() {} }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 }) };
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  camera.position.set(entry.pos[0], 0.8, entry.pos[2] + 5);
  camera.updateMatrixWorld();
  registry.worldGroup.updateMatrixWorld(true);
  const pointer = attachPointer({ rig: { camera, renderer: { domElement: canvas } }, registry }, {}, {});
  assert.equal(pointer.surfacePoint(50, 50).block?.userData.id, entry.id);
});

/** The whole bundled map with its roof, on a clock that runs from `start`. */
async function wholeSite(start, elevatorOf = () => undefined) {
  setOrganicAssets(null);
  const scene = new THREE.Scene(), registry = buildMap(scene, map, { mapMaterial: toonMaterial }), events = new THREE.EventDispatcher();
  const scenery = roofScenery(roofLayout(buildingOutline(solidsOfBlocks(registry.blocks)))), parts = {};
  for (const name of new Set([...scenery.placements, ...scenery.chess].map(({ model }) => model))) parts[name] = partsOf((await loadModel(name)).scene);
  setOrganicAssets({ parts, people: { [MODEL]: await loadPerson() } });
  const camera = new THREE.OrthographicCamera();
  let seconds = 0;
  const elevator = elevatorOf({ scene, clock: () => seconds });
  const { walkers } = installReceptionist({ scene, registry, events, elevator, rig: { camera } }, map,
    { getTime: () => new Date(Date.parse(start) + seconds * 1000) });
  const at = next => {
    for (; seconds <= next; seconds += 0.1) {
      elevator?.step();
      events.dispatchEvent({ type: 'frame', elapsed: seconds });
    }
    scene.updateMatrixWorld(true);
  };
  const root = scene.getObjectByName('receptionist'), smoke = scene.getObjectByName('cigarette-smoke');
  const pelvis = () => root.getObjectByName('pelvis').getWorldPosition(new THREE.Vector3());
  const distanceTo = ([x, , z]) => Math.hypot(pelvis().x - x, pelvis().z - z);
  const ashtrays = scenery.placements.filter(({ model }) => model === 'ashtray').map(placement => placement.at);
  return { at, startAt: value => { seconds = value; }, walkers, root, smoke, pelvis, distanceTo, ashtrays };
}

test('on her break she walks out to the ashtray, smokes there and comes back to her chair', async t => {
  t.after(() => { reducesMotion = false; });
  const { at, startAt, walkers, smoke, pelvis, distanceTo, ashtrays } = await wholeSite(onFriday(hours.breaks[0]));
  startAt(-5);
  at(-1);
  assert.deepEqual(walkers(), []);
  assert.ok(distanceTo(entry.pos) < 0.2);
  at(10);
  assert.equal(walkers().length, 1, 'the doors see her coming');
  assert.ok(pelvis().y > 0.75, 'on her feet');
  assert.equal(smoke.visible, false, 'no cigarette indoors');
  let there = 10;
  while (!smoke.visible && there < LONGEST_WALK) at(there += 1);
  at(there += 4); // to her first puff
  assert.ok(ashtrays.some(ashtray => distanceTo(ashtray) < 0.8), `beside the ashtray, not ${pelvis().toArray()}`);
  assert.ok(smoke.visible && smoke.count > 0);
  at(2 * there + SMOKE_SECONDS + SPARE_SECONDS);
  assert.deepEqual(walkers(), []);
  assert.equal(smoke.visible, false);
  assert.ok(distanceTo(entry.pos) < 0.2 && pelvis().y < 0.7, 'sitting again');
  reducesMotion = true;
  startAt(there + 1);
  at(there + 2);
  assert.deepEqual(walkers(), [], 'with reduced motion she stays at the desk');
});

const lift = ({ scene, clock }) => createElevator({ scene, clock, density: () => 24, toonMaterial });
const cabin = cabinPoint('B1');

test('at the end of her day she walks to the elevator, rides down and is gone', async () => {
  const { at, walkers, root, distanceTo } = await wholeSite(onFriday(hours.end), lift);
  at(5);
  assert.ok(root.visible);
  assert.equal(walkers().length, 1, 'the doors see her coming');
  let seconds = 5;
  while (root.position.y > -0.5 && seconds < LONGEST_WALK) at(seconds += 0.2);
  assert.ok(root.visible && distanceTo([cabin.x, 0, cabin.z]) < 0.3, 'going down in the cabin');
  at(seconds + 3);
  assert.equal(root.visible, false);
  assert.deepEqual(walkers(), []);
  at(seconds + 60);
  assert.equal(root.visible, false, 'she does not come back');
});

test('at the start of her day she rides up, walks in and sits at her desk', async () => {
  const { at, startAt, root, pelvis, distanceTo } = await wholeSite(onFriday(hours.start), lift);
  startAt(-5);
  at(-1);
  assert.equal(root.visible, false, 'not in yet');
  at(1);
  assert.ok(root.visible && Math.hypot(root.position.x - cabin.x, root.position.z - cabin.z) < 0.01);
  at(3.5);
  assert.ok(root.position.z > cabin.z, 'out of the cabin');
  at(LONGEST_WALK);
  assert.ok(root.visible && distanceTo(entry.pos) < 0.2 && pelvis().y < 0.7, 'sitting');
});

test('a page opened in the evening or at the weekend shows her chair empty', async () => {
  for (const start of [officeTime('21:00', '2026-12-18'), officeTime('12:00', '2026-12-19')]) {
    const { at, root } = await wholeSite(start, lift);
    at(1);
    assert.equal(root.visible, false, start);
  }
});

test('a busy elevator delays only her arrival, not the break of an hour chosen meanwhile', async () => {
  let finishRide;
  const busy = () => ({ step() {}, cancel() {}, ride({ figure, onDone }) { figure.visible = false; finishRide = onDone; } });
  const { at, startAt, root, pelvis, distanceTo } = await wholeSite(onFriday(hours.start), busy);
  at(40);
  assert.equal(root.visible, false, 'still waiting for her ride');
  finishRide();
  at(42);
  assert.ok(distanceTo([cabin.x, 0, cabin.z]) < 3, 'she has just left the cabin');
  const firstBreak = (hours.breaks[0] - hours.start) * 60;
  startAt(firstBreak);
  at(firstBreak + 0.5);
  assert.ok(distanceTo(entry.pos) < 0.8 && pelvis().y < 1, `rising from her chair, not ${pelvis().toArray()}`);
});
}
