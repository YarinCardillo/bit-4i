import { civilMinute, OFFICE_LOCATION } from '../shared/office-location.js';
import { CEILING_SWITCH_MINUTES } from '../shared/light-points.js';

const RAD = Math.PI / 180;
const MINUTE = 60_000, DAY = 86_400_000;
const WEATHER_PINS = {
  clear: { cloudiness: 0 }, cloudy: { cloudiness: 1 },
  rain: { cloudiness: 0.95, precipitationMm: 2 }, fog: { cloudiness: 0.8, fogFraction: 1 }
};

// Convert office wall time to an instant, trying the civil offset of the day before and of the day after: they differ when the hour changes.
function pinnedTime(value) {
  const asUtc = /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value) ? Date.parse(value + 'Z') : NaN;
  if (Number.isNaN(asUtc)) return;
  for (const near of [asUtc - DAY, asUtc + DAY]) {
    const time = new Date(asUtc - (Date.parse(civilMinute(near) + 'Z') - near));
    if (civilMinute(time) === value) return time;
  }
}

/** Optional office-local time and weather overrides for debug views. On a TV the sky is always clear: its pictures are (tv-office.js). */
export function clockPins(params, isTv = false) {
  const pins = isTv ? { weather: WEATHER_PINS.clear } : {};
  if (!params.has('debug')) return pins;
  const time = pinnedTime(params.get('clock'));
  if (time) pins.time = time;
  const weather = params.get('weather');
  if (Object.hasOwn(WEATHER_PINS, weather)) pins.weather = WEATHER_PINS[weather];
  return pins;
}

// Solar ecliptic longitude and right ascension from days since J2000.
// Local sidereal time gives the hour angle; azimuth is clockwise from north.
/** Solar angles at an instant, independent of display overrides and weather. */
export function solarPosition(time, { lat, lon }) {
  const days = time.getTime() / 86400_000 - 10957.5;
  const anomaly = (357.529 + 0.98560028 * days) * RAD;
  const longitude = (280.459 + 0.98564736 * days + 1.915 * Math.sin(anomaly) + 0.020 * Math.sin(2 * anomaly)) * RAD;
  const obliquity = (23.439 - 0.00000036 * days) * RAD;
  const declination = Math.asin(Math.sin(obliquity) * Math.sin(longitude));
  const ascension = Math.atan2(Math.cos(obliquity) * Math.sin(longitude), Math.cos(longitude));
  const angle = (280.46061837 + 360.98564736629 * days + lon) * RAD - ascension;
  const latitude = lat * RAD;
  const height = Math.sin(latitude) * Math.sin(declination) + Math.cos(latitude) * Math.cos(declination) * Math.cos(angle);
  const bearing = Math.atan2(Math.sin(angle), Math.cos(angle) * Math.sin(latitude) - Math.tan(declination) * Math.cos(latitude));
  return { sunElevation: Math.asin(Math.max(-1, Math.min(1, height))) / RAD, sunAzimuth: (bearing / RAD + 180) % 360 };
}

const DUSK_ENDS_DEGREES = -6;
/** The first hour of an evening, from 20:00, when it is dark: part of the office is still at work, its lights on. */
const nightHour = date => ['20:00', '21:00', '22:00'].find(hour => solarPosition(pinnedTime(`${date}T${hour}`), OFFICE_LOCATION).sunElevation < DUSK_ENDS_DEGREES) ?? '23:00';

/**
 * The instant the map shows: the real time for 'auto', otherwise a chosen office hour
 * ('day', 'night' or 'HH:MM') on the last working day, so a chosen hour inside office time
 * keeps the office open even on a weekend.
 */
export function shownTime(mode, now) {
  if (mode !== 'day' && mode !== 'night' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(mode ?? '')) return now;
  const day = new Date(civilMinute(now).slice(0, 10) + 'T12:00Z');
  const weekday = day.getUTCDay();
  day.setUTCDate(day.getUTCDate() - (weekday === 6 ? 1 : weekday === 0 ? 2 : 0));
  const date = day.toISOString().slice(0, 10), hour = mode === 'day' ? '12:00' : mode === 'night' ? nightHour(date) : mode;
  return pinnedTime(`${date}T${hour}`) ?? now;
}

/** Lights are wanted below this much light outside (0 dark, 1 clear noon sun). */
export const LIGHTS_WANTED_BELOW = 0.33;
const HEAVY_RAIN_MM = 1;

// The same ramp from 0 to CEILING_SWITCH_MINUTES: how long before `time` the level was above `limit` (full once it never was).
function darkMinutes(level, earlier, limit) {
  if (level >= limit) return 0;
  return earlier <= limit ? CEILING_SWITCH_MINUTES : CEILING_SWITCH_MINUTES * (limit - level) / (earlier - level);
}

/** The map's light and office schedule at one instant and location. */
export function clockState(time, weather = {}, location = OFFICE_LOCATION) {
  const { sunElevation, sunAzimuth } = solarPosition(time, location);
  const cloudiness = weather.cloudiness ?? 0, fog = weather.fogFraction ?? 0, rain = weather.precipitationMm ?? 0;
  const sky = (1 - 0.55 * cloudiness) * (1 - 0.5 * fog) * (rain >= HEAVY_RAIN_MM ? 0.5 : rain > 0 ? 0.75 : 1);
  const sunlightAt = elevation => Math.max(0, Math.min(1, (elevation + 6) / 24)); // dark at -6 degrees, full at 18
  const lightAt = elevation => sunlightAt(elevation) * sky;
  const outsideLight = lightAt(sunElevation);
  const earlier = solarPosition(new Date(+time - CEILING_SWITCH_MINUTES * MINUTE), location).sunElevation;
  // Interpolate across the short switching window. Through the dark the gain is already full.
  const officeDarkMinutes = darkMinutes(outsideLight, lightAt(earlier), LIGHTS_WANTED_BELOW);
  const civil = new Date(civilMinute(time) + 'Z');
  const weekday = civil.getUTCDay();
  const minutes = civil.getUTCHours() * 60 + civil.getUTCMinutes();
  const isRaining = weather.precipitationMm > 0;
  const daylight = sunlightAt(sunElevation) * (1 - 0.18 * cloudiness) * (1 - 0.35 * (weather.fogFraction ?? 0)) * (isRaining ? 0.9 : 1);
  return { time, sunElevation, sunAzimuth, daylight, outsideLight, cloudiness, isRaining, officeDarkMinutes,
    isOfficeHours: weekday >= 1 && weekday <= 5 && minutes >= 510 && minutes < 1170 };
}

/**
 * Tick on minute boundaries and resume immediately when the page becomes visible.
 * getMode() picks the shown time (see shownTime); refresh() publishes after it changes.
 */
export function startMapClock({ location, pins, getWeather, getMode = () => 'auto', onTick }) {
  let timer, pending, weather = pins.weather ?? {};
  const publish = () => onTick(clockState(shownTime(getMode(), pins.time ?? new Date()), weather, location));
  function tick() {
    clearTimeout(timer);
    if (document.hidden) return;
    publish();
    if (getWeather && !pins.weather && !pending) {
      pending = getWeather().then((next) => {
        const changed = ['cloudiness', 'precipitationMm', 'fogFraction'].some((key) => (weather[key] ?? 0) !== (next[key] ?? 0));
        weather = next;
        if (changed && !document.hidden) publish();
      }).catch(() => { console.warn('Weather update unavailable, keeping the last reading'); })
        .finally(() => { pending = null; });
    }
    timer = setTimeout(tick, MINUTE - Date.now() % MINUTE);
  }
  document.addEventListener('visibilitychange', tick);
  tick();
  return { refresh: publish };
}
