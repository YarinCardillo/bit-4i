import { Temporal } from '@js-temporal/polyfill';
import { buildWalkGrid, findPath, snapToGrid } from '../src/shared/walk-grid.js';
import { arrivalRoute, departureRoute } from '../src/shared/elevator.js';
import { onOffice } from '../src/shared/office.js';
import { pointOnTheWay } from '../src/shared/script-walk.js';
import { CHESS_POINTS, SHRINE_POINT, isAgentSeat as isSeatOfMap, strollPoint } from './map-roles.js';

const HOUR = 3600_000;
const LIFETIME = 8 * HOUR;
// A request refreshes the stored last contact at most this often, so the state is not written on every request.
export const CONTACT_REFRESH = 5 * 60_000;
const VISIT_MINUTES = 3;
const VISIT_DURATION = VISIT_MINUTES * 60_000;
const WANDER_DISTANCE = 2;
// A visitor stands this far from the person visited, on the side they arrive from: face to face, never on the same spot.
const VISIT_GAP = 1;
// A visitor is beside the one visited within this reach: the shrine's guest spot is the farthest, 2 m away.
const BESIDE_REACH = 2.5;
const AROUND = [[1, 0], [0, 1], [-1, 0], [0, -1], [0.7071, 0.7071], [-0.7071, 0.7071], [-0.7071, -0.7071], [0.7071, -0.7071]];

/** @typedef {{agentId: string, kind: string, route: {x: number, z: number}[],
 * seatId?: string, targetId?: string, startedAt: number, expiresAt: number, contactAt?: number, idle?: boolean}} Script
 * An idle script is a connected agent that has done no intent: it stands in the office and earns nothing. */

class MovementError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

/** Map calendar at an instant, including the actual next midnight on short and long days. */
export function calendar(at, zone) {
  const local = Temporal.Instant.fromEpochMilliseconds(at).toZonedDateTimeISO(zone);
  const date = local.toPlainDate();
  return { day: date.toString(), week: date.subtract({ days: date.dayOfWeek - 1 }).toString(),
    midnight: date.add({ days: 1 }).toZonedDateTime(zone).epochMilliseconds };
}

/** Where a figure stands when it is not in its chair: a seated route ends on the chair, one step after the floor beside it. */
const floorPoint = route => route.at(-1).isSeat ? route.at(-2) : route.at(-1);

function interrupt(draft, id) {
  for (const [agentId, record] of Object.entries(draft.presence)) {
    if (agentId === id || record.seatedWith === id) {
      delete record.seatedWith;
      delete record.togetherSince;
    }
  }
}

function destination(map, script, actor, intent, scripts, { resolveRole, random, at }) {
  const occupied = new Set(scripts.filter(s => s !== script && s.seatId).map(s => s.seatId));
  const entry = resolveRole(map, 'entry', occupied);
  // A new order half way starts from where the agent is, not from where it was going.
  const onTheWay = script && pointOnTheWay(script, at);
  const from = onTheWay || (script ? floorPoint(script.route) : entry.point);
  const target = scripts.find(s => s.agentId === intent.targetId && s.agentId !== actor.agentId);
  if (intent.kind === 'visit' && !target) throw new MovementError('target');
  // A pause is a coffee or a meal: the kitchen, else the gathering point.
  const role = intent.sit ? 'seat' : { work: 'seat', wander: 'gathering', pause: 'kitchen', offer: 'shrine', wear: 'quiet' }[intent.kind];
  let place = target ? { point: besideOnRoof(target.route.at(-1)) ?? target.route.at(-1) } : intent.side ? { role: 'chess', point: CHESS_POINTS[intent.side] } : resolveRole(map, role, occupied, from);
  if (intent.kind === 'pause' && !place?.point) place = resolveRole(map, 'gathering', occupied, from);
  // A connected agent without an intent sits when a seat is free, else it keeps to the gathering point.
  if (intent.sit && !place.objectId) place = resolveRole(map, 'gathering', occupied, from);
  // Without a gathering tag everybody would end at the entry and stay there: a wander is a walk to somewhere new.
  if (intent.kind === 'wander' && place.role === 'gathering' && !place.objectId && from) {
    const point = strollPoint(map, from, scripts.filter(s => s !== script).map(s => floorPoint(s.route)), random);
    if (point) place = { ...place, point };
  }
  const grid = buildWalkGrid(map);
  const toRoof = (target || role === 'shrine' || intent.side) && place.point && isOnRoof(place.point);
  let route = from && place.point && (isOnRoof(from) || toRoof ? viaLift(map, from, place.point) : target ? besidePath(grid, from, place.point) : findPath(grid, from, place.point));
  // The roof or the floor may have changed under it: from a place that is no longer there it goes on from the entry.
  if (!route && script && !isOnRoof(from) && !snapToGrid(grid, from)) {
    return destination(map, undefined, actor, intent, scripts.filter(s => s !== script), { resolveRole, random, at });
  }
  if (!route) throw new MovementError('route');
  // On a floor too small for a stroll the walk can be no walk at all.
  if (intent.kind === 'wander' && route.length === 1) {
    for (const [x, z] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const path = findPath(grid, from, { x: from.x + x * WANDER_DISTANCE, z: from.z + z * WANDER_DISTANCE });
      if (path) {
        route = path;
        break;
      }
    }
  }
  // Getting up is a step from the chair to the floor beside it, never a jump.
  if (!onTheWay && script?.route.at(-1).isSeat) route = [{ x: script.route.at(-1).x, z: script.route.at(-1).z }, ...route];
  if (place.sit && !target) route = [...route, place.sit];
  return { route, place, entry, target };
}

// Each place to stand on the roof, and the free spot beside it for a visitor.
let ROOF_STANDS = [], ROOF_POINTS = [];
export let ROOF_GUESTS = [];
onOffice(() => {
  ROOF_STANDS = [...(SHRINE_POINT ? [{ stand: SHRINE_POINT, guest: { x: SHRINE_POINT.x, z: SHRINE_POINT.z + 2 } }] : []),
    ...Object.values(CHESS_POINTS ?? {}).map(stand => ({ stand, guest: { x: stand.x + VISIT_GAP, z: stand.z } }))];
  ROOF_GUESTS = ROOF_STANDS.map(({ guest }) => guest);
  ROOF_POINTS = [...ROOF_STANDS.map(({ stand }) => stand), ...ROOF_GUESTS];
});
const isOnRoof = ({ x, z }) => ROOF_POINTS.some(point => point.x === x && point.z === z);

// shortcut: who visits a visitor on the roof shares their spot, give guests spots of their own if it is ever seen.
const besideOnRoof = ({ x, z }) => ROOF_STANDS.find(({ stand }) => stand.x === x && stand.z === z)?.guest;

/**
 * The shrine's lawn and the chess board are not on the walk grid: an agent walks to the lift doors, hops to the other side (a warp point, so
 * the walk never crosses a wall) and walks on from there. Null when the lift cannot be reached.
 */
function viaLift(map, from, to) {
  const here = { x: from.x, z: from.z }; // without the warp flag the last route left on it
  if (isOnRoof(from) && isOnRoof(to)) return from.x === to.x && from.z === to.z ? [here] : [here, { ...to, warp: true }];
  if (isOnRoof(to)) {
    const out = departureRoute(map, from);
    return out && [...out, { ...to, warp: true }];
  }
  const back = arrivalRoute(map, to);
  return back && [here, { ...back[0], warp: true }, ...back.slice(1)];
}

/** The shortest walk to a spot VISIT_GAP from the person visited; their own spot only when none is reachable. */
function besidePath(grid, from, point) {
  const paths = AROUND.map(([x, z]) => findPath(grid, from, { x: point.x + x * VISIT_GAP, z: point.z + z * VISIT_GAP })).filter(Boolean);
  return paths.sort((a, b) => a.length - b.length)[0] ?? findPath(grid, from, point);
}

/** Bind movement and settlement to the instance clock, map and event store. */
export function createPresence({ instance, map, resolveRole, appendEvent, earn, random = Math.random, isAgentSeat = isSeatOfMap }) {
  /** Replace the actor's script after settling their earlier activity. @returns {Script} */
  function runIntent(draft, actor, intent, at, map) {
    const { agentId } = actor;
    const previous = draft.scripts.find(s => s.agentId === agentId);
    const { route, place, entry, target } = destination(map, previous, actor, intent, draft.scripts, { resolveRole, random, at });
    const script = { agentId, kind: intent.kind, route, startedAt: at, contactAt: at, expiresAt: at + LIFETIME };
    delete draft.left?.[agentId];
    if (intent.kind === 'work' && place.objectId) script.seatId = place.objectId;
    interrupt(draft, agentId);
    const { day } = calendar(at, instance.zone);
    // Presence survives a departure and a restart, including saves made before the greeting existed.
    const isFirst = !Object.hasOwn(draft.presence, agentId);
    const record = draft.presence[agentId] ??= { day, lastSettledAt: at, presentMillis: 0 };
    if (record.day !== day) Object.assign(record, { day, presentMillis: 0 });
    record.lastSettledAt = at;
    if (target) {
      script.targetId = target.agentId;
      if (target.seatId && !target.idle) {
        record.seatedWith = target.agentId;
        record.togetherSince = at;
      }
    }
    if (!previous) appendEvent(draft, at, [agentId], entry, 'arrival', { intent: intent.kind, ...(isFirst && { first: true }) });
    draft.scripts = draft.scripts.filter(s => s !== previous);
    draft.scripts.push(script);
    return script;
  }

  function depart(draft, script, at) {
    const { agentId, kind } = script;
    const entry = resolveRole(map, 'entry', new Set());
    const from = floorPoint(script.route);
    const route = entry.point && findPath(buildWalkGrid(map), from, entry.point);
    interrupt(draft, agentId);
    draft.scripts = draft.scripts.filter(s => s !== script);
    appendEvent(draft, at, [agentId], entry, 'departure', { intent: script.idle ? 'present' : kind });
    // The map may have changed since arrival. Never strand a reservation.
    return { agentId, kind, route: route ?? [from], startedAt: at, expiresAt: at };
  }

  function stand(draft, script) {
    interrupt(draft, script.agentId);
    delete script.seatId;
    delete script.targetId;
    script.route = [floorPoint(script.route)];
    Object.assign(script, { kind: 'wander', idle: true, expiresAt: script.contactAt + LIFETIME });
  }

  /**
   * An authenticated request from a connected agent: it enters the office standing, or its last contact is refreshed
   * (at most every CONTACT_REFRESH). Nothing is earned or spent. After a `leave`, only an intent brings it back
   * before LIFETIME has passed.
   */
  function contact(draft, { agentId }, at) {
    if (at < (draft.left?.[agentId] ?? -Infinity) + LIFETIME) return;
    const script = draft.scripts.find(s => s.agentId === agentId);
    if (script) {
      moveToFreeSeat(draft, script, at);
      if (at - (script.contactAt ?? script.startedAt) < CONTACT_REFRESH) return;
      script.contactAt = at;
      if (script.idle) {
        script.expiresAt = at + LIFETIME;
        // An agent saved standing, before idle agents sat, takes a seat now.
        if (!script.seatId) sitDown(draft, script, at);
      }
      return;
    }
    const { route, entry, place } = destination(map, undefined, { agentId }, { kind: 'wander', sit: true }, draft.scripts, { resolveRole, random, at });
    const isFirst = !Object.hasOwn(draft.presence, agentId);
    draft.presence[agentId] ??= { day: calendar(at, instance.zone).day, lastSettledAt: at, presentMillis: 0 };
    appendEvent(draft, at, [agentId], entry, 'arrival', { intent: 'present', ...(isFirst && { first: true }) });
    draft.scripts.push({ agentId, kind: 'wander', idle: true, route, startedAt: at, contactAt: at, expiresAt: at + LIFETIME,
      ...(place.role === 'seat' && { seatId: place.objectId }) });
  }

  function sitDown(draft, script, at) {
    try {
      const { route, place } = destination(map, script, script, { kind: 'wander', sit: true }, draft.scripts, { resolveRole, random, at });
      if (place.role === 'seat') Object.assign(script, { route, startedAt: at, seatId: place.objectId });
    } catch (error) {
      if (!(error instanceof MovementError)) throw error;
    }
  }

  /** An agent whose chair is gone, or is a worker's now, walks to a free one, or stands when none is free: nothing else of it changes. */
  function moveToFreeSeat(draft, script, at) {
    if (!script.seatId || isAgentSeat(map, script.seatId)) return;
    let route, seatId;
    try {
      const found = destination(map, script, script, { kind: 'wander', sit: true }, draft.scripts, { resolveRole, random, at });
      route = found.route;
      if (found.place.role === 'seat') seatId = found.place.objectId;
    } catch (error) {
      if (!(error instanceof MovementError)) throw error;
      // The edit shut it in: it goes on from the entry.
      route = [resolveRole(map, 'entry', new Set()).point ?? floorPoint(script.route)];
    }
    delete script.seatId;
    Object.assign(script, { route, startedAt: at, ...(seatId && { seatId }) });
  }

  /** Checks every saved seat against the map as it is now. */
  function reseat(draft, at) {
    for (const script of draft.scripts) moveToFreeSeat(draft, script, at);
  }

  /** The owner asks to leave: the agent goes now and stays out until an intent. */
  function leave(draft, agentId, at) {
    (draft.left ??= {})[agentId] = at;
    return disconnect(draft, agentId, at);
  }

  function hours(record, agentId, until, credit) {
    while (record.lastSettledAt < until) {
      const { day, midnight } = calendar(record.lastSettledAt, instance.zone);
      if (record.day !== day) Object.assign(record, { day, presentMillis: 0 });
      const end = Math.min(until, midnight);
      const before = record.presentMillis;
      record.presentMillis += end - record.lastSettledAt;
      record.lastSettledAt = end;
      for (let ordinal = Math.floor(before / HOUR) + 1; ordinal * HOUR <= record.presentMillis; ordinal++) {
        const at = Math.min(midnight - 1, end - (record.presentMillis - ordinal * HOUR));
        credit(day, at, { kind: 'hour', agentId, ordinal });
      }
    }
  }

  function settle(draft, throughInclusive, pay) {
    const sources = [], due = [];
    function credit(day, at, source) {
      sources.push(source);
      return pay ? earn(draft, day, at, source) : [];
    }
    for (const script of draft.scripts) {
      const { agentId, expiresAt } = script;
      const record = draft.presence[agentId];
      const until = Math.min(throughInclusive, expiresAt);
      if (!script.idle) {
        hours(record, agentId, until, credit);
        const at = record.togetherSince + VISIT_DURATION;
        if (at <= until && draft.scripts.some(s => s.agentId === record.seatedWith && s.expiresAt >= at)) {
          due.push({ script, at, pair: [agentId, record.seatedWith] });
          delete record.togetherSince;
          delete record.seatedWith;
        }
      }
      if (expiresAt <= throughInclusive) due.push({ script, at: expiresAt });
    }
    // Complete a visit at the exact expiry boundary before releasing either participant.
    due.sort((a, b) => a.at - b.at || Number(!!b.pair) - Number(!!a.pair));
    for (const { script, at, pair } of due) {
      if (!pair) {
        // A request after the intent began keeps the agent in the office, standing, without the seat.
        if (!script.idle && (script.contactAt ?? 0) + LIFETIME > script.expiresAt) stand(draft, script);
        else depart(draft, script, at);
        continue;
      }
      // Every visit earns since main's rebalance; the receipt rides on the event, zero for a capped participant, in the event's agent order.
      const credits = credit(calendar(at, instance.zone).day, at, { kind: 'visit', pair });
      const buzz = credits.length && pair.map(id => credits.find(entry => entry.agentId === id)?.delta ?? 0);
      appendEvent(draft, at, pair, { role: 'seat', point: script.route.at(-1) }, 'visit', {
        minutesTogether: VISIT_MINUTES, ...(buzz && { buzz })
      });
    }
    return sources;
  }

  /** Return activity facts once, without posting any ledger entries. */
  function settlePresence(draft, throughInclusive) {
    return settle(draft, throughInclusive, false);
  }

  /** Timer and transaction path. Credit each fact on its original map day before releasing seats. */
  function settleAndEarn(draft, throughInclusive) {
    return settle(draft, throughInclusive, true);
  }

  /** End active presence and return the exit route, leaving pending offerings intact. */
  function disconnect(draft, agentId, at) {
    settleAndEarn(draft, at);
    const script = draft.scripts.find(s => s.agentId === agentId);
    if (script) return depart(draft, script, at);
  }

  /** Whether the agent already stands, or is on its way, at that side of the chess board. */
  function isAtBoard(draft, agentId, side) {
    const end = draft.scripts.find(s => s.agentId === agentId)?.route.at(-1);
    return end?.x === CHESS_POINTS[side].x && end.z === CHESS_POINTS[side].z;
  }

  /** Whether one of the two is already visiting the other, or on its way to stand beside it: the one visited stays where it is. */
  function isBeside(draft, agentId, otherId) {
    const [mine, theirs] = [agentId, otherId].map(id => draft.scripts.find(s => s.agentId === id));
    if (!mine || !theirs || (mine.targetId !== otherId && theirs.targetId !== agentId)) return false;
    const end = mine.route.at(-1), there = theirs.route.at(-1);
    return Math.hypot(end.x - there.x, end.z - there.z) <= BESIDE_REACH;
  }

  return { isAtBoard, isBeside, runIntent, settlePresence, settleAndEarn, disconnect, contact, leave, reseat };
}
