// Some breaks and lunches go to the roof garden: standing by a bench or a table, by day.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map, officeTime } from '../support/office.js';
import { colleagueDay } from '../../src/shared/colleague-day.js';
import { workersOf } from '../../src/shared/office-workers.js';
import { THURSDAY, office } from './office-fixture.js';

const { installOfficeStaff } = await import('../../src/viewer/office-staff.js');
const { roofStandsOf } = await import('../../src/scene/roof-spots.js');

const clock = minute => new Date(+officeTime('00:00:00', THURSDAY) + minute * 60_000);
const [worker, start, isLunch] = workersOf(map).flatMap(entry => {
  const day = colleagueDay(entry.id), hours = day.hoursOf(THURSDAY);
  return hours.breaks.filter(minute => day.kindOf(THURSDAY, minute) === 'roof').map(minute => [entry, minute, minute === hours.roofLunch]);
})[0];
const day = colleagueDay(worker.id), { offset } = day.hoursOf(THURSDAY);

test('RoofBreak_ABreakOrLunchOnTheRoof_EndsByABenchOrTableAndStandsForItsTime', () => {
  const { scene, run, blocks } = office(new Date(+clock(start) + (offset - 5) * 1000), (viewer, options) => (installOfficeStaff(viewer, map, options), { blocks: viewer.registry.blocks }), 0.5);
  const { stands } = roofStandsOf(map, blocks);
  const person = scene.getObjectByName(`staff-${worker.id}`);
  const standAt = () => stands.find(({ x, z }) => Math.hypot(person.position.x - x, person.position.z - z) < 0.3);
  let reachedAt = null, lastAt = null;
  run(0.5);
  run(300 + day.standOf(THURSDAY, start).seconds, seconds => {
    if (standAt()) { reachedAt ??= seconds; lastAt = seconds; }
  });
  assert.ok(reachedAt !== null, 'they reach a bench or a table of the roof');
  assert.ok(lastAt - reachedAt >= day.standOf(THURSDAY, start).seconds - 3, `stand ${lastAt - reachedAt} s`);
  assert.ok(isLunch === (day.hoursOf(THURSDAY).roofLunch === start));
});

test('RoofBreak_AMapWithoutRoofStands_HasNone', () => {
  assert.deepEqual(roofStandsOf({ zones: [{ blocks: [] }] }, []).stands, []);
});
