import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map } from '../support/office.js';
import { isOver } from '../../src/shared/agent-places.js';
import { mugSpotOf } from '../../src/shared/mug-spot.js';
import { workersOf } from '../../src/shared/office-workers.js';

const chairs = new Map(map.zones.flatMap(zone => zone.blocks).map(block => [block.id, block]));
const desks = map.zones.flatMap(zone => zone.blocks).filter(block => block.kind === 'desk');

test('MugSpot_OfTheInventedWorkers_IsOnTheirDeskTop', () => {
  const placed = workersOf(map).filter(({ chairId }) => chairId).map(({ id, chairId }) => {
    const chair = chairs.get(chairId);
    return mugSpotOf(map, { x: chair.pos[0], z: chair.pos[2] }, (chair.rot ?? 0) * Math.PI / 180, id);
  });
  const spots = placed.filter(Boolean);
  assert.ok(spots.length > placed.length / 2, `${spots.length} of ${placed.length} have a desk top`);
  for (const spot of spots) {
    assert.equal(spot.y, 0.76);
    assert.ok(desks.some(desk => isOver(desk, spot)));
  }
});

test('MugSpot_NoDeskInFront_IsNull', () => {
  assert.equal(mugSpotOf({ zones: [{ blocks: [] }] }, { x: 0, z: 0 }, 0, 'a'), null);
});
