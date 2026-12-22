// The whole office's day on the bundled map: everybody comes and goes by the elevator, nobody pops in or out, routes are
// found lazily and one at a time, and a rider is placed on every frame.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { officeTime } from '../support/office.js';
import { withStanding } from '../support/standing-people.js';
import people from '../../src/data/people.json' with { type: 'json' };
import { colleagueDay } from '../../src/shared/colleague-day.js';
import { cabinPoint } from '../../src/shared/elevator.js';
import { officeLookOf } from '../../src/shared/office-people.js';
import { workersOf } from '../../src/shared/office-workers.js';
import { roomRegions } from '../../src/shared/room-regions.js';
import { boneOf } from '../support/crowd-bones.js';

globalThis.document = { hidden: false, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false });
const { toonMaterial } = await import('../../src/scene/toon.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');
const { setOrganicAssets } = await import('../../src/scene/organic.js');
const { installOfficeStaff } = await import('../../src/viewer/office-staff.js');
const { installOfficePerson, MAX_WALK_SECONDS } = await import('../../src/viewer/office-person.js');
const { colleagueWalk } = await import('../../src/viewer/colleagues.js');
const { createCrowd } = await import('../../src/viewer/crowd.js');
const { createElevator } = await import('../../src/viewer/elevator.js');
const { colleagueRoutes } = await import('../../src/scene/receptionist-routes.js');
const { MAT } = await import('../../src/scene/materials.js');
const { buildMap } = await import('../../src/scene/map.js');
useMetricTiling();

const loadModel = name => new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(new URL(`../../public/models/organico/${name}.glb`, import.meta.url))).buffer, '');
const gltfs = Object.fromEntries(await Promise.all(['ponytail', 'stocky', 'tuft'].map(async key => [`person_${key}`, await loadModel(`person_${key}`)])));
const map = withStanding(1);
const THURSDAY = '2026-12-17';
const at = (clock, date = THURSDAY) => officeTime(clock, date);

/** The bundled map and a lift, on a clock that runs with the frames; `install` puts the people in. */
function office(start, install, step = 0.2) {
  const scene = new THREE.Scene(), events = new THREE.EventDispatcher();
  setOrganicAssets(null);
  const registry = buildMap(scene, map, { mapMaterial: toonMaterial });
  setOrganicAssets({ parts: {}, people: gltfs });
  let seconds = 0;
  const elevator = createElevator({ scene, clock: () => seconds, density: () => 24, toonMaterial });
  const viewer = { scene, registry, events, elevator };
  const result = install(viewer, { getTime: () => new Date(+start + seconds * 1000) });
  const cabin = cabinPoint('B1');
  const run = (until, each = () => {}) => {
    for (; seconds <= until; seconds += step) {
      elevator.step();
      events.dispatchEvent({ type: 'frame', elapsed: seconds });
      each(seconds);
    }
  };
  const inTheCabin = figure => Math.hypot(figure.position.x - cabin.x, figure.position.z - cabin.z) < 1.2;
  return { scene, run, inTheCabin, now: () => seconds, ...result };
}
// The chair of a worker, as office-person.js seats them.
const seatOf = entry => {
  const turn = (entry.rot ?? 0) * Math.PI / 180, ahead = entry.seated ? people[officeLookOf(entry).model].seatForward - (entry.chairId ? 0 : 0.1) : 0;
  return { x: entry.pos[0] + Math.sin(turn) * ahead, z: entry.pos[2] + Math.cos(turn) * ahead, turn };
};
const staffIn = scene => scene.children.filter(child => child.name.startsWith('staff-') && child.name !== 'staff-crowd');

for (const [name, from, minutes] of [['Arrivals', '08:30:00', 10], ['Departures', '18:00:00', 10]]) {
  test(`OfficeDay_${name}_NobodyBecomesVisibleOrHiddenExceptInTheElevator`, () => {
    const { scene, run, inTheCabin } = office(at(from), (viewer, options) => installOfficeStaff(viewer, map, options));
    run(0.5); // the first pose of each hides who is not in yet
    const people = staffIn(scene), seen = new Map(people.map(person => [person, person.visible]));
    let changes = 0;
    run(minutes * 60, () => {
      for (const person of people) {
        if (person.visible === seen.get(person)) continue;
        seen.set(person, person.visible);
        changes++;
        assert.ok(inTheCabin(person), `${person.name} ${person.visible ? 'appeared' : 'vanished'} at ${person.position.toArray().map(n => n.toFixed(1))}`);
      }
    });
    assert.ok(changes > 0, 'somebody came or went');
  });
}

test('OfficeDay_EverybodyHasAWayToTheElevator_AlsoWhoIsShutInByDesks_AndNobodyLeavesTheirChairThroughAWall', () => {
  const { labelAt } = roomRegions(map);
  for (const entry of workersOf(map)) {
    const way = colleagueRoutes(map, seatOf(entry), seatOf(entry).turn).toLift;
    assert.ok(way, entry.id);
    if (Math.hypot(way[1].x - way[0].x, way[1].z - way[0].z) > 0.7) assert.equal(labelAt(way[1].x, way[1].z), labelAt(way[0].x, way[0].z), entry.id);
  }
});

test('OfficeDay_Eleven_NobodySittingStillSearchesARoute', () => {
  const searches = [];
  const day = { start: 480, end: 1100, breaks: [600, 900], offset: 0 }; // on at eight, last up at ten: a page at eleven finds them all sat
  const { run } = office(at('11:00:00'), (viewer, options) => {
    const crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'crowd' });
    for (const [i, entry] of workersOf(map).entries()) {
      const walk = colleagueWalk(entry.id);
      installOfficePerson(viewer, map, { key: 'tuft', name: `p${i}`, crowd, entryOf: m => workersOf(m).find(({ id }) => id === entry.id), ...walk, hoursOf: () => day,
        routesOf: (...args) => { searches.push(i); return walk.routesOf(...args); } }, options);
    }
  });
  run(5);
  assert.deepEqual(searches, []);
});

test('OfficeDay_FiveArriveTogether_OneRouteIsSearchedPerFrameAndAllArrive', () => {
  const frames = [];
  const day = { start: 600, end: 1100, breaks: [], offset: 0 };
  const workers = workersOf(map).slice(0, 5);
  const { scene, run, now } = office(at('09:59:58'), (viewer, options) => {
    const crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'crowd' });
    workers.forEach((entry, i) => {
      const walk = colleagueWalk(entry.id);
      installOfficePerson(viewer, map, { key: 'tuft', name: `p${i}`, crowd, entryOf: m => workersOf(m).find(({ id }) => id === entry.id), ...walk, hoursOf: () => day,
        routesOf: (...args) => { frames.push(now()); return walk.routesOf(...args); } }, options);
    });
  });
  run(5);
  assert.equal(new Set(frames).size, frames.length, 'no frame searched twice');
  assert.equal(frames.length, 5, 'each one is asked their way once');
  run(120);
  for (let i = 0; i < 5; i++) assert.ok(scene.getObjectByName(`p${i}`).visible, `p${i} arrived`);
});

test('OfficeDay_EveryonesWalk_FitsItsBound', () => {
  const { walkSpeed } = people.tuft;
  for (const entry of workersOf(map)) {
    const ways = colleagueRoutes(map, seatOf(entry), seatOf(entry).turn);
    const length = route => route.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - route[i].x, p.z - route[i].z), 0);
    if (!ways.toLift) continue;
    assert.ok(length(ways.toLift) / walkSpeed + 2 <= MAX_WALK_SECONDS, `${entry.id}: ${(length(ways.toLift) / walkSpeed).toFixed(0)} s to the lift`);
  }
});

test('OfficeDay_AnArrivingPerson_IsSettledOnEveryFrameOfTheRide', () => {
  const day = { start: 600, end: 1100, breaks: [], offset: 0 };
  const [entry] = workersOf(map);
  let touches = 0, ridingFrames = 0;
  const { scene, run, inTheCabin } = office(at('09:59:59'), (viewer, options) => {
    const crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'crowd' });
    const touch = crowd.touch;
    crowd.touch = skeleton => { touches++; touch(skeleton); };
    const walk = colleagueWalk(entry.id);
    installOfficePerson(viewer, map, { key: 'tuft', name: 'p', crowd, hz: 5, entryOf: m => workersOf(m).find(({ id }) => id === entry.id), ...walk, hoursOf: () => day }, options);
  }, 1 / 60);
  const person = scene.getObjectByName('p');
  run(1);
  touches = 0;
  run(2.5, () => { if (person.visible && inTheCabin(person)) { ridingFrames++; } });
  assert.ok(ridingFrames > 30, `${ridingFrames} frames in the cabin`);
  assert.ok(touches >= ridingFrames * 0.9, `${touches} settles in ${ridingFrames} frames of the ride`);
});

test('OfficeDay_APlacedPersonWhoStands_WalksInAndNeverTakesASeatedPose', () => {
  const standing = workersOf(map).filter(entry => !entry.seated);
  assert.ok(standing.length > 0);
  const { start, offset } = colleagueDay(standing[0].id).hoursOf(THURSDAY);
  const { scene, run } = office(new Date(+at('00:00:00') + (start * 60 + offset) * 1000 - 3000), (viewer, options) => installOfficeStaff(viewer, map, options), 0.1);
  const person = scene.getObjectByName(`staff-${standing[0].id}`), pelvis = new THREE.Vector3();
  let frames = 0, travelled = 0, last;
  run(150, () => {
    if (!person.visible) return;
    scene.updateMatrixWorld(true);
    boneOf(scene, 'staff-crowd', person, 'pelvis').getWorldPosition(pelvis);
    frames++;
    assert.ok(pelvis.y - person.position.y > 0.75, `pelvis ${(pelvis.y - person.position.y).toFixed(2)} m above their feet`);
    if (last) travelled += Math.hypot(person.position.x - last.x, person.position.z - last.z);
    last = person.position.clone();
  });
  assert.ok(frames > 100 && travelled > 5, `${frames} frames, ${travelled.toFixed(1)} m walked`);
});

/** One person of the bundled map on a day of our own, with `hz` for sitting; `searches` lists the frames that found their way. */
function oneWorker(start, day, { hz = 5, isInView } = {}, step = 1 / 60) {
  const [entry] = workersOf(map), searches = [], poses = { count: 0 };
  const result = office(start, (viewer, options) => {
    const crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'crowd' }), touch = crowd.touch;
    crowd.touch = skeleton => { poses.count++; touch(skeleton); }; // every pose of a person ends in one touch
    const walk = colleagueWalk(entry.id);
    installOfficePerson({ ...viewer, isInView }, map, { key: 'tuft', name: 'p', crowd, hz, entryOf: m => workersOf(m).find(({ id }) => id === entry.id), ...walk, hoursOf: () => day,
      routesOf: (...args) => { searches.push(1); return walk.routesOf(...args); } }, options);
  }, step);
  return { ...result, searches, poses };
}

test('OfficeDay_TheTvOutOfView_NobodyNeedsARouteUntilTheyComeIntoView', () => {
  let isInView = false;
  const { run, searches } = oneWorker(at('09:59:59'), { start: 600, end: 1100, breaks: [], offset: 0 }, { isInView: () => isInView });
  run(10);
  assert.equal(searches.length, 0);
  isInView = true;
  run(12);
  assert.equal(searches.length, 1);
});

test('OfficeDay_Poses_ComeAtFiveHertzSeatedAndTenWalking', () => {
  const sitting = oneWorker(at('11:00:00'), { start: 480, end: 1100, breaks: [], offset: 0 });
  sitting.run(0.5);
  sitting.poses.count = 0;
  sitting.run(4.5);
  assert.ok(sitting.poses.count >= 19 && sitting.poses.count <= 21, `${sitting.poses.count} poses in 4 s sitting`);
  const walking = oneWorker(at('10:59:59'), { start: 480, end: 1100, breaks: [660], offset: 0 });
  walking.run(2);
  walking.poses.count = 0;
  walking.run(6);
  assert.ok(walking.poses.count >= 38 && walking.poses.count <= 42, `${walking.poses.count} poses in 4 s walking`);
});

test('OfficeDay_APageOpenOvernight_TheSecondMorningAndItsBreaksAreLikeTheFirst', () => {
  const day = { start: 600, end: 1100, breaks: [610], offset: 0 }, [entry] = workersOf(map), dates = [];
  let skipped = 0;
  const { scene, run, inTheCabin, now } = office(at('09:59:58'), (viewer, options) => {
    const crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'crowd' }), walk = colleagueWalk(entry.id);
    installOfficePerson(viewer, map, { key: 'tuft', name: 'p', crowd, entryOf: m => workersOf(m).find(({ id }) => id === entry.id), ...walk, hoursOf: () => day,
      breakOf: (ways, part) => { dates.push(part.date); return walk.breakOf(ways, part); } }, { getTime: () => new Date(+options.getTime() + skipped) });
  }, 0.1);
  const person = scene.getObjectByName('p');
  const mornings = [0, 1].map(() => {
    const from = now();
    let rode = 0, last = null;
    run(from + 12 * 60, () => {
      const { x, z } = person.position;
      if (person.visible && inTheCabin(person)) rode++;
      if (person.visible && last) assert.ok(Math.hypot(x - last.x, z - last.z) < 0.75, `at ${x}, ${z}`);
      last = person.visible ? { x, z } : null;
    });
    skipped += 86_400_000 - (now() - from) * 1000;
    return rode;
  });
  assert.ok(mornings[0] > 10 && Math.abs(mornings[0] - mornings[1]) <= 2, `${mornings} steps in the cabin`);
  assert.equal(new Set(dates).size, 2);
});

test('OfficeDay_TwentyRideUpOneAfterTheOther_NoClockRoundingLosesOneOfThem', () => {
  const day = { start: 555, end: 1100, breaks: [], offset: 0 }, workers = workersOf(map).slice(0, 20);
  const { scene, run } = office(at('09:14:58'), (viewer, options) => {
    const crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'crowd' });
    workers.forEach((entry, i) => installOfficePerson(viewer, map, { key: 'tuft', name: `p${i}`, crowd, entryOf: m => workersOf(m).find(({ id }) => id === entry.id), ...colleagueWalk(entry.id), hoursOf: () => day }, options));
  }, 0.1);
  const people = workers.map((_, i) => scene.getObjectByName(`p${i}`));
  run(130, () => { for (const { name, position: { x }, rotation: { y } } of people) assert.ok(Number.isFinite(x) && Number.isFinite(y), `${name} is nowhere`); });
});
