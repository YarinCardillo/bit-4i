// The visitors on the bundled map: they come by the elevator, stand at two to four places, leave by the elevator, never
// pop in or out, light the room they stand in, and are drawn by the staff's crowd.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map, officeTime } from '../support/office.js';
import { visitPlacesOf } from '../../src/scene/visit-places.js';
import { visitsOf } from '../../src/shared/visit-day.js';
import { FIGURE_PERSON_RADIUS } from '../../src/shared/agent-look.js';
import { LANDING, LIFT_DOOR, doorPoint } from '../../src/shared/elevator.js';
import { cellOf } from '../../src/shared/walk-grid.js';
import { MAX_ROOM_LEVELS } from '../../src/shared/room-occupancy.js';
import { THURSDAY, office } from './office-fixture.js';

const { createCrowd } = await import('../../src/viewer/crowd.js');
const { MAT } = await import('../../src/scene/materials.js');
const { installVisitors } = await import('../../src/viewer/visitors.js');
const { installOfficeStaff } = await import('../../src/viewer/office-staff.js');
const { installRoomLights } = await import('../../src/viewer/room-lights.js');

const visits = visitsOf(THURSDAY);
const mine = visits.find(({ partner, arrive }) => partner === null && arrive > 11 * 3600), { body } = mine;
const clock = (seconds, date = THURSDAY) => new Date(+officeTime('00:00:00', date) + seconds * 1000);
const alone = (viewer, options) => {
  const crowd = createCrowd({ scene: viewer.scene, material: MAT.person, name: 'crowd' });
  return { visitors: installVisitors(viewer, map, { ...options, crowd }) };
};

test('Visitors_OneVisit_ComesByTheElevatorStandsAtTwoToFourPlacesAndGoesDownAgain', () => {
  const { scene, run, inTheCabin } = office(clock(mine.arrive - 4), alone, 0.1);
  const person = scene.getObjectByName(`visitor-${body}`), changes = [], places = [];
  let was = person.visible, last = null, stillFor = 0;
  run(1);
  run(mine.stay + 400, () => {
    if (person.visible !== was) { was = person.visible; changes.push(inTheCabin(person)); }
    const isStill = person.visible && last && Math.hypot(person.position.x - last.x, person.position.z - last.z) < 0.005;
    stillFor = isStill ? stillFor + 0.1 : 0;
    if (stillFor >= 20 && stillFor < 20.1 && !inTheCabin(person)) places.push(person.position.clone());
    last = person.position.clone();
  });
  assert.deepEqual(changes, [true, true], 'seen once and gone once, both in the elevator');
  assert.ok(places.length >= 2 && places.length <= 4, `${places.length} places`);
});

test('Visitors_ThePair_WalkOneBehindTheOtherAndStandNearEachOther', () => {
  const lead = visits.find(({ partner, isFollower, arrive }) => partner !== null && !isFollower && arrive > 11 * 3600);
  const { scene, run, visitors } = office(clock(lead.arrive - 4), alone, 0.1);
  const [first, second] = [lead.body, visits[lead.partner].body].map(i => scene.getObjectByName(`visitor-${i}`));
  const apart = () => Math.hypot(first.position.x - second.position.x, first.position.z - second.position.z);
  const standing = [];
  run(1);
  run(lead.stay + 200, () => {
    const walking = visitors.walkers();
    if (walking.includes(first.position) && walking.includes(second.position)) standing.push(apart());
  });
  assert.ok(standing.length > 100, 'they are about together');
  assert.ok(standing.some(gap => gap > 0.4 && gap < 1.4), 'at a place they stand within a step of each other');
  assert.ok(standing.some(gap => gap > 1.5 || gap < 4) && Math.max(...standing) < 15, 'on the way one is a few seconds behind the other');
});

test('Visitors_OnTheDoorsAndTheLights_TheyCountAsPeopleOnFootAndLightTheRoomTheyStandIn', () => {
  const roomAt = x => (x < 0 ? 1 : 2);
  const levels = new Float32Array(MAX_ROOM_LEVELS);
  const { run, visitors, scene } = office(clock(mine.arrive - 4), (viewer, options) => {
    const result = alone(viewer, options);
    installRoomLights({ events: viewer.events, registry: { blocks: [], setScreensOn() {} }, localLights: { roomLevel: levels, roomAt, deskRooms: () => new Set([1, 2]) } },
      { zones: [] }, { getTime: options.getTime, peopleOf: () => [], walkersOf: () => result.visitors.walkers() });
    return result;
  }, 0.1);
  const person = scene.getObjectByName(`visitor-${body}`);
  let checked = 0, room = -1, since = 0;
  run(1);
  run(mine.stay, seconds => {
    if (!visitors.walkers().includes(person.position)) { room = -1; return; }
    const now = roomAt(person.position.x);
    if (now !== room) { room = now; since = seconds; }
    if (seconds - since < 1.5) return;
    checked++;
    assert.equal(levels[room], 1, `the room at ${person.position.x.toFixed(1)} is lit while they are in it`);
  });
  assert.ok(checked > 200, `${checked} checks: they are on foot while they stay`);
});

test('Visitors_AreDrawnByTheStaffsCrowd_OneMeshForAllOfThem', () => {
  const { scene, staff } = office(clock(11 * 3600), (viewer, options) => {
    const staff = installOfficeStaff(viewer, map, options);
    installVisitors(viewer, map, { ...options, crowd: staff.crowd });
    return { staff };
  });
  staff.crowd.update();
  assert.equal(scene.children.filter(child => child.name.startsWith('visitor-')).length, 10);
  const meshes = scene.children.filter(child => child.isSkinnedMesh);
  assert.deepEqual(meshes.map(({ name }) => name), ['staff-crowd'], 'staff and visitors are one mesh');
});

test('Visitors_AtNoon_NobodyBecomesVisibleOrHiddenExceptInTheElevator', () => {
  const { scene, run, inTheCabin } = office(clock(11.6 * 3600), alone, 0.2);
  run(20); // one search a frame: those already here when the page opens take their turns
  const people = scene.children.filter(child => child.name.startsWith('visitor-')), seen = new Map(people.map(person => [person, person.visible]));
  let changes = 0;
  run(30 * 60, () => {
    for (const person of people) {
      if (person.visible === seen.get(person)) continue;
      seen.set(person, person.visible);
      changes++;
      assert.ok(inTheCabin(person), `${person.name} ${person.visible ? 'appeared' : 'vanished'} at ${person.position.toArray().map(n => n.toFixed(1))}`);
    }
  });
  assert.ok(changes > 0, 'somebody came or went');
});

/** Runs the visits that begin in a window of a day to their end; `each` sees every visible visitor at every step. */
function follow(date, from, until, each) {
  const { scene, run, inTheCabin, viewer, now } = office(clock(from, date), (viewer, options) => ({ viewer, ...alone(viewer, options) }), 0.1);
  const own = visitsOf(date).filter(({ arrive }) => arrive > from && arrive < until).map(visit => ({ ...visit, figure: scene.getObjectByName(`visitor-${visit.body}`), ends: [] }));
  const { grid, places } = visitPlacesOf(map, viewer.registry.blocks), wasVisible = new Map();
  run(Math.max(...own.map(({ arrive, stay }) => arrive + stay)) - from + 620, () => {
    for (const visit of own) {
      const { figure, arrive, stay, ends } = visit, since = from + now() - arrive;
      if (since < 0 || since > stay + 610) continue;
      if (figure.visible) each(visit, figure.position, grid);
      if (figure.visible !== (wasVisible.get(visit) ?? false)) ends.push(inTheCabin(figure));
      wasVisible.set(visit, figure.visible);
    }
  });
  return { own, places };
}

/** Between the elevator and the floor of the office. */
const isByTheLift = ({ x, z }) => x < LANDING.x + 0.1 && z > doorPoint('B1').z - 1.5;

test('Visitors_PlacesAcrossAWallOrWithNoWay_NobodyWalksThroughAWallAndEveryoneLeavesByTheElevator', () => {
  const seen = new Set(), wall = map.zones.flatMap(({ blocks }) => blocks).find(({ kind }) => kind === 'wall').pos;
  const onTheFloor = ({ id }, { x, z }, grid) => {
    if (isByTheLift({ x, z })) return;
    seen.add(id);
    assert.ok(grid.cells[cellOf(grid, x, z)], `visitor of visit ${id} in a wall at ${x.toFixed(1)}, ${z.toFixed(1)}`);
  };
  const { own, places } = follow(THURSDAY, 10.4 * 3600, 10.62 * 3600, onTheFloor);
  assert.ok(own.length >= 3 && seen.size === own.length, 'a pair and one alone, at tables with a wall beside them');
  for (const { id, ends } of own) assert.deepEqual(ends, [true, true], `visit ${id}`);
  // A place nobody can reach: that stop is left out.
  const lost = visits.find(({ partner, stops, arrive }) => partner === null && arrive > 11 * 3600 && stops.at(-1).kind === 'roof'), { roof } = places, shutIn = { ...roof[0], x: wall[0], z: wall[2] };
  places.roof = roof.map(() => shutIn);
  const again = follow(THURSDAY, lost.arrive - 4, lost.arrive + 1, onTheFloor);
  places.roof = roof;
  assert.deepEqual(again.own.find(({ id }) => id === lost.id).ends, [true, true]);
});

test('Visitors_TheViewLeavesThemInTheCabin_TheyWalkOutAndTheElevatorIsFree', () => {
  let isAtTheLift = true;
  const { scene, run, inTheCabin, viewer } = office(clock(mine.arrive - 3), (viewer, options) => {
    viewer.isInView = ({ x, z }) => isAtTheLift && Math.hypot(x - LIFT_DOOR.x, z - LIFT_DOOR.z) < 12;
    return { viewer, ...alone(viewer, options) };
  }, 0.1);
  const person = scene.getObjectByName(`visitor-${body}`);
  run(4);
  assert.ok(person.visible && inTheCabin(person));
  isAtTheLift = false;
  run(14);
  assert.ok(person.visible && !inTheCabin(person), 'on their way');
  assert.equal(viewer.elevator.isRiding, false);
});

test('Visitors_ArrivingOutOfView_AreAlreadyWalkingWhenTheViewComesToTheElevator', () => {
  let isAtTheLift = false;
  const { scene, run } = office(clock(mine.arrive - 3), (viewer, options) => {
    viewer.isInView = ({ x, z }) => isAtTheLift && Math.hypot(x - LIFT_DOOR.x, z - LIFT_DOOR.z) < 12;
    return alone(viewer, options);
  }, 0.1);
  run(8);
  isAtTheLift = true;
  const person = scene.getObjectByName(`visitor-${body}`);
  assert.ok(person.visible);
  run(20, () => assert.ok(person.visible));
});

test('Visitors_TheClockJumpsWhileTheyRide_NobodyIsLeftInTheElevator', () => {
  for (const [seconds, to] of [[3.5, 23.5], [3.5, 8], [4.9, 23.5], [4.9, 8]]) {
    let jump = 0;
    const { scene, run, viewer } = office(clock(mine.arrive - 3), (viewer, options) => ({ viewer, ...alone(viewer, { getTime: () => new Date(+options.getTime() + jump) }) }), 0.1);
    run(seconds);
    assert.ok(viewer.elevator.isRiding);
    jump = (to * 3600 - mine.arrive) * 1000;
    run(seconds + 8);
    assert.equal(viewer.elevator.isRiding, false, `at ${seconds} s to ${to}:00`);
    assert.ok(!scene.getObjectByName(`visitor-${body}`).visible);
  }
});

test('Visitors_APair_BothSetOffFromTheirOwnPlaceWithoutAJumpOrAWall', () => {
  const last = new Map(), jumps = [];
  const { own } = follow(THURSDAY, 14.9 * 3600, 14.92 * 3600, ({ id, partner }, { x, z }, grid) => {
    const was = last.get(id);
    if (was && Math.hypot(x - was.x, z - was.z) > 0.3) jumps.push([id, partner, was, { x, z }]);
    last.set(id, { x, z });
    if (!isByTheLift({ x, z })) assert.ok(grid.cells[cellOf(grid, x, z)], `visit ${id} at ${x}, ${z}`);
  });
  assert.equal(own.length, 2);
  assert.deepEqual(jumps, []);
});

test('Visitors_ReducedMotion_TheyStandAtTheirFirstPlaceWhileTheVisitLastsAndNeverWalk', t => {
  const { matchMedia } = globalThis;
  globalThis.matchMedia = () => ({ matches: true });
  t.after(() => { globalThis.matchMedia = matchMedia; });
  const { scene, run, viewer } = office(clock(mine.arrive - 3), (viewer, options) => ({ viewer, ...alone(viewer, options) }), 0.2);
  const person = scene.getObjectByName(`visitor-${body}`), spots = new Set();
  let shown = 0;
  run(mine.stay + 60, () => {
    assert.equal(viewer.elevator.isRiding, false);
    if (!person.visible) return;
    shown += 0.2;
    spots.add([person.position.x, person.position.z, person.rotation.y].join());
  });
  assert.equal(spots.size, 1);
  assert.ok(Math.abs(shown - mine.stay) < 2, `${shown} s of ${mine.stay}`);
  assert.equal(person.visible, false);
});

const { installColleagues } = await import('../../src/viewer/colleagues.js');

const clockOf = seconds => new Date(seconds * 1000).toISOString().slice(11, 19);

/** The pairs on their feet and standing still at once, at least one a visitor, nearer than two people need, in a stretch of a day. */
function standingTooNear(date, from, until, { isStill = false, step = 0.5 } = {}) {
  const { matchMedia } = globalThis;
  globalThis.matchMedia = () => ({ matches: isStill });
  try {
    const { scene, run, staff, colleagues, visitors } = office(clock(from, date), (viewer, options) => {
      const staff = installOfficeStaff(viewer, map, options);
      return { staff, colleagues: installColleagues(viewer, map, options), ...alone(viewer, { ...options, crowd: staff.crowd }) };
    }, step);
    const names = new Map(), before = new Map(), found = new Map();
    run(1);
    for (const { name, position } of scene.children) if (/^(staff|colleague|visitor)-/.test(name)) names.set(position, name);
    run(until - from, seconds => {
      const people = [...staff.walkers(), ...colleagues.walkers(), ...visitors.walkers()].filter(position => names.has(position) && !isByTheLift(position));
      const standing = people.filter(position => before.has(position) && Math.hypot(position.x - before.get(position).x, position.z - before.get(position).z) < 0.002);
      before.clear();
      for (const position of people) before.set(position, { x: position.x, z: position.z });
      for (const [i, a] of standing.entries()) {
        for (const b of standing.slice(i + 1)) {
          const [one, two] = [names.get(a), names.get(b)].sort(), apart = Math.hypot(a.x - b.x, a.z - b.z);
          if ((one.startsWith('visitor-') || two.startsWith('visitor-')) && apart < 2 * FIGURE_PERSON_RADIUS - 1e-6) found.set(`${one} ${two}`, `${one} and ${two} at ${clockOf(from + seconds)}, ${apart.toFixed(2)} m, at ${a.x.toFixed(1)} ${a.z.toFixed(1)}`);
        }
      }
    });
    return [...found.values()];
  } finally {
    globalThis.matchMedia = matchMedia;
  }
}

// The busiest hours of one day, to be quick: whole days of five dates were run by hand when the spots were made.
const DATE = '2026-12-22', FROM = 11.5 * 3600, UNTIL = 14 * 3600;

test('Visitors_InTheBusyHours_NobodyStandsNearerToAnotherThanTwoPeopleNeed', () => {
  assert.deepEqual(standingTooNear(DATE, FROM, UNTIL), []);
});

test('Visitors_InTheBusyHoursWithReducedMotion_NobodyStandsNearerToAnotherThanTwoPeopleNeed', () => {
  assert.deepEqual(standingTooNear(DATE, FROM, UNTIL, { isStill: true, step: 20 }), []);
});
