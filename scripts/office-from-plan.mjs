#!/usr/bin/env node
// Turns an office plan (offices/<name>/plan.json) into the files of its folder that follow from it, with the block kinds and the
// furniture models of the engine (src/shared/furniture.js). The same plan gives the same bytes: every choice is seeded by the room's name.
//
//   node scripts/office-from-plan.mjs offices/demo
//
// map.json is made whole. In the others only what follows from the plan is written, and what a person wrote is kept:
//   roof.json    made: outline, zones, courtyard, elevator, escapePlan        kept: lawnProps, figures
//   people.json  made: receptionist's block and desk, stops                   kept: hours, model, colleagues, rounds, hidden
//   tour.json    made: the walk, and the places of each stop titled as a room kept: the stops, their order and texts
//
// A plan is { company, rooms: [{ name, kind, at: [x, z], size: [w, d], desks?, seats?, door | doors }] } in metres, x to
// the east and z to the south. Rooms are rectangles that tile the floor; a door is { side: n|e|s|w, at, entry? } with `at` the
// distance in metres from the side's north or west end to the door's middle. `desks` counts workstations, `seats` the chairs
// round a meeting table. Kinds: team, office, open, meeting, reception, booths, kitchen, lounge, toilets, storage,
// corridor, courtyard (the garden), terrace (where the elevator arrives).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { droneGaps } from '../src/shared/characters.js';
import { formatMap } from '../src/shared/format-map.js';
import { FURNITURE } from '../src/shared/furniture.js';
import { hash } from '../src/shared/hash.js';
import { rectBounds } from '../src/shared/floor-footprints.js';
import { DESK_TOP, KINDS } from '../src/shared/kinds-schema.js';
import { EMPTY_OFFICE, setOffice } from '../src/shared/office.js';
import { buildWalkGrid, cellOf, findPath, objectFootprintOf } from '../src/shared/walk-grid.js';
import { subtractRects } from '../src/scene/rectangles.js';

const THICK = 0.12;
const DOOR_GAP = 1.2;
const DESK_DEPTH = 0.78;
const CHAIR_BEHIND = 0.85; // chair centre to desk centre
const PITCH = 1.8; // desks side by side
const DOOR_ZONE = 0.9; // half-side of the square kept free in front of every door
const PEOPLE_PLACED = 12;
const LIGHT_HEIGHT = 2.8;
const LIGHT_AREA = 40;
const ISLAND_DESKS = 6;
const EPS = 1e-6;
const PROBE = 0.01; // how far past a wall's line its other side is looked at
const OUTWARDS = { n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0] };
const SLUG_MOST = 40; // a block's id is at most 64: the room, the thing and its number
const DOCK = 'dock';
const CABIN = 1.2;
const PANEL_MOST = 5;
const TERRACE = { w: 6.5, d: 9 };
const LIFT = { w: 5.1, d: 2.75, inset: 0.63, width: 4.22, depth: 2.4 }; // the floor left out for the pavilion (src/shared/elevator.js), and the pavilion

// What a room's walls are made of towards a neighbour; the stricter of two sides wins.
const WALLS = { team: 'glass', office: 'glass', meeting: 'glass', reception: 'glass', kitchen: 'glass', booths: 'none', toilets: 'wall',
  storage: 'wall', lounge: 'low', corridor: 'none', open: 'none', courtyard: 'none', terrace: 'none' };
const OUTDOORS = ['courtyard', 'terrace'];
// The zones of the map: the engine draws each on its own, so there are few, whatever the number of rooms.
const ZONES = { 'Work rooms': ['team', 'office', 'open'], 'Common rooms': ['meeting', 'booths', 'reception', 'kitchen', 'lounge', 'toilets', 'storage', 'corridor'], 'Terrace and entrance': ['terrace'] };
const RANK = { none: 0, low: 1, glass: 2, wall: 3 };
const FLOORS = { team: 'oakFloor', office: 'oakFloor', open: 'oakFloor', meeting: 'oakFloor', lounge: 'oakFloor', reception: 'tileFloor',
  booths: 'tileFloor', kitchen: 'tileFloor', toilets: 'bathFloor', storage: 'tileFloor', corridor: 'tileFloor', terrace: 'tileFloor' };
const NAMES = ['Mara', 'Teo', 'Iris', 'Noor', 'Jonas', 'Lena', 'Omar', 'Vera', 'Kai', 'Nell', 'Pau', 'Rin'];

const r3 = (v) => Math.round(v * 1000) / 1000;
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function seeded(text) {
  let a = hash(text);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A point in a rotated frame: (lx, lz) beside the origin (x, z), turned by rot degrees as blocks are. */
function local(x, z, rot, lx, lz) {
  const a = rot * Math.PI / 180;
  return [x + Math.cos(a) * lx + Math.sin(a) * lz, z - Math.sin(a) * lx + Math.cos(a) * lz];
}

const part = (mat, w, h, d, x = 0, y = h / 2, z = 0) => ({ mat, size: [w, h, d], at: [x, r3(y), z] });

function roomOf(def, rooms) {
  const [x, z] = def.at, [w, d] = def.size;
  return { ...def, x0: x, z0: z, x1: x + w, z1: z + d, cx: x + w / 2, cz: z + d / 2, slug: slug(def.name), blocks: [], solids: [], count: {}, random: seeded(def.name), nth: rooms.filter(({ kind }) => kind === def.kind).length };
}

const roomAt = (rooms, x, z) => rooms.find((r) => r.x0 < x && x < r.x1 && r.z0 < z && z < r.z1);
const refuse = (problems) => { if (problems.length) throw new Error(problems.join('\n')); };

/** Refuses rooms that cannot be made, one line for each mistake. */
function checkPlan(defs) {
  if (!Array.isArray(defs)) throw new Error('the plan needs "rooms": a list of rooms');
  const kinds = Object.keys(WALLS), problems = [], byId = new Map(), isPair = (value) => Array.isArray(value) && value.length === 2 && value.every(Number.isFinite);
  defs.forEach((def, i) => {
    const { name, kind, at, size, desks } = def ?? {};
    if (typeof name !== 'string' || !name.trim()) { problems.push(`room ${i + 1}: needs a "name"`); return; }
    const say = (text) => problems.push(`room "${name}": ${text}`), id = slug(name), twin = byId.get(id);
    if (!id) say('its blocks are named after it, so its name needs letters a to z or digits');
    else if (id.length > SLUG_MOST) say(`its blocks are named after it, so its name takes at most ${SLUG_MOST} characters`);
    else if (id === DOCK) say('that is the name of the drone\'s own stop, give it another name');
    else if (twin) problems.push(twin === name ? `two rooms are named "${name}": give each its own name` : `rooms "${twin}" and "${name}" would give their blocks the same names: change one`);
    else byId.set(id, name);
    if (!kinds.includes(kind)) say(`unknown kind "${kind}", use one of ${kinds.join(', ')}`);
    if (!isPair(at) || !isPair(size) || size.some((metres) => metres <= 0)) say('needs "at": [x, z] and "size": [w, d] in metres');
    else if (kind === 'terrace' && (size[0] < TERRACE.w || size[1] < TERRACE.d)) say(`the elevator stands here, make it at least ${TERRACE.w} by ${TERRACE.d} m`);
    if (['team', 'open'].includes(kind) && desks % 2) say('desks stand in pairs, give it an even number');
    if (doorListOf(def).some((door) => !Object.hasOwn(OUTWARDS, door?.side) || !Number.isFinite(door.at))) say('door side must be n, e, s or w, and its "at" a number of metres');
  });
  for (const kind of [...OUTDOORS, 'reception']) if (defs.filter((def) => def?.kind === kind).length !== 1) problems.push(`the plan needs one room of kind "${kind}"`);
  refuse(problems);
}

/** Refuses rooms that do not tile the floor and doors that lead nowhere. */
function checkFloorPlan(rooms) {
  const problems = [];
  rooms.forEach((a, i) => {
    for (const b of rooms.slice(i + 1)) {
      if (a.x0 < b.x1 - EPS && b.x0 < a.x1 - EPS && a.z0 < b.z1 - EPS && b.z0 < a.z1 - EPS) problems.push(`rooms "${a.name}" and "${b.name}" overlap: move or shrink one`);
    }
  });
  problems.push(...gapsOf(rooms));
  for (const door of rooms.flatMap(doorsOf)) {
    const { room, side, at, x, z, isHorizontal } = door, length = r3(isHorizontal ? room.x1 - room.x0 : room.z1 - room.z0), half = DOOR_GAP / 2, [dx, dz] = OUTWARDS[side];
    const said = `room "${room.name}": the door on side ${side} at ${at}`, reach = half - PROBE;
    if (at < half - EPS || at > length - half + EPS) problems.push(`${said} is not on that side, ${length} m long: put its "at" from ${half} to ${r3(length - half)}`);
    else if (![-reach, 0, reach].every((t) => roomAt(rooms, x + dx * PROBE + (isHorizontal ? t : 0), z + dz * PROBE + (isHorizontal ? 0 : t)))) problems.push(`${said} opens on no room: move it to a side shared with another room`);
  }
  refuse(problems);
}

/** The places without floor that have a room on both sides, a line for each two rooms. */
function gapsOf(rooms) {
  const middles = (from, to) => [...new Set(rooms.flatMap((room) => [room[from], room[to]]))].sort((p, q) => p - q).flatMap((end, i, all) => (end - all[i - 1] > EPS ? [(end + all[i - 1]) / 2] : []));
  const lines = new Map();
  for (const x of middles('x0', 'x1')) for (const z of middles('z0', 'z1')) {
    if (roomAt(rooms, x, z)) continue;
    const [gap] = [['x0', 'x1', x, 'z0', 'z1', z], ['z0', 'z1', z, 'x0', 'x1', x]].flatMap(([from, to, at, low, high, side]) => {
      const inLine = rooms.filter((room) => room[low] < side && side < room[high]);
      const before = inLine.filter((room) => room[to] < at).sort((a, b) => b[to] - a[to])[0], after = inLine.filter((room) => room[from] > at).sort((a, b) => a[from] - b[from])[0];
      return before && after ? [{ names: `rooms "${before.name}" and "${after.name}"`, width: after[from] - before[to] }] : [];
    }).sort((a, b) => a.width - b.width);
    if (gap && !lines.has(gap.names)) lines.set(gap.names, `${gap.names} have a gap of ${gap.width.toFixed(2)} m between them at x ${x.toFixed(2)}, z ${z.toFixed(2)}: move or widen one`);
  }
  return [...lines.values()];
}

// ---- walls and doors -------------------------------------------------------------------------------------------------

const doorListOf = (def) => [].concat(def.door ?? [], def.doors ?? []);

function doorsOf(room) {
  return doorListOf(room).map((door) => {
    const along = { n: [room.x0 + door.at, room.z0], s: [room.x0 + door.at, room.z1], w: [room.x0, room.z0 + door.at], e: [room.x1, room.z0 + door.at] }[door.side];
    return { ...door, room, x: along[0], z: along[1], isHorizontal: door.side === 'n' || door.side === 's' };
  });
}

function styleBetween(a, b) {
  if (a === b) return null;
  const sides = [a, b].filter((room) => room && !OUTDOORS.includes(room.kind));
  if (!sides.length) return null;
  if (sides.length === 1) return sides.some((room) => WALLS[room.kind] === 'wall') ? 'wall' : 'exterior';
  const style = sides.map((room) => WALLS[room.kind]).sort((p, q) => RANK[q] - RANK[p])[0];
  return style === 'none' ? null : style;
}

/** Wall runs { isHorizontal, line, from, to, style }, with door gaps cut and the pieces joined end to end. */
function wallRuns(rooms, doors) {
  const xs = [...new Set(rooms.flatMap((r) => [r.x0, r.x1]))].sort((p, q) => p - q);
  const zs = [...new Set(rooms.flatMap((r) => [r.z0, r.z1]))].sort((p, q) => p - q);
  const runs = [];
  const add = (isHorizontal, line, from, to, style) => {
    const last = runs.findLast((run) => run.isHorizontal === isHorizontal && run.line === line);
    if (last && last.to === from && last.style === style) last.to = to;
    else if (style) runs.push({ isHorizontal, line, from, to, style });
  };
  for (const z of zs) for (let i = 1; i < xs.length; i++) {
    const m = (xs[i - 1] + xs[i]) / 2;
    add(true, z, xs[i - 1], xs[i], styleBetween(roomAt(rooms, m, z - PROBE), roomAt(rooms, m, z + PROBE)));
  }
  for (const x of xs) for (let i = 1; i < zs.length; i++) {
    const m = (zs[i - 1] + zs[i]) / 2;
    add(false, x, zs[i - 1], zs[i], styleBetween(roomAt(rooms, x - PROBE, m), roomAt(rooms, x + PROBE, m)));
  }
  const cut = [];
  for (const run of runs) {
    let pieces = [{ ...run, isFree: [false, false] }];
    for (const door of doors.filter((d) => d.isHorizontal === run.isHorizontal && (d.isHorizontal ? d.z : d.x) === run.line)) {
      const at = door.isHorizontal ? door.x : door.z;
      pieces = pieces.flatMap((p) => at - DOOR_GAP / 2 < p.from - EPS || at + DOOR_GAP / 2 > p.to + EPS ? [p]
        : [{ ...p, to: at - DOOR_GAP / 2, isFree: [p.isFree[0], true] }, { ...p, from: at + DOOR_GAP / 2, isFree: [true, p.isFree[1]] }]);
    }
    cut.push(...pieces);
  }
  return cut;
}

/** Shorten or lengthen the ends of wall runs so that no two walls overlap and no corner is left open. */
function joined(runs) {
  const reaches = (list, at) => ({
    before: list.some((r) => r.from < at - EPS && r.to >= at - EPS), after: list.some((r) => r.to > at + EPS && r.from <= at + EPS)
  });
  return runs.map((run) => {
    const across = runs.filter((r) => r.isHorizontal !== run.isHorizontal);
    const ends = [run.from, run.to].map((at, i) => {
      if (run.isFree[i]) return at;
      const sign = i ? -1 : 1;
      if (run.isHorizontal) {
        // A vertical wall through this end takes the corner.
        return across.some((v) => v.line === at && v.from - EPS <= run.line && run.line <= v.to + EPS) ? at + sign * THICK / 2 : at;
      }
      // Another run of the same line carries on from this end: they simply meet.
      if (runs.some((r) => r !== run && r.isHorizontal === run.isHorizontal && r.line === run.line && (i ? r.from : r.to) === at)) return at;
      const { before, after } = reaches(across.filter((h) => h.line === at), run.line);
      if (before && after) return at + sign * THICK / 2;
      return before || after ? at - sign * THICK / 2 : at;
    });
    return { ...run, from: ends[0], to: ends[1] };
  });
}

/** A long run as panels of the same length, each with its own frame. */
function panels(run) {
  const count = Math.ceil((run.to - run.from) / PANEL_MOST - EPS), length = (run.to - run.from) / count;
  return Array.from({ length: count }, (_, i) => ({ ...run, from: run.from + i * length, to: run.from + (i + 1) * length }));
}

function wallBlock(run, n) {
  const len = r3(run.to - run.from), mid = r3((run.from + run.to) / 2);
  const pos = run.isHorizontal ? [mid, 0, run.line] : [run.line, 0, mid], rot = run.isHorizontal ? 0 : 90;
  const base = { pos, rot };
  if (run.style === 'low') {
    return { id: `partition-${n}`, kind: 'custom', label: `Low partition ${n}`, ...base, category: 'Arredo', parts: [part('whiteWall', len, 1.05, THICK)] };
  }
  // The engine adds the frame to a glass wall's footprint, so the field is thinner and the footprint is THICK everywhere.
  const fields = { exterior: { mat: 'glassExt', isExteriorGlass: true, withMullions: true, thick: THICK - 0.04 }, glass: { mat: 'frosted', frostedBand: true, thick: THICK - 0.02 },
    wall: { mat: 'beigeWall', thick: THICK } }[run.style];
  return { id: `wall-${run.style}-${n}`, kind: 'wall', label: `${run.style === 'exterior' ? 'Glass facade' : run.style === 'glass' ? 'Glass wall' : 'Wall'} ${n}`, ...base, len, ...fields };
}

function doorBlock(door, n) {
  const { room } = door;
  return {
    id: `door-${room.slug}-${n}`, kind: 'custom', label: `Door of ${room.name}`, pos: [r3(door.x), 0, r3(door.z)], rot: door.isHorizontal ? 0 : 90,
    ...(door.entry && { role: 'entry' }), category: 'Struttura',
    parts: [part('aluFrame', 0.05, 2.1, 0.07, -0.575, 1.05), part('aluFrame', 0.05, 2.1, 0.07, 0.575, 1.05), part('aluFrame', 1.1, 0.06, 0.07, 0, 2.07),
      { ...part('frosted', 1.1, 2, 0.03, 0, 1), castShadow: false }, part('steelInox', 0.03, 0.9, 0.04, 0.45, 1.05, -0.05), part('steelInox', 0.03, 0.9, 0.04, 0.45, 1.05, 0.05)],
    isPassable: true
  };
}

// ---- furniture ------------------------------------------------------------------------------------------------------

// The things with a kind of their own; every other name is one of the engine's models.
const PLAIN = {
  desk: ['desk'], chair: ['chair'], monitor: ['monitor'], 'wide-monitor': ['monitor', { ultrawide: true }], laptop: ['laptop'], booth: ['phoneBooth'], divider: ['bubbleDivider'],
  plant: ['plant', { isTall: true }], 'small-plant': ['plant', { isTall: false }], extinguisher: ['extinguisher'],
  'coat-stand': ['coatStand', { hasCoats: true, white: false }], 'white-coat-stand': ['coatStand', { hasCoats: true, white: true }],
  ...Object.fromEntries(['yellow', 'blue', 'grey', 'brown'].map((color) => [`${color}-bin`, ['bin', { color }]]))
};
// A chair needs room behind it; the others the width of somebody passing, unless they stand in a row along a wall.
const ROOM_ROUND = 0.45, ROOM_IN_A_ROW = 0.05;

function templateOf(name) {
  if (PLAIN[name]) return { kind: PLAIN[name][0], y: KINDS[PLAIN[name][0]].y ?? 0, fields: PLAIN[name][1] };
  const { kind, y, starts } = FURNITURE[name];
  return { kind, y, fields: { model: name, ...structuredClone(starts) } };
}

/** Adds a block to its room and reserves its floor; returns the block. `round` is the metres kept free on its sides. */
function put(room, name, x, z, rot = 0, { y, round = ROOM_ROUND, fields = {}, template = templateOf(name) } = {}) {
  const n = room.count[name] = (room.count[name] ?? 0) + 1;
  const block = { id: `${room.slug}-${name}-${n}`, kind: template.kind, label: `${room.name} ${name.replaceAll('-', ' ')} ${n}`, pos: [r3(x), y ?? template.y, r3(z)], rot, ...template.fields, ...fields };
  room.blocks.push(block);
  const footprint = objectFootprintOf(block);
  if (footprint && (y ?? template.y) < DESK_TOP) room.solids.push({ ...rectBounds(footprint), round });
  return block;
}
/** An object the engine has no model for, made of its own parts. */
const made = (room, name, x, z, rot, parts, { y = 0, ...options } = {}) => put(room, name, x, z, rot, { ...options, template: { kind: 'custom', y, fields: { category: 'Arredo', parts } } });

const overlaps = (a, b, margin = 0) => a.left < b.right + margin && b.left < a.right + margin && a.back < b.front + margin && b.back < a.front + margin;
const isFree = (room, ctx, box, isInARow) => room.solids.every((solid) => !overlaps(box, solid, isInARow ? Math.min(solid.round, ROOM_ROUND) : ROOM_ROUND))
  && ctx.doors.every(({ x, z }) => !overlaps(box, { left: x - DOOR_ZONE, right: x + DOOR_ZONE, back: z - DOOR_ZONE, front: z + DOOR_ZONE }));

const TURN = { n: 0, e: 270, s: 180, w: 90 }; // a thing with its back to that wall looks into the room
const SPOT_STEP = 0.1;
const FRONT_ONLY = ['cupboards', 'extinguisher'];

/**
 * Stands or hangs a thing with its back to a wall, as near as it can to a share (0 to 1) of the way from the wall's north or
 * west end; on the next walls when that one has no room, and nowhere when none has.
 * @returns {any} the block, or null
 */
function against(room, ctx, name, side, share, options = {}) {
  const template = options.template ?? templateOf(name), { w, d } = KINDS[template.kind].footprint(template.fields ?? {});
  // The camera looks from the south-west: what hangs, or is only a front, goes where that front is seen.
  const all = template.y > DESK_TOP || FRONT_ONLY.includes(name) ? ['n', 'e'] : Object.keys(TURN);
  for (const wall of all.toSorted((a, b) => (b === side) - (a === side))) {
    const isAcross = wall === 'n' || wall === 's', length = isAcross ? room.x1 - room.x0 : room.z1 - room.z0;
    const edge = THICK / 2 + w / 2 + ROOM_IN_A_ROW, inset = THICK / 2 + d / 2 + 0.02;
    const spots = Array.from({ length: Math.max(0, Math.floor((length - 2 * edge) / SPOT_STEP + EPS) + 1) }, (_, i) => edge + i * SPOT_STEP)
      .sort((a, b) => Math.abs(a - share * length) - Math.abs(b - share * length) || a - b);
    for (const t of spots) {
      const x = isAcross ? room.x0 + t : wall === 'w' ? room.x0 + inset : room.x1 - inset, z = !isAcross ? room.z0 + t : wall === 'n' ? room.z0 + inset : room.z1 - inset;
      const [hx, hz] = isAcross ? [w / 2, d / 2] : [d / 2, w / 2];
      if (isFree(room, ctx, { left: x - hx, right: x + hx, back: z - hz, front: z + hz }, true)) return put(room, name, x, z, TURN[wall], { round: ROOM_IN_A_ROW, ...options });
    }
  }
  return null;
}
/** Things along the walls: [name, side, share] each. */
const dress = (room, ctx, things) => things.forEach(([name, side, share]) => against(room, ctx, name, side, share));

/** A desk with its screen and what its owner left on it, and the chair on the side they look from. */
function workstation(room, ctx, x, z, rot) {
  put(room, 'desk', x, z, rot, { round: 0.1 });
  const on = (name, lx, lz, turn = 180) => { const [px, pz] = local(x, z, rot, lx, lz); put(room, name, px, pz, (rot + turn) % 360, { y: DESK_TOP }); };
  on(room.random() < 0.25 ? 'wide-monitor' : 'monitor', 0, 0.2);
  const thing = room.random();
  if (thing < 0.3) on('desk-lamp', 0.58, 0.18);
  else if (thing < 0.5) on('bottle', 0.52, -0.05);
  else if (thing < 0.7) on('bottle-blue', -0.55, 0);
  else if (thing < 0.85) on('laptop', -0.52, -0.08);
  const [cx, cz] = local(x, z, rot, 0, -CHAIR_BEHIND);
  const chair = put(room, 'chair', cx, cz, (rot + Math.round((room.random() - 0.5) * 8) + 360) % 360);
  ctx.stations.push({ chair, room });
}

/** Two rows of desks back to back, centred on (x, z), the row turned by rot. */
function island(room, ctx, x, z, rot, desks) {
  const perRow = desks / 2;
  for (let i = 0; i < perRow; i++) {
    const lx = (i - (perRow - 1) / 2) * PITCH;
    for (const [lz, turn] of [[-DESK_DEPTH / 2, 0], [DESK_DEPTH / 2, 180]]) workstation(room, ctx, ...local(x, z, rot, lx, lz), (rot + turn) % 360);
  }
}

const AT_THE_WALL = THICK / 2 + 0.04 + DESK_DEPTH / 2;

// Each room of a kind takes the next arrangement of its kind.
const TEAMS = [
  (room, ctx) => {
    island(room, ctx, room.cx - 0.4, room.cz + 0.2, 0, room.desks);
    dress(room, ctx, [['bookcase-wood', 'n', 0.2], ['bookcase-wood', 'n', 0.33], ['whiteboard-magnetic', 'n', 0.62], ['plant', 'n', 1], ['drawers', 'w', 0.35], ['coat-stand', 'e', 0.6], ['small-plant', 'w', 1], ['backpack', 'w', 0.55]]);
  },
  (room, ctx) => {
    const half = Math.ceil(room.desks / 2);
    for (let i = 0; i < half; i++) workstation(room, ctx, room.x0 + 1.2 + i * PITCH, room.z0 + AT_THE_WALL, 180);
    for (let i = 0; i < room.desks - half; i++) workstation(room, ctx, room.x1 - AT_THE_WALL, room.z1 - 1.2 - i * PITCH, 90);
    put(room, 'round-table', room.cx - 0.7, room.z1 - 2, 0);
    for (const turn of [90, 210, 330]) put(room, 'cafe-chair', ...local(room.cx - 0.7, room.z1 - 2, turn, 0, -0.84), turn, { round: 0.1 });
    dress(room, ctx, [['bookcase', 'n', 0.72], ['plant', 'n', 1], ['whiteboard-framed', 'n', 0.86], ['sideboard', 'w', 0.65], ['white-coat-stand', 's', 0.45], ['drawers-dark', 'n', 0.53]]);
  },
  (room, ctx) => {
    island(room, ctx, room.cx + 0.1, room.cz - 0.2, 90, room.desks);
    dress(room, ctx, [['sideboard-wide', 'n', 0.5], ['whiteboard', 'e', 0.35], ['cartons', 'w', 0.9], ['plant', 'n', 0], ['printer', 'e', 0.62], ['bookcase', 'n', 0.3], ['bookcase-wood', 'n', 0.72], ['small-plant', 'n', 1], ['coat-stand', 'w', 0.55]]);
  }
];
const OFFICES = { pair: [
  (room, ctx) => {
    island(room, ctx, room.cx - 0.2, room.cz + 0.3, 90, room.desks);
    dress(room, ctx, [['bookcase-wood', 'n', 0.12], ['bookcase-wood', 'n', 0.3], ['plant', 's', 1], ['small-plant', 's', 0], ['whiteboard', 'e', 0.3], ['coat-stand', 'n', 0.5]]);
  },
  (room, ctx) => {
    for (let i = 0; i < room.desks; i++) workstation(room, ctx, room.x1 - AT_THE_WALL, room.z1 - 1.15 - i * PITCH, 90);
    put(room, 'round-table', room.x0 + 1.85, room.z1 - 2.4, 0, { round: 0.2 });
    dress(room, ctx, [['sofa', 'w', 0.62], ['bookcase', 'n', 0.42], ['picture', 'n', 0.25], ['plant', 'w', 1], ['small-plant', 'w', 0.32], ['white-coat-stand', 'n', 0.1], ['backpack', 's', 0.45]]);
  }
], single: [
  (room, ctx) => {
    workstation(room, ctx, room.cx + 0.25, room.z1 - 2.3, 180);
    dress(room, ctx, [['plant', 's', 0], ['bookcase', 'n', 0.8], ['whiteboard', 'e', 0.4], ['drawers-wide', 's', 1]]);
  },
  (room, ctx) => {
    workstation(room, ctx, room.x1 - AT_THE_WALL, room.cz + 0.6, 90);
    dress(room, ctx, [['bookcase-wood', 'n', 0.75], ['beanbag', 'w', 0.72], ['plant', 's', 1], ['coat-stand', 'w', 0.4]]);
  }
] };
const byTurn = (list, room, ctx) => list[room.nth % list.length](room, ctx);

function furnishOffice(room, ctx) {
  if (room.desks === 1) OFFICES.single[ctx.count.single++ % OFFICES.single.length](room, ctx);
  else if (room.desks === 2) OFFICES.pair[ctx.count.pair++ % OFFICES.pair.length](room, ctx);
  else throw new Error(`room "${room.name}": an office has 1 or 2 desks, use the kind "team" for more`);
}

function furnishOpen(room, ctx) {
  const islands = Math.ceil(room.desks / ISLAND_DESKS), passage = 2.4, pitch = (room.x1 - room.x0 - passage) / islands;
  let left = room.desks;
  for (let i = 0; i < islands; i++) {
    const desks = Math.min(left, ISLAND_DESKS), x = room.x0 + pitch * (i + 0.5);
    left -= desks;
    island(room, ctx, x, room.cz + (i % 2 ? 0.5 : -0.3), 90, desks);
    if (i) for (const dz of [-1.7, 1.1]) put(room, 'plant', x - pitch / 2, room.cz + dz, 0);
  }
  dress(room, ctx, [['sideboard', 'n', 0.1], ['sideboard-wide', 'n', 0.2], ['whiteboard-magnetic', 'n', 0.42], ['cupboards', 'n', 0.62], ['plant', 'n', 0], ['copier', 'e', 0.36], ['lockers', 'e', 0.52], ['lockers', 'e', 0.68],
    ['plant', 'e', 1], ['bookcase-wood', 'w', 0.08], ['small-plant', 'w', 0.55], ['coat-stand', 's', 0.45], ['drawers', 'w', 0.8], ['blue-bin', 's', 0.05], ['yellow-bin', 's', 0.09], ['extinguisher', 'e', 0.8]]);
}

function furnishMeeting(room, ctx) {
  const x = room.cx, z = room.cz;
  if (room.seats > 4) {
    const perSide = Math.ceil((room.seats - 2) / 2), w = perSide * 0.95 + 0.4;
    put(room, 'meeting-table', x, z, 0, { fields: { w, d: 1.3 } });
    for (let i = 0; i < perSide; i++) {
      const cx = x + (i - (perSide - 1) / 2) * 0.95;
      put(room, 'chair', cx, z - 1.05, 0);
      put(room, 'chair', cx, z + 1.05, 180);
    }
    put(room, 'chair', x - w / 2 - 0.4, z, 90);
    if (room.seats % 2 === 0) put(room, 'chair', x + w / 2 + 0.4, z, 270);
    dress(room, ctx, [['tv-cart', 'e', 0.5], ['whiteboard-framed', 'n', 0.3], ['sideboard-wide', 'n', 0.55], ['plant', 'n', 1], ['plant', 'n', 0], ['small-plant', 'e', 1], ['coat-stand', 's', 0.5]]);
  } else {
    put(room, 'meeting-table', x + 0.2, z, 0, { fields: { w: 1.4, d: 1.4 } });
    for (const rot of [0, 90, 180, 270].slice(0, room.seats)) put(room, 'chair', ...local(x + 0.2, z, rot, 0, -1.08), rot);
    dress(room, ctx, [['whiteboard-magnetic', 'e', 0.5], ['bookcase', 'n', 0.2], ['bookcase', 'n', 0.36], ['plant', 'n', 1], ['small-plant', 's', 1], ['white-coat-stand', 'w', 0.55]]);
  }
}

function furnishReception(room, ctx) {
  const x = room.x0 + 3.1, z = room.z0 + 2.3, w = 2.6;
  made(room, 'reception-desk', x, z, 0, [part('whiteFurn', w, 1.05, 0.06, 0, 0.525, 0.33), part('receptionFront', w, 0.84, 0.02, 0, 0.5, 0.37), part('whiteFurn', 0.06, 1.05, 0.7, -w / 2 + 0.03, 0.525, -0.05),
    part('whiteFurn', 0.06, 1.05, 0.7, w / 2 - 0.03, 0.525, -0.05), part('deskTop', w - 0.12, 0.05, 0.66, 0, 0.735, -0.03)], { fields: { model: 'reception-desk' } });
  put(room, 'monitor', x + 0.45, z + 0.05, 180, { y: DESK_TOP });
  put(room, 'bottle', x + 0.95, z, 0, { y: DESK_TOP });
  put(room, 'chair', x, z - 0.85, 0);
  room.blocks.push({ id: RECEPTIONIST, kind: 'person', label: 'Dana at the reception', pos: [r3(x), 0, r3(z - 0.75)], rot: 0, seated: true });
  room.blocks.push({ id: 'reception-banner', kind: 'wall', label: 'Reception banner', pos: [r3(x), 0, r3(room.z0 + 0.2)], rot: 0, len: 3.2, thick: 0.08, mat: 'banner' });
  room.solids.push({ left: x - 1.6, right: x + 1.6, back: room.z0, front: room.z0 + 0.25, round: ROOM_IN_A_ROW });
  against(room, ctx, 'sofa', 'e', 0.52);
  against(room, ctx, 'sofa-burgundy', 's', 0.36);
  put(room, 'round-table', room.x0 + 2.1, room.z1 - 2.05, 0, { round: 0.2 });
  against(room, ctx, 'escape-plan', 'e', 0.28, { template: { kind: 'custom', y: 1.05, fields: { category: 'Oggetti', parts: [part('aluFrame', 0.66, 0.8, 0.03), part('escapePlan', 0.6, 0.74, 0.01, 0, 0.4, 0.02)] } } });
  dress(room, ctx, [['plant', 'w', 1], ['plant', 'n', 0], ['bookcase-wood', 'n', 0.62], ['coat-stand', 'n', 0.7], ['plant', 'e', 0.7], ['small-plant', 's', 0.62], ['small-plant', 'w', 0.55], ['extinguisher', 'e', 0.18]]);
}

function furnishBooths(room, ctx) {
  dress(room, ctx, [['booth', 'n', 0.16], ['booth', 'n', 0.43], ['plant', 'n', 1], ['copier', 'e', 0.34], ['printer', 'e', 0.47], ['lockers', 'e', 0.7], ['cartons', 'w', 0.8], ['small-plant', 'w', 0.5]]);
  const x = room.cx - 0.2, z = room.cz + 0.9;
  put(room, 'round-table', x, z, 0);
  for (const turn of [30, 150, 270]) put(room, 'stool', ...local(x, z, turn, 0, -0.75), turn, { round: 0.2 });
}

function furnishKitchen(room, ctx) {
  dress(room, ctx, [['fridge', 'e', 0.06], ['kitchenette', 'e', 0.29], ['coffee-machine', 'e', 0.55], ['snack-machine', 'e', 0.7], ['kitchen-shelf', 'e', 0.83]]);
  const x = room.cx - 0.1;
  put(room, 'cafe-table', x, room.z0 + 1.95, 0);
  for (const dx of [-0.5, 0.5]) for (const [dz, rot] of [[-0.72, 0], [0.72, 180]]) put(room, 'cafe-chair', x + dx, room.z0 + 1.95 + dz, rot, { round: 0.3 });
  put(room, 'bottle', x + 0.2, room.z0 + 1.9, 0, { y: DESK_TOP });
  put(room, 'round-table', x + 0.2, room.z1 - 1.7, 0);
  for (const turn of [40, 160, 280]) put(room, 'cafe-chair', ...local(x + 0.2, room.z1 - 1.7, turn, 0, -0.84), turn, { round: 0.3 });
  dress(room, ctx, [['plant', 'w', 0.42], ['yellow-bin', 's', 0.4], ['blue-bin', 's', 0.46], ['brown-bin', 's', 0.52], ['picture', 'n', 0.55], ['plant', 's', 0.88], ['small-plant', 'n', 0.8], ['extinguisher', 'n', 0.32]]);
}

function furnishLounge(room, ctx) {
  const { x0, x1, z0, cz } = room, w = x1 - x0;
  // West, two sofas round a table; in the middle the steps; east, the TV.
  put(room, 'sofa-burgundy', x0 + 0.62, cz, 90, { round: 0.2 });
  put(room, 'round-table', x0 + 1.75, cz, 0, { round: 0.2 });
  put(room, 'sofa-burgundy', x0 + 2.88, cz, 270, { round: 0.2 });
  const bx = x0 + w * 0.43, bz = z0 + THICK / 2 + 0.02 + 2.25 / 2;
  put(room, 'bleachers', bx, bz, 0, { fields: { parts: [part('bleacherWood', 4.4, 0.36, 2.25), part('bleacherWood', 4.4, 0.36, 1.5, 0, 0.54, -0.375), part('bleacherWood', 4.4, 0.36, 0.75, 0, 0.9, -0.75)] } });
  for (const [dx, step] of [[-1.6, 0], [-0.4, 0], [1.3, 0], [-1, 1], [0.9, 1]]) put(room, 'bleacher-cushion', bx + dx, bz + 0.75 - step * 0.75, 0, { y: r3(0.36 * (step + 1)) });
  put(room, 'sofa', x1 - 2.9, z0 + 1.9, 90);
  against(room, ctx, 'tv', 'e', 0.38, { y: 0.9 });
  put(room, 'beanbag', x1 - 1.9, z0 + 0.65, 70, { round: 0.2 });
  dress(room, ctx, [['bookcase-wood', 'n', 0.05], ['bookcase', 'n', 0.13], ['plant', 's', 0], ['plant', 's', 0.24], ['plant', 's', 0.62], ['small-plant', 's', 0.58], ['beanbag', 's', 0.42], ['plant', 'e', 0], ['small-plant', 's', 0.8]]);
}

function furnishToilets(room, ctx) {
  // The engine has no sanitary ware: panels, a bowl and a counter, made of parts.
  const cabins = Math.max(1, Math.floor((room.z1 - room.z0 - 2.6) / CABIN));
  for (let i = 0; i < cabins; i++) {
    made(room, 'cabin', room.x1 - THICK / 2 - 0.72, room.z1 - THICK / 2 - CABIN * (i + 0.5) - 0.02, 270, [part('navyWall', 0.04, 1.2, 1.4, CABIN / 2 - 0.04, 0.6), part('navyWall', 0.04, 1.2, 1.4, 0.06 - CABIN / 2, 0.6),
      part('navyWall', 0.22, 1.2, 0.04, CABIN / 2 - 0.17, 0.6, 0.68), part('navyWall', 0.22, 1.2, 0.04, 0.19 - CABIN / 2, 0.6, 0.68),
      part('whiteFurn', 0.24, 0.3, 0.34, 0, 0.15, -0.26), part('whiteFurn', 0.38, 0.12, 0.5, 0, 0.36, -0.2), part('bubbleBlue', 0.2, 0.02, 0.28, 0, 0.43, -0.14), part('whiteFurn', 0.4, 0.42, 0.16, 0, 0.6, -0.54)], { round: ROOM_IN_A_ROW });
  }
  against(room, ctx, 'washbasin', 'n', 1, { template: { kind: 'custom', y: 0, fields: { category: 'Arredo', parts: [part('whiteFurn', 1.9, 0.82, 0.5), part('deskTop', 1.94, 0.05, 0.54, 0, 0.845),
    part('bubbleBlue', 0.42, 0.03, 0.3, -0.48, 0.885), part('bubbleBlue', 0.42, 0.03, 0.3, 0.48, 0.885), part('steelInox', 0.04, 0.2, 0.04, -0.48, 0.97, -0.2), part('steelInox', 0.04, 0.2, 0.04, 0.48, 0.97, -0.2),
    part('mirror', 1.8, 0.5, 0.02, 0, 1.4, -0.25)] } } });
  dress(room, ctx, [['hand-dryer', 'e', 0.24], ['grey-bin', 'w', 0.25], ['plant', 'w', 1], ['small-plant', 'w', 0.5]]);
}

function furnishStorage(room, ctx) {
  // Its walls are solid: what stands low against the near ones would not be seen.
  put(room, 'cartons', room.x0 + 0.95, room.cz - 0.3, 90, { round: 0.1 });
  put(room, 'cartons', room.x0 + 1, room.cz + 1.2, 80, { round: 0.1 });
  dress(room, ctx, [['server-rack', 'e', 0.32], ['server-rack', 'e', 0.43], ['lockers', 'e', 0.63], ['drawers-wide', 'e', 0.8], ['cartons', 's', 0.6]]);
}

function furnishCorridor(room, ctx) {
  const isWide = room.x1 - room.x0 > room.z1 - room.z0, length = Math.max(room.x1 - room.x0, room.z1 - room.z0), sides = isWide ? ['n', 's'] : ['w', 'e'];
  if (length < 10) { dress(room, ctx, [['picture', sides[1], 0.45], ['small-plant', sides[1], 0.7]]); return; }
  against(room, ctx, 'plant', isWide ? 'w' : 'n', 0.5);
  dress(room, ctx, [['cupboards', sides[0], 0.06], ['extinguisher', sides[0], 0.27], ['small-plant', sides[1], 0.2], ['yellow-bin', sides[1], 0.43], ['blue-bin', sides[1], 0.44], ['grey-bin', sides[1], 0.45],
    ['picture', sides[0], 0.56], ['small-plant', sides[0], 0.47], ['cupboards', sides[0], 0.65], ['picture-square', sides[0], 0.78], ['small-plant', sides[1], 0.76], ['extinguisher', sides[0], 0.9]]);
}

function furnishTerrace(room, ctx) {
  const at = (name, x, z, rot = 0) => { if (isFree(room, ctx, { left: x - 0.3, right: x + 0.3, back: z - 0.3, front: z + 0.3 })) put(room, name, x, z, rot); };
  at('plant', room.x0 + 0.6, room.z0 + 0.6);
  at('small-plant', room.x0 + 1.35, room.z0 + 0.5);
  at('bollard', room.x0 + 0.5, room.z0 + 2.6);
  at('bollard', room.x1 - 0.35, room.z0 + 3.4);
  at('post-lantern', room.x0 + 0.5, room.z1 - 0.6);
  at('post-lantern', room.x1 - 0.5, room.z1 - 0.6);
  at('plant', room.x0 + 1.5, room.z1 - 0.7);
  at('plant', room.x1 - 0.5, room.z1 - 3.4);
  at('small-plant', room.x1 - 0.4, room.z1 - 4.2);
  at('small-plant', room.x0 + 0.4, room.z1 - 3.1);
  const x = room.x0 + 4.4, z = room.z1 - 1.8;
  put(room, 'round-table', x, z, 0);
  for (const turn of [80, 260]) put(room, 'cafe-chair', ...local(x, z, turn, 0, -0.84), turn, { round: 0.2 });
  at('small-plant', room.x1 - 1.4, room.z1 - 0.6);
}

const RECEPTIONIST = 'reception-host';
const FURNISH = { team: (room, ctx) => byTurn(TEAMS, room, ctx), office: furnishOffice, open: furnishOpen, meeting: furnishMeeting, reception: furnishReception, booths: furnishBooths,
  kitchen: furnishKitchen, lounge: furnishLounge, toilets: furnishToilets, storage: furnishStorage, corridor: furnishCorridor, terrace: furnishTerrace, courtyard: () => {} };

// ---- the map ----------------------------------------------------------------------------------------------------------

/** The hole in the terrace's floor where the elevator stands: people walk round it. */
function liftHole({ x0, z0, z1 }) {
  const z = z0 + (z1 - z0) * 0.4;
  return { x0, x1: x0 + LIFT.w, z0: r3(z - LIFT.d / 2), z1: r3(z + LIFT.d / 2) };
}

function floorBlock(room) {
  const slabs = room.kind === 'terrace' ? subtractRects(room, [liftHole(room)]) : [room];
  return { id: `floor-${room.slug}`, kind: 'custom', label: `${room.name} floor`, pos: [r3(room.cx), 0, r3(room.cz)], rot: 0, category: 'Pavimento', isFloor: true,
    parts: slabs.map(({ x0, x1, z0, z1 }) => ({ mat: FLOORS[room.kind], size: [r3(x1 - x0), 0.16, r3(z1 - z0)], at: [r3((x0 + x1) / 2 - room.cx), -0.08, r3((z0 + z1) / 2 - room.cz)], castShadow: false })) };
}

function placePeople(ctx, company) {
  const chosen = ctx.stations.toSorted((a, b) => hash(company + a.chair.id) - hash(company + b.chair.id)).slice(0, PEOPLE_PLACED);
  chosen.forEach(({ chair, room }, i) => {
    const [x, z] = local(chair.pos[0], chair.pos[2], chair.rot, 0, 0.1);
    room.blocks.push({ id: `person-${i + 1}`, kind: 'person', label: `${NAMES[i]} at ${room.name}`, pos: [r3(x), 0, r3(z)], rot: chair.rot, seated: true });
  });
}

const boundsOf = (rooms) => ({ x0: Math.min(...rooms.map((r) => r.x0)), x1: Math.max(...rooms.map((r) => r.x1)), z0: Math.min(...rooms.map((r) => r.z0)), z1: Math.max(...rooms.map((r) => r.z1)) });

function roomsOf(plan) {
  checkPlan(plan.rooms);
  const rooms = [];
  for (const def of plan.rooms) rooms.push(roomOf(def, rooms));
  checkFloorPlan(rooms);
  return rooms;
}

/** The map document of a plan. */
export function mapFromPlan(plan) {
  const rooms = roomsOf(plan), doors = rooms.flatMap(doorsOf);
  const ctx = { doors, stations: [], count: { single: 0, pair: 0 } };
  for (const room of rooms) FURNISH[room.kind](room, ctx);
  placePeople(ctx, plan.company);

  const runs = joined(wallRuns(rooms, doors)).flatMap(panels);
  const structure = [...runs.map((run, i) => wallBlock(run, i + 1)),
    ...doors.filter((door) => runs.some((run) => run.style !== 'low' && run.isHorizontal === door.isHorizontal && run.line === (door.isHorizontal ? door.z : door.x)))
      .map((door, i) => doorBlock(door, i + 1))];
  const { x0, x1, z0, z1 } = boundsOf(rooms);
  const lights = rooms.filter((r) => !OUTDOORS.includes(r.kind)).flatMap((r) => {
    const count = Math.max(1, Math.round((r.x1 - r.x0) * (r.z1 - r.z0) / LIGHT_AREA)), isWide = r.x1 - r.x0 >= r.z1 - r.z0;
    return Array.from({ length: count }, (_, i) => {
      const t = (i + 0.5) / count;
      return [r3(isWide ? r.x0 + (r.x1 - r.x0) * t : r.cx), LIGHT_HEIGHT, r3(isWide ? r.cz : r.z0 + (r.z1 - r.z0) * t)];
    });
  });
  return {
    version: 2,
    ground: [{ name: 'Grass', color: '#3b5b45', size: [r3(x1 - x0 + 40), 0.2, r3(z1 - z0 + 40)], at: [r3((x0 + x1) / 2), -0.22, r3((z0 + z1) / 2)], receiveShadow: true }],
    indoorLights: lights,
    zones: [{ name: 'Walls and doors', blocks: structure }, ...Object.entries(ZONES).map(([name, kinds]) => ({ name, blocks: rooms.filter(({ kind }) => kinds.includes(kind)).flatMap((room) => [floorBlock(room), ...room.blocks]) }))]
  };
}

// ---- the other files of the folder -------------------------------------------------------------------------------------

const rectOf = (x0, z0, x1, z1) => [x0, z0, x1, z1].map(r3);
const ESCAPE_SHEET = { x: 7, y: 16, w: 58, h: 46 }; // where the drawing fits on its 72 by 90 pixels
// The depth or width the engine's pieces need in each zone (src/scene/roof-props.js, roof-clearings.js, roof-pool.js).
const NORTH_LAWN = { w: 44.5, d: 18.5 }, WEST_LAWN = { w: 12.5, d: 38.8 }, PIAZZA = { w: 9.8, d: 19.6 }, EAST_LAWN = { w: 12.8, d: 19 };
const SHRINE_DEPTH = 10, COOLING = 9, PERGOLA = { w: 12, d: 13 }, POOL_DEPTH = 11.3, GARDEN_DEPTH = 11.6, WALKWAY_DEPTH = 3.2, POOL_WIDTH = 23.4, BREAK_WIDTH = 8.4;
const GAP = 0.4;

/** What of roof.json follows from the plan: the zones round the building, the elevator and the escape plan's drawing. */
function roofOf(rooms, map) {
  const b = boundsOf(rooms), [court, terrace] = OUTDOORS.map((kind) => rooms.find((room) => room.kind === kind));
  const south = b.z1 + GAP, garden = south + WALKWAY_DEPTH, east = b.x1 + GAP;
  const west = Math.min(b.x0 - GAP, b.x1 - NORTH_LAWN.w), roofEast = east + EAST_LAWN.w + 1.5; // the engine's deck goes 1.5 m past the zones
  const poolWest = roofEast - POOL_WIDTH, piazzaNorth = garden - PIAZZA.d, lawnNorth = piazzaNorth - EAST_LAWN.d;
  const westNorth = south + 2 - WEST_LAWN.d;
  const zones = {
    southGarden: rectOf(west, garden, poolWest - 1.5, garden + GARDEN_DEPTH),
    walkway: rectOf(west, south, b.x1 - BREAK_WIDTH - GAP, garden),
    courtyard: rectOf(court.x0, court.z0, court.x1, court.z1),
    eastPiazza: rectOf(east, piazzaNorth, east + PIAZZA.w, garden),
    northLawn: rectOf(west, b.z0 - GAP - NORTH_LAWN.d, b.x1, b.z0 - GAP),
    eastLawn: rectOf(east, lawnNorth, east + EAST_LAWN.w, piazzaNorth),
    westLawn: rectOf(west - GAP - WEST_LAWN.w, westNorth, west - GAP, south + 2),
    pool: rectOf(poolWest, garden + 1.3, roofEast - 1.5, garden + 1.3 + POOL_DEPTH),
    pergola: rectOf(west - GAP - PERGOLA.w, south + 2.5, west - GAP, south + 2.5 + PERGOLA.d),
    shrine: rectOf(east + 0.6, lawnNorth - SHRINE_DEPTH, east + EAST_LAWN.w, lawnNorth),
    airConditioning: rectOf(west - GAP - WEST_LAWN.w, westNorth - 2 - COOLING, west - GAP - WEST_LAWN.w + COOLING, westNorth - 2),
    breakCorner: rectOf(b.x1 - BREAK_WIDTH, b.z1 + 0.1, b.x1, garden)
  };
  const hx = (court.x1 - court.x0) / 2, hz = (court.z1 - court.z0) / 2, spot = (x, z) => [r3(hx * x), r3(hz * z)];
  const hole = liftHole(terrace);
  const elevator = { east: r3(terrace.x0 + LIFT.inset + LIFT.width), z: r3((hole.z0 + hole.z1) / 2), landing: [r3((hole.x1 + terrace.x1) / 2), r3(hole.z1 + 0.7)] };
  const scale = Math.min(ESCAPE_SHEET.w / (b.x1 - b.x0), ESCAPE_SHEET.h / (b.z1 - b.z0));
  const px = (x) => ESCAPE_SHEET.x + Math.round((x - b.x0) * scale), py = (z) => ESCAPE_SHEET.y + Math.round((z - b.z0) * scale);
  const isWay = ({ kind }) => kind === 'corridor';
  const blocks = map.zones.flatMap((zone) => zone.blocks), host = blocks.find(({ id }) => id === RECEPTIONIST);
  return {
    outline: rectOf(b.x0, b.z0, b.x1, b.z1),
    zones,
    courtyard: { brazier: spot(0.52, 0.12), chess: spot(-0.52, 0), fountain: spot(-0.02, -0.34), whiteboard: spot(0.02, 0.5), clock: spot(0.78, -0.62) },
    elevator,
    escapePlan: {
      rooms: rooms.filter((room) => !isWay(room) && !OUTDOORS.includes(room.kind)).map((r) => [px(r.x0), py(r.z0), px(r.x1) - px(r.x0) - 1, py(r.z1) - py(r.z0) - 1]),
      routes: rooms.filter(isWay).map((r) => (r.x1 - r.x0 > r.z1 - r.z0 ? [px(r.x0), py(r.cz) - 1, px(r.x1) - px(r.x0), 2] : [px(r.cx) - 1, py(r.z0), 2, py(r.z1) - py(r.z0)])),
      extinguishers: blocks.filter(({ kind }) => kind === 'extinguisher').map(({ pos }) => [px(pos[0]) - 1, py(pos[2]) - 1, 3, 3]),
      here: [px(host.pos[0]) - 2, py(host.pos[2]) - 2, 4, 4]
    }
  };
}

const camel = (name) => slug(name).replace(/-(.)/g, (_, letter) => letter.toUpperCase());
const STOP_REACH = 0.25;

/** The open point nearest to the middle of each room that can be reached from the entrance: { room, x, z }. */
function placesOf(rooms, map, entry) {
  const grid = buildWalkGrid(map, { radius: 0.3 }), origin = { x: entry.x, z: entry.z };
  return rooms.filter(({ kind }) => kind !== 'courtyard').flatMap((room) => {
    const points = [];
    for (let x = room.x0 + 0.5; x < room.x1; x += STOP_REACH) for (let z = room.z0 + 0.5; z < room.z1; z += STOP_REACH) points.push({ x, z });
    points.sort((a, c) => Math.hypot(a.x - room.cx, a.z - room.cz) - Math.hypot(c.x - room.cx, c.z - room.cz) || a.x - c.x || a.z - c.z);
    const spot = points.find((point) => grid.cells[cellOf(grid, point.x, point.z)] === 1 && findPath(grid, origin, point));
    return spot ? [{ room, ...spot }] : [];
  });
}

const DOCK_HEIGHT = 0.84; // on the worktop of the reception desk and on a round table
function peopleOf(map, places, written) {
  const blocks = map.zones.flatMap((zone) => zone.blocks), desk = blocks.find(({ model }) => model === 'reception-desk');
  const has = (...kinds) => places.filter(({ room }) => kinds.includes(room.kind)).map(({ room }) => camel(room.name));
  const { receptionist, ...kept } = written;
  const people = {
    receptionist: { block: RECEPTIONIST, desk: desk.id, hours: receptionist?.hours ?? { start: 510, end: 1080, breaks: [640, 860, 980] }, ...(receptionist?.model && { model: receptionist.model }) },
    colleagues: ['ponytail', 'tuft', 'stocky'].map((model, i) => ({ block: `person-${i + 1}`, model })),
    colleagueStops: has('corridor', 'kitchen', 'booths', 'toilets'),
    hidden: [],
    cleaner: { round: has('kitchen', 'toilets', 'booths', 'open', 'reception'), lunch: has('kitchen', 'lounge') },
    drone: { loops: [has('corridor', 'open')] },
    ...kept,
    stops: Object.fromEntries(places.map(({ room, x, z }) => [camel(room.name), { block: `floor-${room.slug}`, offset: [r3(x - room.cx), r3(z - room.cz)] }]))
  };
  // The drone rests where it can fly from: it passes no door, and a reception often has one.
  const docks = [{ block: desk.id, offset: [-0.8, 0], height: DOCK_HEIGHT }, ...blocks.filter(({ model }) => model === 'round-table').map(({ id }) => ({ block: id, offset: [0, 0], height: DOCK_HEIGHT }))];
  const withDock = (dock) => ({ ...people, stops: { [DOCK]: dock, ...people.stops } });
  const canFly = (dock) => { setOffice({ ...EMPTY_OFFICE, people: withDock(dock) }); return !droneGaps(map).length; };
  const dock = docks.find(canFly);
  return dock || written.drone ? withDock(dock ?? docks[0]) : { ...withDock(docks[0]), drone: { loops: [] } };
}

const PACE = 1.2, NOTE_HEIGHT = 0.06, CAMERA = [-10, 14, 11], PIN_HEIGHT = 2.2;
function tourOf(rooms, map, places, entry, written) {
  const stops = written.stops ?? rooms.filter(({ kind }) => ['reception', 'open', 'kitchen', 'lounge', 'courtyard'].includes(kind)).map(({ name }) => ({ title: name, desc: name }));
  const grid = buildWalkGrid(map, { radius: 0.3 }), trail = [];
  let from = { x: entry.x, z: entry.z }, metres = 0;
  const time = () => { const s = Math.round(metres / PACE); return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  trail.push({ t: time(), at: [r3(from.x), NOTE_HEIGHT, r3(from.z)], note: 'Come in' });
  const placed = stops.map((stop) => {
    const room = rooms.find(({ name }) => name === stop.title), place = places.find((other) => other.room === room);
    for (const point of (place && findPath(grid, from, place)?.slice(1)) ?? []) {
      metres += Math.hypot(point.x - from.x, point.z - from.z);
      from = point;
      trail.push({ t: time(), at: [r3(point.x), NOTE_HEIGHT, r3(point.z)], note: `To: ${stop.title}` });
    }
    return room ? { ts: time(), title: stop.title, desc: stop.desc, target: [r3(room.cx), 0.9, r3(room.cz)], camOffset: CAMERA, pinPos: [r3(room.cx), PIN_HEIGHT, r3(room.cz)] } : stop;
  });
  return { trail, stops: placed, titlesEn: written.titlesEn ?? {}, ...(written.wideShots && { wideShots: written.wideShots }) };
}

/**
 * The files of an office folder that follow from its plan, as text.
 * @param {any} plan
 * @param {Record<string, any>} written what the folder's roof.json, people.json and tour.json hold now, by file name
 * @returns {Record<string, string>} by file name
 */
export function officeFromPlan(plan, written) {
  const rooms = roomsOf(plan), map = mapFromPlan(plan), roof = { ...written['roof.json'], ...roofOf(rooms, map) };
  const [x, z] = roof.elevator.landing, entry = { x, z };
  // Who sits at a desk takes room on the floor (src/shared/office-people.js), so the people come before the ways.
  const people = peopleOf(map, [], written['people.json'] ?? {});
  setOffice({ ...EMPTY_OFFICE, people });
  const places = placesOf(rooms, map, entry);
  return Object.fromEntries(Object.entries({ 'map.json': map, 'roof.json': roof, 'people.json': peopleOf(map, places, written['people.json'] ?? {}),
    'tour.json': tourOf(rooms, map, places, entry, written['tour.json'] ?? {}) }).map(([file, data]) => [file, formatMap(data)]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const folder = process.argv[2]?.replace(/\/?plan\.json$/, '');
  if (!folder) {
    console.error('usage: node scripts/office-from-plan.mjs <office folder>');
    process.exit(2);
  }
  try {
    const read = (file) => JSON.parse(readFileSync(join(folder, file), 'utf8'));
    const written = Object.fromEntries(['roof.json', 'people.json', 'tour.json'].filter((file) => existsSync(join(folder, file))).map((file) => [file, read(file)]));
    const files = officeFromPlan(read('plan.json'), written);
    for (const [file, text] of Object.entries(files)) writeFileSync(join(folder, file), text);
    console.log(`${folder}: ${Object.keys(files).join(', ')} written, now run: node scripts/bit4i.mjs check ${folder}`);
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}
