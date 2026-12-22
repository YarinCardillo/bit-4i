// TV mode's director: decides what the screen shows next. It knows priorities, times and places,
// nothing about the camera or the page.
/** What a shot is, the most important first. */
export const ANNOUNCE = 1, MEETING = 2;
const IDLE = 3;
// Least time on screen.
const DWELL_MS = { [ANNOUNCE]: 10_000, [MEETING]: 8_000 };
const STALE_MS = 60_000; // an announcement older than this is no longer news
const IDLE_AFTER_MS = 20_000;
const IDLE_DWELL_MS = 15_000;
const NIGHT_DWELL_MS = 60_000;
// With agents about, the camera never rests: from one to the next, the most interesting first.
const LIVELY_DWELL_MS = 9_000;
const RECENT_STOPS = 6;
const SAME_PLACE_METRES = 3;

/**
 * @typedef {{ x: number, z: number }} Place
 * @typedef {{ id?: string, priority: number, place: () => Place | null, dwellMs?: number, isOpen?: boolean,
 *   at?: number, until?: number, startedAt?: number, isReady?: () => boolean, [key: string]: any }} Shot
 *   isOpen: shown until close() or not at all; isReady: false while it is too early, or too late, to go there
 * @typedef {{ id: string, place: () => Place | null, interest?: number }} Stop
 *   interest: how much an agent is worth watching now; the places of the map have none
 */

const isSamePlace = (a, b) => Boolean(a && b) && Math.hypot(a.x - b.x, a.z - b.z) < SAME_PLACE_METRES;

/** @param {{ now: () => number }} options now: milliseconds that stand still whenever the agents do */
export function createDirector({ now }) {
  /** @type {Shot[]} */
  let waiting = [];
  /** @type {Shot | null} */
  let current = null;
  let lastPlace = null, lastStopId, quietSince = now(), recentIds = [];

  function show(shot, dwellMs) {
    if (current) lastPlace = current.place();
    waiting = waiting.filter(other => other !== shot);
    current = Object.assign(shot, { startedAt: now(), until: now() + dwellMs });
  }

  function finish() {
    lastPlace = current.place();
    if (current.priority < IDLE) quietSince = now();
    current = null;
  }

  /** The most important waiting shot, the oldest among equals. */
  function best() {
    waiting = waiting.filter(shot => shot.isOpen || now() - shot.at <= STALE_MS);
    return waiting.filter(shot => shot.isReady?.() !== false)
      .reduce((top, shot) => (top && top.priority <= shot.priority ? top : shot), null);
  }

  /** @param {Stop[]} stops */
  function nextStop(stops) {
    const from = stops.findIndex(stop => stop.id === lastStopId) + 1;
    return [...stops.slice(from), ...stops.slice(0, from)].find(stop => !isSamePlace(stop.place(), lastPlace));
  }

  /** The most interesting agent among those not seen lately; with few of them, at least not the last one. */
  function liveliest(lively) {
    const most = Math.min(RECENT_STOPS, lively.length - 1);
    const seen = recentIds.filter(id => lively.some(stop => stop.id === id)).slice(0, most);
    return lively.filter(stop => !seen.includes(stop.id)).reduce((top, stop) => (top.interest >= stop.interest ? top : stop));
  }

  function tourOn(tour, isSlow) {
    const lively = tour.filter(({ interest }) => interest > 0);
    // Agents who are all talking, unseen from the start, leave the places of the map to film.
    const hasAgents = tour.some(({ interest }) => interest !== undefined);
    if (!hasAgents && now() - quietSince < IDLE_AFTER_MS) return;
    const stop = lively.length ? liveliest(lively) : nextStop(tour.filter(({ interest }) => interest === undefined));
    if (!stop) return;
    if (lively.length) recentIds = [stop.id, ...recentIds.filter(id => id !== stop.id)];
    else lastStopId = stop.id;
    show({ ...stop, priority: IDLE }, hasAgents ? LIVELY_DWELL_MS : isSlow ? NIGHT_DWELL_MS : IDLE_DWELL_MS);
  }

  return {
    /** @param {Shot} shot */
    add(shot) { waiting.push(Object.assign(shot, { at: now() })); },
    /** Keeps the shot on screen at least this much longer. */
    hold(shot, ms) { shot.until = Math.max(shot.until, now() + ms); },
    /** An open shot is over: it leaves once its time is up, or is never shown. */
    close(shot) {
      shot.isOpen = false;
      waiting = waiting.filter(other => other !== shot);
    },
    /**
     * What to show now, or null to rest on the last view. Only the tour is ever interrupted.
     * @param {{ tour?: Stop[], isSlow?: boolean }} [idle] where to go when nothing happens
     */
    update({ tour = [], isSlow = false } = {}) {
      if (current && now() >= current.until && !current.isOpen) finish();
      if (current?.priority === MEETING) for (const shot of waiting) shot.at = now(); // what waits for its end stays news
      if (current && current.priority < IDLE) return current;
      const shot = best();
      if (shot) show(shot, shot.dwellMs ?? DWELL_MS[shot.priority]);
      else if (!current) tourOn(tour, isSlow);
      return current;
    }
  };
}

// What an agent alone is worth watching for, most first.
const ACTIVITY_INTEREST = { walk: 2.5, calls: 2, clients: 2, eat: 2, code: 1.5, idle: 0.5 };
const JOYS = ['dance', 'cheer', 'joy', 'laugh', 'wave'];
const COMPANY_METRES = 4;

/** 0 is not worth going: a conversation that began unseen is not followed half way. */
export function interestOf(view, others) {
  if (view.activity === 'talk' || view.activity === 'listen') return 0;
  if (view.partnerId) return view.activity === 'walk' ? 5 : 0;
  const company = others.filter(({ id, position }) => id !== view.id && Math.hypot(position.x - view.position.x, position.z - view.position.z) < COMPANY_METRES).length;
  const moment = JOYS.includes(view.moment) ? 2.5 : view.moment ? 1 : 0;
  return (ACTIVITY_INTEREST[view.activity] ?? 0.5) + moment + Math.min(company, 4) * 0.3;
}

/** How long a text stays up to be read calmly from across a room. */
export const readingMs = text => Math.max(2500, 1000 + text.length * 60);

/** A long text as subtitles of at most max characters, cut between words. */
export function subtitleParts(text, max) {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parts = [];
  for (const word of trimmed.split(/\s+/)) {
    const joined = parts.length ? parts.at(-1) + ' ' + word : word;
    if (parts.length && joined.length <= max) parts[parts.length - 1] = joined;
    else parts.push(word);
  }
  return parts;
}

/** The same, each part with its share of the time the whole text has. */
export function timedParts(text, max, totalMs) {
  const parts = subtitleParts(text, max), letters = parts.reduce((sum, part) => sum + part.length, 0);
  return parts.map(part => ({ text: part, ms: totalMs * part.length / letters }));
}
