import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import forecast from '../fixtures/met-compact.json' with { type: 'json' };
import { createWeather } from '../../server/weather.js';

const fixtureEndpoint = new URL('../fixtures/met-compact.json', import.meta.url);

async function setup(t, respond) {
  const dir = await mkdtemp(join(tmpdir(), 'bit4i-weather-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let time = Date.parse('2026-12-11T20:10Z');
  const requests = [];
  const open = () => createWeather({
    cacheFile: join(dir, 'weather.json'), now: () => time, location: { lat: 38.72, lon: -9.14 },
    endpoint: fixtureEndpoint, contact: 'weather-team', fetchForecast: (...args) => { requests.push(args); return respond(); }
  });
  return { open, requests, advance(minutes) { time += minutes * 60_000; } };
}

test('maps the current forecast hour and reuses a fresh disk copy across requests and restarts', async (t) => {
  const { open, requests, advance } = await setup(t, () => Response.json(forecast, {
    headers: { expires: 'Fri, 11 Dec 2026 20:40:00 GMT' }
  }));
  const weather = open();
  const [a, b] = await Promise.all([weather(), weather()]);
  assert.deepEqual(a, { fetchedAt: '2026-12-11T20:10:00.000Z', isStale: false,
    cloudiness: 0.305, precipitationMm: 0, fogFraction: 0, symbol: 'fair_night' });
  assert.deepEqual(a, b);
  assert.equal(requests[0][0].pathname, fixtureEndpoint.pathname);
  assert.equal(requests[0][0].searchParams.get('lat'), '38.72');
  assert.equal(requests[0][0].searchParams.get('lon'), '-9.14');
  assert.equal(requests[0][1].headers['User-Agent'], 'bit-4i-map/0.1 weather-team');
  advance(20);
  assert.deepEqual(await open()(), a);
  assert.equal(requests.length, 1);
});

test('failed refresh serves the cached reading as stale and throttles retries', async (t) => {
  let available = true;
  const { open, advance, requests } = await setup(t, () => {
    if (!available) throw new Error('offline');
    return Response.json(forecast);
  });
  const weather = open();
  const fresh = await weather();
  available = false;
  advance(14);
  assert.deepEqual(await weather(), fresh);
  advance(1);
  assert.deepEqual(await weather(), { ...fresh, isStale: true });
  assert.deepEqual(await weather(), { ...fresh, isStale: true });
  assert.equal(requests.length, 2);
});

test('invalid provider data without a cache yields unknown weather', async (t) => {
  const { open } = await setup(t, () => Response.json({ properties: { timeseries: [] } }));
  assert.deepEqual(await open()(), { condition: 'unknown', isStale: true });
});
