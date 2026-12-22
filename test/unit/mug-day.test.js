// The mug of a person's day: in the hand on the way back from a coffee, on the desk after it, steaming for fifteen minutes,
// there until they leave for the day. A pure function of the day, the part of it and the walk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { STEAM_SECONDS, mugOf } from '../../src/shared/mug-day.js';

const hours = { start: 480, end: 1100, breaks: [600, 700, 800], offset: 0 };
const coffee = new Set([600, 800]);
const isCoffee = start => coffee.has(start);
const trip = { returnAt: 100, backAt: 130 };
const during = (name, start, elapsed, withTrip = trip) => mugOf({ hours, part: { name, start, elapsed }, isCoffee, trip: withTrip });

test('Mug_BeforeTheFirstCoffee_IsNowhere', () => {
  assert.deepEqual(during('arrival', 480, 3000), { isOnDesk: false, isSteaming: false, isInHand: false });
  assert.equal(during('break', 600, 50).isOnDesk, false);
});

test('Mug_OnTheWayBack_IsInTheHandThenOnTheDeskSteaming', () => {
  assert.equal(during('break', 600, 99).isInHand, false);
  assert.deepEqual(during('break', 600, 110), { isOnDesk: false, isSteaming: false, isInHand: true });
  assert.deepEqual(during('break', 600, 131), { isOnDesk: true, isSteaming: true, isInHand: false });
});

test('Mug_Steams15MinutesAfterTheyAreBack_ThenStaysWithoutSteam', () => {
  assert.equal(STEAM_SECONDS, 1500);
  assert.equal(during('break', 600, 130 + 899).isSteaming, true);
  assert.deepEqual(during('break', 600, 130 + 1500), { isOnDesk: true, isSteaming: false, isInHand: false });
  assert.equal(during('arrival', 480, 5000).isOnDesk, false, 'a part of its own: the coffee before it is the one after');
  assert.deepEqual(during('break', 700, 400, null), { isOnDesk: true, isSteaming: false, isInHand: false });
});

test('Mug_GoneWhenTheirOwnerLeavesForTheDayButNotForLunch', () => {
  assert.equal(during('departure', 1100, 5).isOnDesk, false);
  assert.equal(during('away', 0, 0).isOnDesk, false);
  assert.equal(during('departure', 750, 5).isOnDesk, true, 'a lunch out');
});

test('Mug_AnotherCoffee_LeavesTheOldMugOnTheDeskAndABrewedOneInTheHand', () => {
  assert.deepEqual(during('break', 800, 110), { isOnDesk: true, isSteaming: false, isInHand: true });
});

test('Mug_AWalkWhoseWayIsNotKnown_ShowsNoSteam', () => {
  assert.deepEqual(during('break', 600, 400, null), { isOnDesk: false, isSteaming: false, isInHand: false });
});
