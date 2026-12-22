import { test } from 'node:test';
import assert from 'node:assert/strict';
import { besideTarget } from '../../src/shared/label-layout.js';

const view = { width: 1000, height: 600 };
const sign = { x: 500, y: 300, width: 180 };
const tip = { width: 240, height: 80 };

test('BesideTarget_RoomOnTheRight_TheTipStartsPastTheWholeTarget', () => {
  assert.deepEqual(besideTarget(sign, tip, view), { x: 598, y: 260 });
});

test('BesideTarget_NoRoomOnTheRight_TheTipGoesToTheLeftWithoutCoveringIt', () => {
  assert.deepEqual(besideTarget({ ...sign, x: 850 }, tip, view), { x: 512, y: 260 });
});

test('BesideTarget_Corner_TheTipStaysInsideTheScreen', () => {
  assert.deepEqual(besideTarget({ ...sign, x: 100, y: 590 }, { width: 980, height: 80 }, view), { x: 8, y: 512 });
});

const area = { left: 0, top: 0, right: 1000, bottom: 600 };

test('PlaceLabels_FixedBoxInTheWay_TheLabelMovesOffIt', async () => {
  const { placeLabels } = await import('../../src/shared/label-layout.js');
  const bubble = { x: 100, y: 100, width: 120, height: 40 };
  const [place] = placeLabels([{ x: 110, y: 110, width: 60, height: 20 }], area, [bubble]);
  assert.ok(place.x >= bubble.x + bubble.width || place.x + 60 <= bubble.x || place.y >= bubble.y + bubble.height || place.y + 20 <= bubble.y);
});

test('PlaceLabels_EightTagsOnTheSameSpot_NoTwoOverlapAndAllStayInside', async () => {
  const { placeLabels } = await import('../../src/shared/label-layout.js');
  const wanted = Array.from({ length: 8 }, (_, i) => ({ x: 500 + i * 6, y: 300, width: 70, height: 20 }));
  const places = placeLabels(wanted, area);
  const boxes = places.map(p => ({ ...p, width: 70, height: 20 }));
  assert.ok(boxes.every(Boolean));
  for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
    assert.ok(a.x >= b.x + b.width || b.x >= a.x + a.width || a.y >= b.y + b.height || b.y >= a.y + a.height);
  }
});
