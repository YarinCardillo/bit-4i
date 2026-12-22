import { readFile, rename, writeFile } from 'node:fs/promises';
import { OFFICE_LOCATION } from '../src/shared/office-location.js';

const HOUR = 3600_000;
const MIN_REFRESH = HOUR / 4;
const UNKNOWN = { condition: 'unknown', isStale: true };

function coordinate(raw, fallback, limit) {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  if (!raw.trim() || !Number.isFinite(n) || Math.abs(n) > limit) throw new RangeError('Invalid office coordinate');
  return n;
}

/** Coordinates shared by the forecast request and the solar clock. */
export function officeLocation(env) {
  return {
    lat: coordinate(env.BIT4I_LAT, OFFICE_LOCATION.lat, 90),
    lon: coordinate(env.BIT4I_LON, OFFICE_LOCATION.lon, 180)
  };
}

function reading(data) {
  const details = data?.instant?.details;
  const period = data?.next_1_hours;
  const cloud = details?.cloud_area_fraction;
  const rain = period?.details?.precipitation_amount;
  const symbol = period?.summary?.symbol_code;
  const fog = details?.fog_area_fraction ?? (symbol === 'fog' ? 100 : 0);
  if (![cloud, rain, fog].every(Number.isFinite) || typeof symbol !== 'string' || !symbol
    || cloud < 0 || cloud > 100 || fog < 0 || fog > 100 || rain < 0) return null;
  return { cloudiness: cloud / 100, precipitationMm: rain, fogFraction: fog / 100, symbol };
}

async function download(endpoint, fetchForecast, location, contact, time) {
  const url = new URL(endpoint);
  for (const [key, value] of Object.entries(location)) url.searchParams.set(key, String(Number(value.toFixed(4))));
  const response = await fetchForecast(url, {
    headers: { 'User-Agent': ['bit-4i-map/0.1', contact].filter(Boolean).join(' ') },
    signal: AbortSignal.timeout(8000)
  });
  if (!response.ok) throw new Error('Weather provider unavailable');
  const forecast = await response.json();
  const hours = {};
  for (const { time: at, data } of forecast.properties.timeseries) {
    const value = reading(data);
    if (value) hours[Math.floor(Date.parse(at) / HOUR)] = value;
  }
  if (!hours[Math.floor(time / HOUR)]) throw new Error('Missing current forecast hour');
  const expiresAt = Math.max(time + MIN_REFRESH, Date.parse(response.headers.get('expires')) || 0);
  return { location, fetchedAt: new Date(time).toISOString(), expiresAt, hours };
}

async function fromDisk(file, location) {
  try {
    const data = JSON.parse(await readFile(file, 'utf8'));
    if (data.location?.lat === location.lat && data.location?.lon === location.lon
      && data.hours?.[Math.floor(Date.parse(data.fetchedAt) / HOUR)]) return data;
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('Cannot read the weather cache');
  }
  return null;
}

/** A single lazy refresh shared by all visitors, including during provider outages. */
export function createWeather({ cacheFile, location, contact, endpoint, fetchForecast = fetch, now = Date.now }) {
  let cache, pending, retryAt = 0;
  async function get() {
    const time = now();
    if (cache === undefined) cache = await fromDisk(cacheFile, location);
    if (endpoint && time >= Math.max(cache?.expiresAt ?? 0, retryAt)) {
      retryAt = time + MIN_REFRESH;
      try {
        const next = await download(endpoint, fetchForecast, location, contact, time);
        const temp = cacheFile + '.' + process.pid + '.tmp';
        await writeFile(temp, JSON.stringify(next));
        await rename(temp, cacheFile);
        cache = next;
      } catch {
        console.warn('Weather refresh unavailable');
      }
    }
    if (!cache) return UNKNOWN;
    const current = cache.hours[Math.floor(time / HOUR)];
    const value = current ?? cache.hours[Math.floor(Date.parse(cache.fetchedAt) / HOUR)];
    return { fetchedAt: cache.fetchedAt, isStale: time >= cache.expiresAt || !current, ...value };
  }
  return () => (pending ??= get().finally(() => { pending = null; }));
}
