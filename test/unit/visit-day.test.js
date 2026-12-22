// The visitors of a day: ten bodies that come and go from 9:00 to 19:30 on a working day, three visits at the weekend.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { VISITOR_BODIES, visitAt, visitorsAround, visitsOf } from '../../src/shared/visit-day.js';

const WEEKDAY = '2026-12-17', SATURDAY = '2026-12-19';
const DATES = Array.from({ length: 200 }, (_, i) => new Date(Date.UTC(2026, 0, 5 + i * 7 / 5 + (i % 5))).toISOString().slice(0, 10)).filter(date => ![0, 6].includes(new Date(date).getUTCDay()));
const MINUTE = 60;
const LONGEST_OVERRUN = 600; // MOST_LATE of visitors.js

test('VisitDay_Weekday_SomebodyComesEveryFewMinutes_TheWeekendHasThree', () => {
  for (const date of DATES.slice(0, 40)) assert.ok(visitsOf(date).length >= 70 && visitsOf(date).length <= 130, `${date}: ${visitsOf(date).length}`);
  assert.equal(visitsOf(SATURDAY).length, 3);
  assert.equal(visitsOf('2026-12-20').length, 3);
});

test('VisitDay_OneBody_IsGoneWellBeforeItComesBackAsTheNextVisitor', () => {
  for (const date of DATES.slice(0, 40)) for (let body = 0; body < VISITOR_BODIES; body++) {
    const own = visitsOf(date).filter(visit => visit.body === body);
    for (let i = 1; i < own.length; i++) assert.ok(own[i].arrive - own[i - 1].arrive - own[i - 1].stay > LONGEST_OVERRUN, `${date} ${body}`);
    assert.equal(visitAt(date, body, own[0].arrive - 1), undefined);
    assert.equal(visitAt(date, body, own[1].arrive + 5), own[1]);
  }
});

test('VisitDay_EachVisitor_ComesBetweenNineAndHalfPastSevenAndStaysFifteenToFiftyMinutes', () => {
  for (const date of DATES.slice(0, 60)) {
    for (const { arrive, stay } of visitsOf(date)) {
      assert.ok(arrive >= 9 * 60 * MINUTE && arrive + stay <= 19.5 * 60 * MINUTE, `${date} ${arrive / 3600}`);
      assert.ok(stay >= 15 * MINUTE && stay <= 50 * MINUTE);
    }
  }
});

test('VisitDay_FromTenToSix_FourToSevenAreAroundOnAverageAndItIsHardlyEverEmpty', () => {
  assert.ok(DATES.length >= 150);
  for (let hour = 10.5; hour <= 18; hour += 0.5) {
    const counts = DATES.map(date => visitorsAround(date, hour * 3600)), mean = counts.reduce((a, b) => a + b, 0) / counts.length;
    assert.ok(mean >= 4 && mean <= 7, `${hour}: ${mean}`);
    assert.ok(counts.filter(count => count < 2).length <= counts.length * 0.05, `${hour}: often empty`);
  }
});

test('VisitDay_SixBodiesComeAlone_TheOthersInPairsWhoArriveTogether', () => {
  const visits = DATES.flatMap(visitsOf), paired = visits.filter(({ partner }) => partner !== null);
  assert.ok(paired.length > 0 && paired.length < visits.length / 2);
  for (const visit of paired) {
    const other = visitsOf(visit.date)[visit.partner];
    assert.equal(other.partner, visit.id);
    assert.equal(other.stay, visit.stay);
    assert.deepEqual(other.stops, visit.stops);
    assert.ok(Math.abs(other.arrive - visit.arrive) <= 5);
  }
});

test('VisitDay_Visits_StopTwoToFourTimesTheReceptionFirstAndTheRoofOnlyByDay', () => {
  for (const date of DATES.slice(0, 40)) {
    for (const { stops, arrive } of visitsOf(date)) {
      assert.ok(stops.length >= 2 && stops.length <= 4);
      assert.equal(stops[0].kind, 'reception');
      assert.ok(stops.every((stop, i) => i === 0 || stop.kind !== stops[i - 1].kind));
      if (stops.some(({ kind }) => kind === 'roof')) assert.ok(arrive >= 10 * 3600 && arrive < 16 * 3600);
      assert.ok(stops.every(({ seconds }) => seconds >= 2 * MINUTE));
    }
  }
});

test('VisitDay_SameDate_SameVisitors', () => {
  assert.deepEqual(visitsOf(WEEKDAY), visitsOf(WEEKDAY));
  assert.notDeepEqual(visitsOf(WEEKDAY).map(({ arrive }) => arrive), visitsOf('2026-12-16').map(({ arrive }) => arrive));
});
