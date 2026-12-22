// Everybody's working day: in by the elevator in the morning at their own minute, a few walks to a stop an hour, a
// lunch out for half of them, out in the evening, a few at the weekend. A pure function of the seed and the time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeTime } from '../support/office.js';
import { colleagueDay, colleagueStops } from '../../src/shared/colleague-day.js';
import { dayState, partOfDay } from '../../src/shared/receptionist-day.js';

const SEEDS = ['desk-a', 'desk-b', 'desk-c'];
const THURSDAY = '2026-12-17', SATURDAY = '2026-12-19';
const at = (date, clock) => officeTime(clock, date);
const hoursOf = seed => colleagueDay(seed).hoursOf;

// Arrivals spread from 7:30 to 9:30, departures from 17:30 to 23:00.
const WEEK = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18'];
const MANY = Array.from({ length: 2000 }, (_, i) => `desk-${i}`);
const share = (days, test) => days.filter(test).length / days.length;
const everyDay = pick => MANY.flatMap(seed => WEEK.map(date => pick(hoursOf(seed)(date))));

test('ColleagueDay_Weekday_ArrivesBetweenHalfPastSevenAndHalfPastNineEvenly', () => {
  const starts = everyDay(({ start }) => start);
  assert.ok(Math.min(...starts) >= 450 && Math.max(...starts) < 570);
  for (const [from, to] of [[450, 480], [480, 510], [510, 540], [540, 570]]) assert.ok(Math.abs(share(starts, m => m >= from && m < to) - 0.25) < 0.03);
});

test('ColleagueDay_Weekday_LeavesBetweenHalfPastFiveAndElevenMostEarly', () => {
  const ends = everyDay(({ end }) => end);
  assert.ok(Math.min(...ends) >= 1050 && Math.max(...ends) <= 1380);
  assert.ok(Math.abs(share(ends, m => m <= 18 * 60 + 52) - 0.5) < 0.05, 'half gone by 18:52');
  assert.ok(Math.abs(share(ends, m => m <= 21 * 60 + 57) - 0.9) < 0.03, 'nine in ten by 21:57');
});

test('ColleagueDay_Weekday_HalfGoOutForLunchForAnHourAtMost', () => {
  const days = everyDay(hours => hours);
  // A third of the lunches are eaten on the roof, so they stay in the building.
  const lunches = days.filter(({ lunch, roofLunch }) => lunch || roofLunch);
  assert.ok(Math.abs(lunches.length / days.length - 0.5) < 0.05);
  for (const { lunch: { out, back } } of days.filter(({ lunch }) => lunch)) assert.ok(out >= 735 && out <= 825 && back - out >= 35 && back - out <= 65);
});

test('ColleagueDay_Breaks_NeverStartWithinTwentyMinutesOfLeaving', () => {
  for (const { breaks, end, lunch } of everyDay(hours => hours)) {
    assert.ok(breaks.every(minute => minute <= end - 20 && (!lunch || minute <= lunch.out - 20 || minute > lunch.back)));
  }
});

test('ColleagueDay_EverybodyHasHisOwnSecond', () => {
  const offsets = everyDay(({ offset }) => offset);
  assert.ok(Math.min(...offsets) >= 0 && Math.max(...offsets) < 60 && new Set(offsets).size === 60);
  const shifted = hoursOf('desk-a')(THURSDAY), { offset } = shifted;
  const clock = minute => new Date(+at(THURSDAY, '00:00') + minute * 60_000);
  assert.equal(partOfDay(new Date(+clock(shifted.start) + (offset - 1) * 1000), hoursOf('desk-a')).name, 'away');
  assert.equal(partOfDay(new Date(+clock(shifted.start) + offset * 1000), hoursOf('desk-a')).name, 'arrival');
});

test('ColleagueDay_Weekend_AboutOneInEightComesFromTenToSix', () => {
  const days = MANY.map(seed => hoursOf(seed)(SATURDAY));
  const coming = days.filter(Boolean);
  assert.ok(Math.abs(coming.length / days.length - 1 / 8) < 0.03);
  for (const { start, end } of coming) assert.equal([start, end].join(), '600,1080');
  assert.notDeepEqual(MANY.map(seed => hoursOf(seed)('2026-12-20')).map(Boolean), days.map(Boolean), 'another day, other people');
});

test('ColleagueDay_LunchTime_AreAwayAndBackByTheElevator', () => {
  const seed = MANY.find(seed => hoursOf(seed)(THURSDAY).lunch), { lunch, offset } = hoursOf(seed)(THURSDAY);
  const clock = minute => new Date(+at(THURSDAY, '00:00') + minute * 60_000 + offset * 1000);
  assert.equal(partOfDay(clock(lunch.out), hoursOf(seed)).name, 'departure');
  assert.equal(partOfDay(clock(lunch.back - 1), hoursOf(seed)).name, 'departure');
  assert.equal(partOfDay(clock(lunch.back), hoursOf(seed)).name, 'arrival');
});

test('ColleagueDay_SameSeedAndDate_IsTheSameDay', () => {
  assert.deepEqual(hoursOf('desk-a')(THURSDAY), hoursOf('desk-a')(THURSDAY));
});

test('ColleagueDay_BeforeTheFirstArrivalAndAfterTheLastDeparture_AreAwayAndGone', () => {
  for (const seed of SEEDS) {
    assert.equal(partOfDay(at(THURSDAY, '07:20:00'), hoursOf(seed)).name, 'away');
    assert.equal(partOfDay(at(THURSDAY, '23:30:00'), hoursOf(seed)).name, 'departure');
  }
});

test('ColleagueDay_DuringTheDay_SomeoneGetsUpSeveralTimesAnHour', () => {
  const starts = SEEDS.flatMap(seed => hoursOf(seed)(THURSDAY).breaks);
  assert.ok(starts.filter(minute => minute >= 600 && minute < 660).length >= 2, 'between ten and eleven');
  assert.ok(starts.filter(minute => minute >= 840 && minute < 900).length >= 2, 'between two and three');
  for (const seed of SEEDS) {
    const { end, breaks } = hoursOf(seed)(THURSDAY);
    assert.ok(breaks.every(minute => minute < end - 15), 'back at the desk before the evening');
  }
});

test('ColleagueDay_AWalk_StandsAtAStopForTheirOwnTime', () => {
  const stop = MANY.flatMap(seed => hoursOf(seed)(THURSDAY).breaks.map(start => [seed, start])).find(([seed, start]) => colleagueDay(seed).kindOf(THURSDAY, start) === 'stop');
  const { seconds } = colleagueDay(stop[0]).standOf(THURSDAY, stop[1]);
  assert.ok(seconds >= 40 && seconds <= 120);
  assert.deepEqual(colleagueStops('desk-a', THURSDAY, 660), colleagueStops('desk-a', THURSDAY, 660));
  assert.equal(new Set(colleagueStops('desk-a', THURSDAY, 660)).size, 6, 'every stop once, as the way round');
});

test('DayState_ABreakWithItsOwnStand_StandsThereForThatLong', () => {
  const route = [{ x: 0, z: 0 }, { x: 1, z: 0 }, { x: 5, z: 0 }];
  const stand = { seconds: 50, activity: 'standing' };
  assert.equal(dayState('break', 1 + 4 + 10, { toStop: route }, 1, stand).activity, 'standing');
  assert.equal(dayState('break', 2 * 5 + 50 - 0.5, { toStop: route }, 1, stand).seated, 0.5);
  assert.equal(dayState('break', 2 * 5 + 50, { toStop: route }, 1, stand), null);
});

const breakKinds = () => MANY.slice(0, 600).flatMap(seed => WEEK.flatMap(date => {
  const day = colleagueDay(seed), hours = day.hoursOf(date);
  return hours.breaks.map(start => ({ seed, date, start, kind: day.kindOf(date, start), stand: day.standOf(date, start).seconds }));
}));

test('ColleagueDay_Breaks_AboutHalfGoForACoffeeStandingThirtyToSixtySeconds', () => {
  const breaks = breakKinds(), coffees = breaks.filter(({ kind }) => kind === 'coffee');
  assert.ok(Math.abs(coffees.length / breaks.length - 0.5) < 0.04, `${coffees.length} of ${breaks.length}`);
  for (const { stand } of coffees) assert.ok(stand >= 30 && stand <= 60);
});

test('ColleagueDay_RoofBreaks_AreByDayOnlyAndSomeLunchesStayOnTheRoof', () => {
  const breaks = breakKinds(), roof = breaks.filter(({ kind }) => kind === 'roof');
  assert.ok(roof.length > breaks.length / 20, 'some breaks go up');
  for (const { start } of roof) assert.ok(start >= 600 && start < 960, `${start} is by day`);
  const lunches = MANY.slice(0, 600).flatMap(seed => WEEK.map(date => colleagueDay(seed).hoursOf(date))).filter(hours => hours.roofLunch);
  assert.ok(lunches.length > 100, 'some lunches are on the roof');
  for (const hours of lunches) {
    assert.ok(!hours.lunch && hours.breaks.includes(hours.roofLunch), 'they stay in the building: the lunch is a break');
    assert.ok(hours.roofLunch >= 735 && hours.roofLunch <= 825);
  }
});

test('ColleagueDay_ARoofLunch_StandsFifteenToTwentyFiveMinutes', () => {
  const [seed, date] = MANY.flatMap(seed => WEEK.map(date => [seed, date])).find(([seed, date]) => hoursOf(seed)(date).roofLunch);
  const { seconds } = colleagueDay(seed).standOf(date, hoursOf(seed)(date).roofLunch);
  assert.ok(seconds >= 900 && seconds <= 1500);
});
