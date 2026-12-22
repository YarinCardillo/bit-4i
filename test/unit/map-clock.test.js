import { test } from 'node:test';
import { office } from '../support/office.js';
import { setOffice } from '../../src/shared/office.js';
import { serializeView } from '../../src/viewer/view-state.js';
import assert from 'node:assert/strict';
import { clockState, clockPins, shownTime, startMapClock } from '../../src/viewer/map-clock.js';

const state = (iso) => clockState(new Date(iso));
const pins = (query) => clockPins(new URLSearchParams(query));

test('solar noon follows the solstices and equinox, with the sun due south', () => {
  for (const [iso, elevation] of [
    ['2026-06-21T12:38Z', 74.7], ['2026-12-21T12:34Z', 27.8], ['2026-03-20T12:44Z', 51.2]
  ]) {
    const sun = state(iso);
    assert.ok(Math.abs(sun.sunElevation - elevation) < 0.6, String(sun.sunElevation));
    assert.ok(Math.abs(sun.sunAzimuth - 180) < 1, String(sun.sunAzimuth));
  }
  assert.ok(state('2026-06-20T22:00Z').sunElevation < 0);
  assert.equal(state('2026-06-20T22:00Z').daylight, 0);
  assert.equal(state('2026-12-21T11:00Z').daylight, 1);
});

test('office hours follow the civil time including summer time and exclude weekends', () => {
  for (const [iso, open] of [
    ['2026-06-22T07:29Z', false], ['2026-06-22T07:30Z', true], ['2026-06-22T09:00Z', true],
    ['2026-06-22T18:29Z', true], ['2026-06-22T18:30Z', false], ['2026-06-21T09:00Z', false],
    ['2026-12-21T08:30Z', true]
  ]) assert.equal(state(iso).isOfficeHours, open, iso);
});

test('only debug accepts valid office-local clock and weather pins', () => {
  const query = 'clock=2026-06-22T10:00&weather=rain';
  assert.deepEqual(pins(query), {});
  const { time, weather } = pins('debug&' + query);
  assert.equal(time.toISOString(), '2026-06-22T09:00:00.000Z');
  assert.equal(clockState(time, weather).isRaining, true);
  assert.deepEqual(pins('debug&clock=2026-02-31T12:00&weather=invalid'), {});
  assert.deepEqual(pins('debug&clock=2026-03-29T01:30'), {});
  const clear = clockState(time, pins('debug&weather=clear').weather);
  const fog = clockState(time, pins('debug&weather=fog').weather);
  assert.ok(fog.daylight < clear.daylight);
  const west = clockState(time, {}, { ...office.location, lon: -70 });
  assert.ok(west.sunElevation < clear.sunElevation);
});

test('steady weather publishes once per minute, pauses while hidden and refreshes on return', async (t) => {
  const page = Object.assign(new EventTarget(), { hidden: false });
  globalThis.document = page;
  t.after(() => { delete globalThis.document; });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-06-22T08:00:50Z') });
  const ticks = [], requests = [];
  const getWeather = async () => { requests.push(Date.now()); return { cloudiness: 0 }; };
  startMapClock({ pins: {}, getWeather, onTick: (state) => ticks.push(state.time.toISOString()) });
  await new Promise(setImmediate);
  t.mock.timers.tick(10000);
  await new Promise(setImmediate);
  assert.deepEqual(ticks, ['2026-06-22T08:00:50.000Z', '2026-06-22T08:01:00.000Z']);
  page.hidden = true;
  page.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(120000);
  assert.equal(requests.length, 2);
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  await new Promise(setImmediate);
  assert.equal(ticks.length, 3);
  assert.equal(ticks.at(-1), '2026-06-22T08:03:00.000Z');
});

test('saving an automatic night leaves the fixed-light look at its original default', () => {
  const point = { x: 0, y: 1, z: 2 };
  const rig = { pixelArt: { pixelsPerMetre: 8 }, controls: { target: point } };
  const view = serializeView({ rig, lightMode: 'auto', isNight: true });
  assert.equal(view.lightMode, 'auto');
  assert.equal(view.isNight, false);
});

const civil = (time) => new Intl.DateTimeFormat('sv-SE', { timeZone: office.timeZone, dateStyle: 'short', timeStyle: 'short' }).format(time);

test('the shown time is the real time, or a chosen hour on the last working day', () => {
  const thursdayEvening = new Date('2026-12-10T20:30:00Z');
  const saturday = new Date('2026-12-12T10:00:00Z');
  assert.equal(shownTime('auto', thursdayEvening), thursdayEvening);
  assert.equal(civil(shownTime('day', thursdayEvening)), '2026-12-10 12:00');
  assert.equal(civil(shownTime('night', thursdayEvening)), '2026-12-10 20:00');
  assert.equal(civil(shownTime('night', new Date('2026-06-18T10:00:00Z'))), '2026-06-18 22:00', 'in June it is dark later');
  assert.equal(civil(shownTime('19:30', thursdayEvening)), '2026-12-10 19:30');
  assert.equal(civil(shownTime('day', saturday)), '2026-12-11 12:00');
  assert.equal(shownTime('25:00', thursdayEvening), thursdayEvening);
});

test('a chosen hour is the office\'s own in every time zone', t => {
  t.after(() => setOffice(office));
  for (const [timeZone, noon] of [['America/New_York', '17:00'], ['Asia/Kolkata', '06:30'], ['Pacific/Kiritimati', '22:00'], ['Europe/Lisbon', '12:00']]) {
    setOffice({ ...office, timeZone });
    assert.equal(shownTime('day', new Date('2026-12-10T12:00:00Z')).toISOString().slice(11, 16), noon, timeZone);
  }
});

test('day shown in the evening or on a weekend keeps the office open and the sun up', () => {
  for (const now of [new Date('2026-12-10T20:30:00Z'), new Date('2026-12-13T21:00:00Z')]) {
    const state = clockState(shownTime('day', now));
    assert.equal(state.isOfficeHours, true);
    assert.ok(state.daylight > 0);
  }
  assert.equal(clockState(shownTime('night', new Date('2026-12-10T10:00:00Z'))).isOfficeHours, false);
});

test('changing the shown hour publishes the new time at once', async (t) => {
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  t.after(() => { delete globalThis.document; });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-10T20:30:00Z') });
  let mode = 'auto';
  const ticks = [];
  const clock = startMapClock({ pins: {}, getMode: () => mode, onTick: (state) => ticks.push(civil(state.time)) });
  mode = '16:30';
  clock.refresh();
  assert.deepEqual(ticks, ['2026-12-10 20:30', '2026-12-10 16:30']);
});

const clearMinutes = (day, from, to, weather = {}) => {
  const out = [];
  for (let t = Date.parse(`${day}T${from}Z`); t <= Date.parse(`${day}T${to}Z`); t += 60000) out.push({ t, ...clockState(new Date(t), weather) });
  return out;
};
const HOUR = (t) => new Date(t).toISOString().slice(11, 16);
const OVERCAST = { cloudiness: 1 };

test('MapClock_ClearSky_OutsideLightIsSunOnly', () => {
  for (const iso of ['2026-12-21T11:00Z', '2026-12-21T15:30Z', '2026-12-21T01:00Z']) {
    const s = state(iso);
    assert.equal(s.outsideLight, Math.max(0, Math.min(1, (s.sunElevation + 6) / 24)));
  }
});

test('MapClock_ClearDec21_LightsWantedAt1702', () => {
  const first = clearMinutes('2026-12-21', '15:00', '18:00').find(s => s.outsideLight < 0.33);
  assert.ok(Math.abs(Date.parse('2026-12-21T17:02Z') - first.t) <= 60000, HOUR(first.t));
  assert.equal(state('2026-12-21T16:38Z').officeDarkMinutes, 0);
  assert.equal(state('2026-12-21T17:13Z').officeDarkMinutes, 9);
});

test('MapClock_OvercastDec21_LightsWantedFrom1558To0911', () => {
  const day = clearMinutes('2026-12-21', '06:00', '18:00', OVERCAST);
  const off = day.find(s => s.outsideLight >= 0.33);
  const on = day.findLast(s => s.outsideLight >= 0.33);
  assert.ok(Math.abs(Date.parse('2026-12-21T09:11Z') - off.t) <= 2 * 60000, HOUR(off.t));
  assert.ok(Math.abs(Date.parse('2026-12-21T15:58Z') - on.t) <= 2 * 60000, HOUR(on.t));
  assert.equal(clockState(new Date('2026-12-21T12:00Z'), OVERCAST).officeDarkMinutes, 0);
});

test('MapClock_RainNoon_LightsWanted', () => {
  const rain = clockState(new Date('2026-12-21T11:00Z'), { cloudiness: 0.95, precipitationMm: 2 });
  assert.ok(rain.outsideLight < 0.33);
  assert.equal(rain.officeDarkMinutes, 9);
  assert.equal(state('2026-12-21T11:00Z').officeDarkMinutes, 0);
});

test('MapClock_Weather_DoesNotChangeDaylight', () => {
  const clear = state('2026-12-21T11:00Z');
  assert.equal(clockState(new Date('2026-12-21T11:00Z'), {}).daylight, clear.daylight);
});
