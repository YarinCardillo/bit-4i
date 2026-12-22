// The walk grids and the seats of a map are derived once per edit, not once per call: more people ask for them more often.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map as bundled } from '../support/office.js';
import { resolveRole } from '../../server/map-roles.js';
import { departureRoute } from '../../src/shared/elevator.js';
import { applyOps } from '../../src/shared/map-ops.js';
import { coffeeSpotsOf } from '../../src/shared/coffee-spots.js';
import { colleagueRoutes } from '../../src/scene/receptionist-routes.js';

/** A copy of the map that counts how many times its zones are read: a derived grid is read from the map only once. */
function watched() {
  const map = structuredClone(bundled), reads = { count: 0 };
  let zones = map.zones;
  Object.defineProperty(map, 'zones', { get() { reads.count++; return zones; }, set(next) { zones = next; }, enumerable: true });
  return { map, reads };
}
const FROM = { x: 6, z: 3 };

test('DepartureRoute_CalledAgain_ReusesTheGridUntilTheMapIsEdited', () => {
  const { map, reads } = watched();
  const first = departureRoute(map, FROM);
  assert.ok(first);
  reads.count = 0;
  assert.deepEqual(departureRoute(map, FROM), first);
  assert.equal(reads.count, 1, 'only the key');
  const chair = map.zones.flatMap(({ blocks }) => blocks).find(({ kind }) => kind === 'chair');
  applyOps(map, [{ op: 'update', id: chair.id, set: { pos: [chair.pos[0] + 0.01, chair.pos[1], chair.pos[2]] } }]);
  reads.count = 0;
  departureRoute(map, FROM);
  assert.ok(reads.count > 1, 'the edit made a new grid');
});

test('ColleagueRoutes_CalledAgain_ReusesTheGridUntilTheMapIsEdited', () => {
  const { map, reads } = watched();
  colleagueRoutes(map, FROM, 0);
  reads.count = 0;
  colleagueRoutes(map, FROM, 0);
  assert.equal(reads.count, 1, 'only the key');
  applyOps(map, [{ op: 'update', id: map.zones[1].blocks.find(({ kind }) => kind === 'chair').id, set: { rot: 91 } }]);
  reads.count = 0;
  colleagueRoutes(map, FROM, 0);
  assert.ok(reads.count > 1);
});

test('ResolveRole_AfterAnEditOfTheMap_NeverGivesARemovedChair', () => {
  const map = structuredClone(bundled);
  for (const block of map.zones.flatMap(zone => zone.blocks)) delete block.role;
  const { objectId } = resolveRole(map, 'seat');
  assert.ok(objectId);
  assert.equal(resolveRole(map, 'seat').objectId, objectId);
  applyOps(map, [{ op: 'remove', id: objectId }]);
  const next = resolveRole(map, 'seat').objectId;
  assert.ok(next && next !== objectId, `${next} was given instead of the removed ${objectId}`);
});

test('ColleagueRoutes_ToNearest_TriesTheSpotNearestInAStraightLineAndOnlyThenTheNext', () => {
  const spots = coffeeSpotsOf(bundled), near = ([a, b]) => Math.hypot(a.x - FROM.x, a.z - FROM.z) <= Math.hypot(b.x - FROM.x, b.z - FROM.z) ? a : b;
  const routes = colleagueRoutes(bundled, FROM, 0);
  assert.equal(routes.toNearest(spots)?.spot, near(spots));
  assert.equal(routes.toNearest([{ x: 1e5, z: 1e5 }, ...spots])?.spot, near(spots), 'the one with no way is passed over');
  assert.equal(routes.toNearest([{ x: 1e5, z: 1e5 }]), null);
});
