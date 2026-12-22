import { hash } from './hash.js';
import { locate } from './map-ops.js';
import { getOffice } from './office.js';
import { civilMinute } from './office-location.js';
import { clearsPeople, personObstacles } from './figure-footprints.js';
import { buildWalkGrid, findPath, snapToGrid } from './walk-grid.js';

/** Resolve a stop in the current block's local coordinates to an open point; null without the stop or its block. */
export function resolveStop(map, grid, stop) {
  const entry = stop && locate(map, stop.block)?.entry;
  if (!entry) return null;
  const [dx, dz] = stop.offset;
  const angle = (entry.rot ?? 0) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return snapToGrid(grid, {
    x: entry.pos[0] + cos * dx + sin * dz,
    z: entry.pos[2] - sin * dx + cos * dz
  });
}

export const CART_WIDTH = 0.4, CART_LENGTH = 0.5, CART_LEAD = 0.55;
// The cart can swing through every heading at a stop or corner.
export const CART_RADIUS = Math.hypot(CART_WIDTH / 2, CART_LEAD + CART_LENGTH / 2);
const WALK_SPEED = 0.9;
const FLIGHT_SPEED = 1.4;
const FLIGHT_HEIGHT = 2.1;
const FLIGHT_EASE_SECONDS = 0.4;
const FLIGHT_TURN_SECONDS = 0.15;
const DRONE_RADIUS = 0.37, DRONE_HALF_HEIGHT = 0.07;
const DRONE_HALF_WING = 0.65 / 4, DRONE_HALF_DEPTH = 0.175;
export const DRONE_SHAPE = [-DRONE_HALF_WING, DRONE_HALF_WING].map(side => ({
  side, radius: Math.hypot(DRONE_HALF_WING, DRONE_HALF_DEPTH), bottom: -DRONE_HALF_HEIGHT, top: DRONE_HALF_HEIGHT
}));
const QUARTER_HOUR = 900;
const plans = new WeakMap();

function navigation(map, isFlying, dockY = undefined) {
  const grid = isFlying
    ? buildWalkGrid(map, { isFlying, personRadius: DRONE_RADIUS, personFloor: FLIGHT_HEIGHT - DRONE_HALF_HEIGHT })
    : buildWalkGrid(map, { personRadius: CART_RADIUS });
  const points = new Map(), paths = new Map();
  function point(name) {
    if (!points.has(name)) {
      let at = resolveStop(map, grid, getOffice().people.stops[name]);
      if (name === 'dock' && at && Number.isFinite(dockY)) {
        // At the counter the drone descends facing +Z. The two wing discs fit a
        // narrow landing spot without reserving the full radius of a turn.
        const people = personObstacles(map);
        if (!DRONE_SHAPE.every(({ side, radius, bottom, top }) =>
          clearsPeople(people, { x: at.x + side, z: at.z }, radius, dockY + bottom, dockY + top))) {
          const landing = buildWalkGrid(map, { isFlying, personRadius: DRONE_RADIUS, personFloor: dockY - DRONE_HALF_HEIGHT });
          at = resolveStop(map, landing, getOffice().people.stops[name]);
        }
      }
      points.set(name, at);
    }
    return points.get(name);
  }
  function path(from, to) {
    const key = from + ':' + to;
    if (!paths.has(key)) paths.set(key, point(from) && point(to) && findPath(grid, point(from), point(to)));
    return paths.get(key);
  }
  return { point, path, grid };
}

function addSegment(plan, from, to, seconds, heading, activity) {
  if (seconds <= 0) return;
  plan.segments.push({ from, to, start: plan.duration, seconds, heading, activity });
  plan.duration += seconds;
}

function addPath(plan, path, height, speed, activity) {
  let heading = 0;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1], to = path[i], dx = to.x - from.x, dz = to.z - from.z;
    heading = Math.atan2(dx, dz);
    addSegment(plan, { ...from, y: height }, { ...to, y: height },
      Math.hypot(dx, dz) / speed, heading, activity);
  }
  return heading;
}

function cleaningPlan(nav, names, date) {
  const plan = { segments: [], duration: 0 };
  const ordered = names.slice();
  if (hash(date + 'order') % 2) ordered.reverse();
  const first = ordered.find(name => nav.point(name));
  if (!first) return plan;
  let previous = first, heading = 0;
  for (const name of ordered) {
    const path = nav.path(previous, name);
    if (!path) continue;
    if (previous !== name) heading = addPath(plan, path, 0, WALK_SPEED, 'walking');
    const stop = { ...nav.point(name), y: 0 };
    addSegment(plan, stop, stop, 20 + hash(date + name) % 21, heading, 'paused');
    previous = name;
  }
  addPath(plan, nav.path(previous, first), 0, WALK_SPEED, 'walking');
  return plan;
}

function between(from, to, fraction) {
  return {
    x: from.x + (to.x - from.x) * fraction,
    y: from.y + (to.y - from.y) * fraction,
    z: from.z + (to.z - from.z) * fraction
  };
}

// The projected Bézier curve stays inside the box of its three control points.
function cornerIsClear(grid, from, via, to) {
  const { minX, minZ, cell, width, height, cells } = grid;
  const left = Math.floor((Math.min(from.x, via.x, to.x) - minX) / cell);
  const right = Math.floor((Math.max(from.x, via.x, to.x) - minX) / cell);
  const back = Math.floor((Math.min(from.z, via.z, to.z) - minZ) / cell);
  const front = Math.floor((Math.max(from.z, via.z, to.z) - minZ) / cell);
  if (left < 0 || right >= width || back < 0 || front >= height) return false;
  for (let z = back; z <= front; z++) {
    for (let x = left; x <= right; x++) {
      if (!cells[z * width + x]) return false;
    }
  }
  return true;
}

const dockHeight = map => {
  const rest = getOffice().people.stops.dock;
  return rest && locate(map, rest.block)?.entry.pos[1] + rest.height;
};

/** The legs the drone cannot fly, each [from, to]: a door closes the air of its room. */
export function droneGaps(map) {
  const air = navigation(map, true, dockHeight(map));
  return getOffice().people.drone.loops.flatMap(loop => [...loop, 'dock'].map((to, i) => [i ? loop[i - 1] : 'dock', to])).filter(([from, to]) => !air.path(from, to));
}

function flightPlan(nav, dock, date) {
  const plan = { segments: [], duration: 0 };
  const { loops } = getOffice().people.drone;
  if (!dock || !loops.length) return plan;
  const loop = loops[hash(date) % loops.length];
  const stops = ['dock', ...loop, 'dock'];
  const paths = stops.slice(1).map((name, i) => nav.path(stops[i], name));
  if (paths.some(path => !path)) return plan;
  const above = { ...dock, y: FLIGHT_HEIGHT };
  const lift = Math.abs(above.y - dock.y) / FLIGHT_SPEED;
  addSegment(plan, dock, above, lift, 0, 'flying');
  for (const path of paths) addPath(plan, path, FLIGHT_HEIGHT, FLIGHT_SPEED, 'flying');
  // Land facing front: the wings then clear the receptionist beside the dock (figure clearance).
  addSegment(plan, above, dock, lift, 0, 'flying');
  for (let i = 1; i < plan.segments.length; i++) {
    const previous = plan.segments[i - 1], next = plan.segments[i];
    const seconds = Math.min(FLIGHT_TURN_SECONDS, previous.seconds / 2, next.seconds / 2);
    const via = next.from;
    const from = between(via, previous.from, seconds / previous.seconds);
    const to = between(via, next.to, seconds / next.seconds);
    next.turn = { from, via, to, seconds, isClear: cornerIsClear(nav.grid, from, via, to) };
  }
  return plan;
}

// Zero slope at the endpoint, matching the unchanged cruising speed at the other end.
const ease = t => t * t * (2 - t);

function sampleFlight(plan, elapsed) {
  const t = elapsed % plan.duration;
  const ramp = Math.min(FLIGHT_EASE_SECONDS, plan.duration / 2);
  const edge = Math.min(t, plan.duration - t);
  const easedEdge = edge < ramp ? ramp * ease(edge / ramp) : edge;
  let at = t <= plan.duration / 2 ? easedEdge : plan.duration - easedEdge;
  const index = plan.segments.findIndex(leg => at <= leg.start + leg.seconds);
  const leg = plan.segments[index];
  const next = plan.segments[index + 1];
  const entering = leg.turn && at - leg.start < leg.turn.seconds;
  const junction = entering ? leg : next;
  let point, heading = leg.heading;
  if (junction?.turn && Math.abs(at - junction.start) < junction.turn.seconds) {
    const { from, via, to, seconds, isClear } = junction.turn;
    const offset = (at - junction.start) / seconds;
    if (isClear) {
      const fraction = (1 + offset) / 2;
      const incoming = between(from, via, fraction), outgoing = between(via, to, fraction);
      point = between(incoming, outgoing, fraction);
      const dx = outgoing.x - incoming.x, dz = outgoing.z - incoming.z;
      if (dx || dz) heading = Math.atan2(dx, dz);
    } else {
      // Brake at tight waypoints where cutting the corner would leave the flight grid.
      at = junction.start + Math.sign(offset) * seconds * ease(Math.abs(offset));
    }
  }
  point ??= between(leg.from, leg.to, (at - leg.start) / leg.seconds);
  return { ...point, heading, activity: 'flying' };
}

function schedule(map, time, revision = JSON.stringify(map.zones)) {
  let cache = plans.get(map);
  if (cache?.revision !== revision) {
    const y = dockHeight(map), air = navigation(map, true, y), point = air.point('dock');
    const dock = point && { ...point, y, heading: 0, activity: 'docked' };
    cache = { ground: navigation(map, false), air, dock, revision };
    plans.set(map, cache);
  }
  const minute = Math.floor(+time / 60000);
  if (cache.minute !== minute) {
    const civil = civilMinute(time), date = civil.slice(0, 10);
    if (date !== cache.date) {
      cache.date = date;
      const weekday = new Date(date).getUTCDay();
      cache.weekday = weekday >= 1 && weekday <= 5;
      cache.round = cleaningPlan(cache.ground, getOffice().people.cleaner.round, date);
      cache.lunch = cleaningPlan(cache.ground, getOffice().people.cleaner.lunch, date);
      cache.flight = flightPlan(cache.air, cache.dock, date);
    }
    cache.minute = minute;
    cache.localMinute = Number(civil.slice(11, 13)) * 60 + Number(civil.slice(14));
  }
  return cache;
}

function sample(plan, elapsed, reducedMotion) {
  if (!plan.duration) return null;
  const t = elapsed % plan.duration;
  if (reducedMotion) {
    const stop = plan.segments.findLast(segment => segment.activity === 'paused' && segment.start <= t);
    return { ...stop.from, heading: stop.heading, activity: 'paused' };
  }
  const leg = plan.segments.find(segment => t < segment.start + segment.seconds);
  const { from, to, heading, activity } = leg, fraction = (t - leg.start) / leg.seconds;
  return { ...between(from, to, fraction), heading, activity };
}

/** The office's lunch break, minutes from midnight: the cleaner's lunch round, the roof grill's smoke. */
export const LUNCH_MINUTES = /** @type {[number, number]} */ ([795, 825]);
// Start and end are minutes from midnight in the office.
/** @type {[number, number, string][]} */
const SHIFTS = [[450, 510, 'round'], [LUNCH_MINUTES[0], LUNCH_MINUTES[1], 'lunch'], [1110, 1200, 'round']];

/**
 * Character positions in metres and headings in radians at an instant.
 * A caller receiving map-change events can supply a revision token to skip comparing map data.
 * @param {any} map
 * @param {Date} time
 * @param {{ forceActive?: boolean, reducedMotion?: boolean, revision?: any }} [options]
 */
export function characterStates(map, time, { forceActive = false, reducedMotion = false, revision } = {}) {
  const day = schedule(map, time, revision), minute = day.localMinute;
  const seconds = minute * 60 + time.getUTCSeconds() + time.getUTCMilliseconds() / 1000;
  const shift = day.weekday && SHIFTS.find(([start, end]) => minute >= start && minute < end);
  let cleaner = null;
  if (shift) cleaner = sample(day[shift[2]], seconds - shift[0] * 60, reducedMotion);
  else if (forceActive) cleaner = sample(day.round, seconds, reducedMotion);
  const elapsed = seconds % QUARTER_HOUR;
  const inFlight = day.weekday && minute >= 510 && minute < 1170 && elapsed < day.flight.duration;
  let drone = day.dock && { ...day.dock };
  if (!reducedMotion && day.flight.duration && (inFlight || forceActive)) {
    drone = sampleFlight(day.flight, forceActive ? seconds : elapsed);
  }
  return { cleaner, drone };
}
