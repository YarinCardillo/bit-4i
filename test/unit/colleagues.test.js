// The three colleagues on the bundled map: they come by the elevator, sit at their desks, get up for a walk to a stop,
// and leave by the elevator; evenings and weekends they are away.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { office as folder, map, officeTime } from '../support/office.js';
import { colleagueDay } from '../../src/shared/colleague-day.js';
import { cabinPoint } from '../../src/shared/elevator.js';
import { setOffice } from '../../src/shared/office.js';
import { boneOf } from '../support/crowd-bones.js';

const { colleagues } = folder.people;

globalThis.document = { hidden: false, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { addEventListener() {} };
let reducesMotion = false;
globalThis.matchMedia = () => ({ get matches() { return reducesMotion; } });
const { toonMaterial } = await import('../../src/scene/toon.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');
const { setOrganicAssets } = await import('../../src/scene/organic.js');
const { installColleagues } = await import('../../src/viewer/colleagues.js');
const { createElevator } = await import('../../src/viewer/elevator.js');
const { buildMap } = await import('../../src/scene/map.js');

useMetricTiling();
const THURSDAY = '2026-12-17', QUIET = 10 * 60; // everybody at their desk, nobody on a break
const loadModel = name => new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(new URL(`../../public/models/organico/${name}.glb`, import.meta.url))).buffer, '');
const gltfs = Object.fromEntries(await Promise.all(['ponytail', 'stocky', 'tuft'].map(async key => [`person_${key}`, await loadModel(`person_${key}`)])));
const entries = map.zones.flatMap(zone => zone.blocks);
const desk = block => entries.find(entry => entry.id === block).pos;
const at = (date, minute) => officeTime(`${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}:00`, date);
const [first] = colleagues; // the ponytail, whose day the tests follow
const hours = colleagueDay(first.block).hoursOf(THURSDAY);
const onTheirSecond = minute => new Date(+at(THURSDAY, minute) + hours.offset * 1000); // every part of the day is late by their own seconds

/** The bundled map in boxes, then the models: the colleagues' own are all that is loaded. */
function built(scene, people) {
  setOrganicAssets(null);
  const registry = buildMap(scene, map, { mapMaterial: toonMaterial });
  setOrganicAssets({ parts: {}, people });
  return registry;
}

/** The bundled map with the colleagues, on a clock that starts at `start` and runs with the frames. */
function office(start, { hasLift = true } = {}) {
  const scene = new THREE.Scene(), events = new EventDispatcher();
  const registry = built(scene, gltfs);
  let seconds = 0;
  const elevator = hasLift ? createElevator({ scene, clock: () => seconds, density: () => 24, toonMaterial }) : undefined;
  const { walkers } = installColleagues({ scene, registry, events, elevator }, map, { getTime: () => new Date(+start + seconds * 1000) });
  const run = until => {
    for (; seconds <= until; seconds += 0.1) {
      elevator?.step();
      events.dispatchEvent({ type: 'frame', elapsed: seconds });
    }
    scene.updateMatrixWorld(true);
  };
  const people = Object.fromEntries(colleagues.map(({ block, model }) => [model, scene.getObjectByName(`colleague-${block}`)]));
  const pelvis = model => boneOf(scene, 'colleague-crowd', people[model], 'pelvis').getWorldPosition(new THREE.Vector3());
  const distanceTo = (model, [x, , z]) => Math.hypot(pelvis(model).x - x, pelvis(model).z - z);
  return { run, walkers, people, pelvis, distanceTo, drawn: () => { const meshes = []; scene.traverseVisible(mesh => { if (mesh.isSkinnedMesh) meshes.push(mesh); }); return meshes; } };
}
const { EventDispatcher } = THREE;

test('Colleagues_Weekday_ArriveByTheElevatorAndSitAtTheirDesk', () => {
  const { run, people, pelvis, distanceTo } = office(new Date(+onTheirSecond(hours.start) - 5000));
  run(0);
  assert.equal(people.ponytail.visible, false, 'not in yet');
  run(95);
  assert.ok(people.ponytail.visible && distanceTo('ponytail', desk(first.block)) < 0.25 && pelvis('ponytail').y < 0.7, 'sitting at the desk');
});

test('Colleagues_ThreeOfThem_SitAtTheirOwnDesksMidMorning', () => {
  const { run, distanceTo, people } = office(at(THURSDAY, QUIET));
  run(2);
  const breaking = colleagues.filter(({ block }) => colleagueDay(block).hoursOf(THURSDAY).breaks.some(minute => minute <= QUIET && minute > QUIET - 4));
  for (const { block, model } of colleagues.filter(entry => !breaking.includes(entry))) {
    assert.ok(people[model].visible && distanceTo(model, desk(block)) < 0.25, `${model} at the desk`);
  }
});

test('Colleagues_OnABreak_WalkToAStopStandThereAndSitBackDown', () => {
  const [breakStart] = hours.breaks, stand = colleagueDay(first.block).standOf(THURSDAY, breakStart).seconds;
  const { run, walkers, pelvis, distanceTo } = office(new Date(+onTheirSecond(breakStart) - 5000), { hasLift: false });
  run(0);
  assert.ok(distanceTo('ponytail', desk(first.block)) < 0.25);
  run(13);
  assert.ok(walkers().length >= 1, 'the doors see them coming');
  assert.ok(pelvis('ponytail').y > 0.75, 'on their feet');
  run(45); // 40 seconds in: past the walk (about 26 s), within the shortest stand
  assert.ok(distanceTo('ponytail', desk(first.block)) > 10 && walkers().length === 1, 'standing at the stop');
  run(4 * 60 + stand); // the stop the new hours give is the far one: about 60 s each way
  assert.ok(distanceTo('ponytail', desk(first.block)) < 0.25 && pelvis('ponytail').y < 0.7, 'sitting again');
});

test('Colleagues_EveryBreak_HasAWayToItsStop', () => {
  const { run, people } = office(onTheirSecond(hours.breaks[0] - 1), { hasLift: false });
  run(0.5);
  assert.ok(people.ponytail.visible);
});

test('Colleagues_ReducedMotion_StaySeatedAndStill', t => {
  t.after(() => { reducesMotion = false; });
  reducesMotion = true;
  const [breakStart] = hours.breaks;
  const { run, pelvis, walkers } = office(new Date(+onTheirSecond(breakStart) + 5000), { hasLift: false });
  run(1);
  const seated = pelvis('ponytail').toArray();
  run(30);
  assert.deepEqual(pelvis('ponytail').toArray(), seated);
  assert.deepEqual(walkers(), []);
});

test('Colleagues_Evening_WalkToTheElevatorRideDownAndAreGone', () => {
  const cabin = cabinPoint('B1');
  const { run, people, distanceTo } = office(new Date(+onTheirSecond(hours.end) - 2000));
  run(0);
  assert.ok(people.ponytail.visible);
  let seconds = 0;
  while (people.ponytail.position.y > -0.5 && seconds < 120) run(seconds += 0.2);
  assert.ok(distanceTo('ponytail', [cabin.x, 0, cabin.z]) < 0.5, 'going down in the cabin');
  run(seconds + 4);
  assert.equal(people.ponytail.visible, false);
  run(seconds + 60);
  assert.equal(people.ponytail.visible, false, 'they do not come back');
});

test('Colleagues_EarlyMorningEveningAndWeekend_AreAway', () => {
  for (const when of [at(THURSDAY, 7 * 60), at(THURSDAY, 23 * 60 + 30), at('2026-12-19', 8 * 60), at('2026-12-20', 8 * 60)]) {
    const { run, drawn } = office(when);
    run(1);
    assert.equal(drawn().length, 0, `${when.toISOString()}`);
  }
});

test('Colleagues_MissingModelOrDesk_DrawNobody', () => {
  const scene = new THREE.Scene(), events = new EventDispatcher();
  const registry = built(scene, {});
  const { walkers } = installColleagues({ scene, registry, events }, map, { getTime: () => at(THURSDAY, 11 * 60) });
  events.dispatchEvent({ type: 'frame', elapsed: 1 });
  assert.deepEqual(walkers(), []);
  for (const { block } of colleagues) assert.equal(scene.getObjectByName(`colleague-${block}`), undefined);
});

test('Colleagues_TwoWithTheSameModel_SitEachAtTheirOwnDesk', t => {
  t.after(() => setOffice(folder));
  const twins = colleagues.map(({ block }) => ({ block, model: 'tuft' }));
  setOffice({ ...folder, people: { ...folder.people, colleagues: twins } });
  const scene = new THREE.Scene(), events = new EventDispatcher(), slots = [];
  const registry = built(scene, gltfs), mugs = { slot: id => { slots.push(id); return { setSpot() {}, show() {}, hand() {} }; } };
  installColleagues({ scene, registry, events }, map, { getTime: () => at(THURSDAY, QUIET), mugs });
  for (let elapsed = 0; elapsed < 2; elapsed += 0.1) events.dispatchEvent({ type: 'frame', elapsed });
  for (const { block } of twins) {
    const { x, z } = scene.getObjectByName(`colleague-${block}`).position, [deskX, , deskZ] = desk(block);
    assert.ok(Math.hypot(x - deskX, z - deskZ) < 0.6, `${block} at their own desk`);
  }
  assert.equal(new Set(slots).size, twins.length, 'a mug each');
});
