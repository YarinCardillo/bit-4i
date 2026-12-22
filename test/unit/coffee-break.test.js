// A coffee break: to the coffee machine or the kitchen counter, standing there facing it for 30 to 60 seconds, back with a
// mug that stands on the desk, steams for a quarter of an hour and stays until its owner leaves. One mesh for all the mugs and
// one for all the steam, the same on every screen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map, officeTime } from '../support/office.js';
import { coffeeSpotsOf } from '../../src/shared/coffee-spots.js';
import { colleagueDay } from '../../src/shared/colleague-day.js';
import { mugSpotOf } from '../../src/shared/mug-spot.js';
import { workersOf } from '../../src/shared/office-workers.js';
import { THURSDAY, at, office } from './office-fixture.js';

const { installOfficeStaff } = await import('../../src/viewer/office-staff.js');
const { MUG, installOfficeMugs } = await import('../../src/viewer/office-mugs.js');

const withMugs = (viewer, options) => {
  let staff;
  const mugs = installOfficeMugs(viewer, map, { capacity: workersOf(map).length, walkersOf: () => staff?.walkers() ?? [] });
  staff = installOfficeStaff(viewer, map, { ...options, mugs });
  return { staff, mugs };
};
const clock = minute => new Date(+officeTime('00:00:00', THURSDAY) + minute * 60_000);

// A worker with a coffee break in the morning and the break itself.
const blocks = new Map(map.zones.flatMap(zone => zone.blocks).map(block => [block.id, block]));
const spotOfWorker = ({ id, chairId }) => { const chair = blocks.get(chairId); return chair && mugSpotOf(map, { x: chair.pos[0], z: chair.pos[2] }, (chair.rot ?? 0) * Math.PI / 180, id); };
const [coffeeWorker, coffeeStart] = workersOf(map).filter(spotOfWorker).flatMap(entry => {
  const day = colleagueDay(entry.id), hours = day.hoursOf(THURSDAY);
  return hours.breaks.filter(start => start > 600 && start < 720 && day.kindOf(THURSDAY, start) === 'coffee').map(start => [entry, start]);
})[0];
const day = colleagueDay(coffeeWorker.id), { offset } = day.hoursOf(THURSDAY), stand = day.standOf(THURSDAY, coffeeStart).seconds;
const breakAt = seconds => new Date(+clock(coffeeStart) + (offset + seconds) * 1000);

const instances = mesh => Array.from({ length: mesh.count }, (_, i) => {
  const matrix = new (mesh.matrix.constructor)();
  mesh.getMatrixAt(i, matrix);
  return matrix.elements.slice(12, 15).map(v => +v.toFixed(3)).join() + (matrix.elements[0] === 0 ? 'h' : '');
});

test('CoffeeBreak_Worker_StandsAtTheMachineOrTheCounterFacingItForTheirStandThenWalksBackWithAMug', () => {
  const spots = coffeeSpotsOf(map), { scene, run, mugs } = office(breakAt(-5), withMugs);
  const person = scene.getObjectByName(`staff-${coffeeWorker.id}`);
  const spotOf = () => spots.find(({ x, z }) => Math.hypot(person.position.x - x, person.position.z - z) < 0.25);
  let reachedAt = null, spot, handFrames = 0;
  const hands = () => instances(mugs.mugs).filter((text, i) => i % 2 && !text.endsWith('h')).length;
  run(0.5);
  run(300, seconds => {
    if (reachedAt === null && spotOf()) { reachedAt = seconds; spot = spotOf(); }
    if (reachedAt !== null && seconds > reachedAt + stand && hands()) handFrames++;
  });
  assert.ok(reachedAt !== null && reachedAt < 150, 'they reach the machine or the counter');
  assert.ok(['machine', 'counter'].includes(spot.kind));
  assert.ok(handFrames > 20, `${handFrames} frames with a mug in a hand on the way back`);
});

test('CoffeeBreak_AtTheSpot_FaceItAndStayForTheirStand', () => {
  const spots = coffeeSpotsOf(map), { scene, run } = office(breakAt(-5), withMugs, 0.1);
  const person = scene.getObjectByName(`staff-${coffeeWorker.id}`);
  const spotOf = () => spots.find(({ x, z }) => Math.hypot(person.position.x - x, person.position.z - z) < 0.25);
  let reachedAt = null, spot, lastThere = 0, facing = null;
  run(0.5);
  run(300, seconds => {
    if (reachedAt === null && spotOf()) { reachedAt = seconds; spot = spotOf(); }
    if (reachedAt !== null && spotOf()) lastThere = seconds;
    if (reachedAt !== null && Math.abs(seconds - reachedAt - stand / 2) < 0.05) {
      const toward = Math.atan2(spot.face.x - spot.x, spot.face.z - spot.z);
      facing = Math.abs(Math.atan2(Math.sin(toward - person.rotation.y), Math.cos(toward - person.rotation.y)));
    }
  });
  const wasThereAt = lastThere - reachedAt;
  assert.ok(Math.abs(wasThereAt - stand) < 3, `${wasThereAt.toFixed(1)} s at the spot, their stand is ${stand} s`);
  assert.ok(facing < 0.3, `facing it, ${facing} rad off`);
});

test('CoffeeBreak_TheMugs_AreOneMeshAndTheSteamOne', () => {
  const { scene } = office(at('11:20:00'), withMugs);
  assert.equal(scene.children.filter(({ name }) => name === 'office-mugs').length, 1);
  assert.equal(scene.children.filter(({ name }) => name === 'office-steam').length, 1);
});

test('CoffeeBreak_TwoPagesAtTheSameTime_ShowTheSameMugsAndSteam', () => {
  const pages = [0, 1].map(() => {
    const page = office(at('11:20:00'), withMugs);
    page.run(2);
    return page;
  });
  const [a, b] = pages.map(({ mugs }) => mugs);
  assert.deepEqual(instances(a.mugs), instances(b.mugs));
  assert.equal(a.steamed, b.steamed);
  assert.ok(instances(a.mugs).some(text => !text.endsWith('h')), 'some mugs stand on desks at 11:20');
});

const mugOfWorker = seconds => {
  const page = office(breakAt(seconds), withMugs), spot = spotOfWorker(coffeeWorker), index = workersOf(map).findIndex(({ id }) => id === coffeeWorker.id) * 2;
  page.run(14); // one search a frame: forty people take their turns
  const where = (mesh, y) => instances(mesh).some(text => text === [spot.x, y, spot.z].map(v => +v.toFixed(3)).join());
  return { isOnDesk: !instances(page.mugs.mugs)[index].endsWith('h'), isSteaming: where(page.mugs.steam, spot.y + MUG.height) };
};

test('CoffeeBreak_TheMug_SteamsTwentyFiveMinutesAfterTheyAreBackThenStaysUntilTheyLeave', () => {
  const MINUTE = 60;
  assert.equal(mugOfWorker(5).isSteaming, false, 'on their way, the new coffee is not there yet');
  assert.deepEqual(mugOfWorker(7 * MINUTE), { isOnDesk: true, isSteaming: true });
  assert.deepEqual(mugOfWorker(12 * MINUTE), { isOnDesk: true, isSteaming: true });
  assert.deepEqual(mugOfWorker(33 * MINUTE), { isOnDesk: true, isSteaming: false }, 'twenty-five minutes on, the steam is gone and the mug stays');
  const { end } = day.hoursOf(THURSDAY);
  assert.deepEqual(mugOfWorker((end - coffeeStart) * MINUTE + 10 * MINUTE), { isOnDesk: false, isSteaming: false }, 'gone with their owner');
});
