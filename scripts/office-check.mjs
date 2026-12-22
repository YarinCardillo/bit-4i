#!/usr/bin/env node
// Checks an office folder before it is served, with the server's own reader and the engine's own functions, and says for each
// fault which file and block, where, and what to do.
//
//   node scripts/office-check.mjs offices/demo     (also: node scripts/bit4i.mjs check offices/demo)
//
// Exit code 0 when the office is sound, 1 when anything is wrong, 2 on bad usage.
import { pathToFileURL } from 'node:url';
import * as THREE from 'three';
import { createAgentPlaces } from '../src/shared/agent-places.js';
import { droneGaps, resolveStop } from '../src/shared/characters.js';
import { coffeeSpotsOf } from '../src/shared/coffee-spots.js';
import { gridWithExit, LANDING } from '../src/shared/elevator.js';
import { containsPoint, floorRects, worldRect } from '../src/shared/floor-footprints.js';
import { DESK_TOP, KINDS } from '../src/shared/kinds-schema.js';
import { locate, MapOpError, validateEntry, validateRole } from '../src/shared/map-ops.js';
import { setOffice } from '../src/shared/office.js';
import { isReceptionist, isShownPerson } from '../src/shared/office-people.js';
import { connectedRegions, roomRegions } from '../src/shared/room-regions.js';
import { buildWalkGrid, findPath, objectFootprintOf, snapToGrid } from '../src/shared/walk-grid.js';
import { buildMap } from '../src/scene/map.js';
import { buildingOutline, roofLayout, solidsOfBlocks } from '../src/scene/roof-zones.js';
import { findScreens } from '../src/viewer/map-screen.js';
import { resolveRole } from '../server/map-roles.js';
import { loadOffice, OfficeError } from '../server/office.js';

const WALK_RADIUS = 0.3; // a 0.6 m wide passage
const FLOOR_SLACK = 0.07; // a wall's centre line may end on the floor's edge
const OVERLAP_LIMIT = 0.02;
const SEAT_VIEW = { x: -1, z: 1 };
const DOOR_PROBE = 0.55;
const TINY_REGION_CELLS = 20;
const NAMED_MOST = 4;
const WALL_HEIGHT = 2.15;
const HEIGHTS = { desk: 0.76, chair: 1, phoneBooth: 2.3, coatStand: 1.8, plant: 1.6, extinguisher: 0.62, bin: 0.6, bubbleDivider: 1.3, wall: WALL_HEIGHT };

const fmt = (n) => Number(n).toFixed(2);
const where = ({ pos }) => `at x ${fmt(pos[0])}, z ${fmt(pos[2])}`;
const blocksOf = (map) => map.zones.flatMap((zone) => zone.blocks);

function heightRange(block) {
  if (block.kind === 'custom') {
    const edges = block.parts.map(({ at, size }) => [block.pos[1] + at[1] - Math.abs(size[1]) / 2, block.pos[1] + at[1] + Math.abs(size[1]) / 2]);
    return [Math.min(...edges.map((e) => e[0])), Math.max(...edges.map((e) => e[1]))];
  }
  return [block.pos[1], block.pos[1] + (HEIGHTS[block.kind] ?? 1)];
}

function corners({ w, d, cx, cz, cos, sin }) {
  return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: cx + cos * a * w / 2 + sin * b * d / 2, z: cz - sin * a * w / 2 + cos * b * d / 2 }));
}

/** How far two rotated rectangles go into each other along the axis where they overlap least (0 when apart). */
function penetration(a, b) {
  let least = Infinity;
  for (const { cos, sin } of [a, b]) {
    for (const axis of [{ x: cos, z: -sin }, { x: sin, z: cos }]) {
      const span = (rect) => corners(rect).map((p) => p.x * axis.x + p.z * axis.z);
      const [sa, sb] = [span(a), span(b)];
      const depth = Math.min(Math.max(...sa), Math.max(...sb)) - Math.max(Math.min(...sa), Math.min(...sb));
      if (depth <= 0) return 0;
      least = Math.min(least, depth);
    }
  }
  return least;
}

function checkBlocks(blocks, failures) {
  const seen = new Set();
  for (const block of blocks) {
    if (seen.has(block.id)) failures.push(`duplicate id "${block.id}": every block needs its own id, rename one of them`);
    seen.add(block.id);
    if (block.role !== undefined) {
      try { validateRole(block.role); } catch { failures.push(`block ${block.id} ${where(block)} has the unknown tag "${block.role}": use entry, seat, gathering, board, shrine or quiet, or remove it`); }
    }
    try {
      validateEntry(block);
    } catch (error) {
      if (!(error instanceof MapOpError)) throw error;
      failures.push(`block ${block.id} ${where(block)} is not valid: ${error.message}; fix the field or remove the block`);
    }
  }
}

function checkFloor(blocks, floors, failures) {
  for (const block of blocks) {
    if (block.isFloor || !KINDS[block.kind]) continue;
    const rect = block.kind === 'person' ? { w: 0.1, d: 0.1, cx: block.pos[0], cz: block.pos[2], cos: 1, sin: 0 } : objectFootprintOf(block);
    if (!rect) continue;
    const points = block.kind === 'wall' || block.isPassable ? [{ x: block.pos[0], z: block.pos[2] }] : corners(rect);
    if (block.kind === 'wall') {
      const a = (block.rot ?? 0) * Math.PI / 180, half = block.len / 2;
      points.push({ x: block.pos[0] + Math.cos(a) * half, z: block.pos[2] - Math.sin(a) * half }, { x: block.pos[0] - Math.cos(a) * half, z: block.pos[2] + Math.sin(a) * half });
    }
    const off = points.find((p) => !floors.some((f) => containsPoint({ ...f, w: f.w + 2 * FLOOR_SLACK, d: f.d + 2 * FLOOR_SLACK }, p.x, p.z)));
    if (off) failures.push(`block ${block.id} ("${block.label}") has no floor under it at x ${fmt(off.x)}, z ${fmt(off.z)}: add a floor block there or move it onto the floor`);
  }
}

/** The boxes a block fills: a thing may stand on a step or a worktop, inside the bounds of the whole. */
const piecesOf = (block, rect) => block.kind !== 'custom' ? [{ rect, height: heightRange(block) }] : block.parts.map((part) => ({
  rect: worldRect(block, { w: Math.abs(part.size[0]), d: Math.abs(part.size[2]), cx: part.at[0], cz: part.at[2] }), height: heightRange({ ...block, parts: [part] })
}));

function checkOverlaps(blocks, failures) {
  const solids = blocks.filter((b) => KINDS[b.kind] && b.kind !== 'person' && !b.isFloor && !b.isPassable).flatMap((block) => {
    const rect = objectFootprintOf(block);
    return rect ? [{ block, rect, height: heightRange(block), pieces: piecesOf(block, rect) }] : [];
  });
  const isApart = (a, b) => Math.min(a.height[1], b.height[1]) - Math.max(a.height[0], b.height[0]) <= OVERLAP_LIMIT;
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const [a, b] = [solids[i], solids[j]];
      if (isApart(a, b) || penetration(a.rect, b.rect) <= OVERLAP_LIMIT) continue;
      const depth = Math.max(...a.pieces.flatMap((p) => b.pieces.map((q) => (isApart(p, q) ? 0 : penetration(p.rect, q.rect)))));
      if (depth > OVERLAP_LIMIT) {
        failures.push(`${a.block.id} overlaps ${b.block.id} by ${fmt(depth * 100)} cm ${where(a.block)}: move one of them or remove it`);
      }
    }
  }
}

function checkDoors(map, blocks, floors, failures) {
  const { regions, labelAt } = roomRegions(map, floors);
  const doors = blocks.filter((b) => b.kind === 'custom' && b.isPassable && b.pos[1] < DESK_TOP);
  const touched = new Set();
  for (const door of doors) {
    for (const side of [-1, 1]) {
      const a = (door.rot ?? 0) * Math.PI / 180;
      touched.add(labelAt(door.pos[0] + Math.sin(a) * DOOR_PROBE * side, door.pos[2] + Math.cos(a) * DOOR_PROBE * side));
    }
  }
  regions.forEach((cells, i) => {
    if (cells.length < TINY_REGION_CELLS || touched.has(i + 1)) return;
    const [x, z] = roomRegions(map, floors).centre(cells[Math.floor(cells.length / 2)]);
    const floor = floors.find((f) => containsPoint(f, x, z));
    failures.push(`room "${blocks.find(({ id }) => id === floor?.id)?.label ?? 'unnamed'}" (around x ${fmt(x)}, z ${fmt(z)}) has no door: add a door block (passable, with a frame and a frosted leaf) in one of its walls`);
  });
}

/** The entrance: where the engine finds its tag, else the tagged block itself, which the engine cannot reach. */
function entranceOf(map) {
  const { objectId, point } = resolveRole(map, 'entry'), tagged = blocksOf(map).find(({ role }) => role === 'entry');
  return { tagged, isFound: Boolean(objectId), point: objectId || !tagged ? point : { x: tagged.pos[0], z: tagged.pos[2] } };
}

const listed = (names) => names.slice(0, NAMED_MOST).map((name) => `"${name}"`).join(', ') + (names.length > NAMED_MOST ? ` and ${names.length - NAMED_MOST} more` : '');

/**
 * One fault for each part of the floor that nobody can walk to from the entrance.
 * @returns {{ shut: Set<string>, isLost: boolean }} the floors of those parts, and whether the engine would take one of them for the office
 */
function checkWays(blocks, floors, grid, { tagged, isFound, point }, failures) {
  const { regions, centre, labelAt } = connectedRegions(grid), start = snapToGrid(grid, point), own = start && labelAt(start.x, start.z);
  const cellsIn = {}; // floor id -> open cells by region
  regions.forEach((cells, i) => {
    for (const cell of cells) {
      const id = floors.find((floor) => containsPoint(floor, ...centre(cell)))?.id, counts = id && (cellsIn[id] ??= {});
      if (counts) counts[i + 1] = (counts[i + 1] ?? 0) + 1;
    }
  });
  const parts = { [own]: [] };
  for (const [id, counts] of Object.entries(cellsIn)) {
    const region = counts[own] ? own : Object.keys(counts).reduce((a, b) => (counts[b] > counts[a] ? b : a));
    (parts[region] ??= []).push(id);
  }
  const { [own]: reached, ...others } = parts, label = (id) => blocks.find((block) => block.id === id).label;
  const door = tagged ? `the entrance, ${tagged.id}` : 'the middle of the map', here = reached.length ? `${listed(reached.map(label))} (${door})` : door;
  for (const ids of Object.values(others)) failures.push(`no way on foot between ${here} and ${listed(ids.map(label))}: put a door in a wall between the two, lay floor where there is none, or move what stands in the way`);
  const shut = new Set(Object.values(others).flat()), size = (region) => regions[region - 1]?.length ?? 0;
  if (tagged && !isFound && !shut.size) failures.push(`block ${tagged.id} ${where(tagged)} carries the tag "entry" and nobody can walk to it: clear the way round it`);
  return { shut, isLost: shut.size > 0 && (!isFound || regions.some((cells) => cells.length > size(own))) };
}

function checkPlaces(map, blocks, floors, failures) {
  const entry = entranceOf(map), grid = buildWalkGrid(map, { radius: WALK_RADIUS });
  if (!entry.tagged) failures.push('no block carries the tag "entry": add role "entry" to the entrance door');
  const { shut, isLost } = checkWays(blocks, floors, grid, entry, failures);
  const seated = blocks.filter(isShownPerson); // the receptionist and the colleagues: their chair is no seat for others
  if (!seated.some(isReceptionist)) failures.push('no receptionist: add a seated person and name its id in people.json, receptionist.block');
  if (!findScreens(map).length) failures.push('no TV: add a block with model "tv" (its part of material "blueTv" is the live screen)');
  if (isLost) return; // what follows is looked for on foot: it would say the same of every chair
  const places = createAgentPlaces(map, SEAT_VIEW);
  const isShutIn = ({ pos }) => floors.some((floor) => shut.has(floor.id) && containsPoint(floor, pos[0], pos[2]));
  for (const chair of blocks.filter((b) => b.kind === 'chair' && !isShutIn(b))) {
    const isTaken = seated.some(({ pos }) => Math.hypot(pos[0] - chair.pos[0], pos[2] - chair.pos[2]) < 0.5);
    const seat = isTaken ? { stand: { x: chair.pos[0], z: chair.pos[2] } } : places.seats.find((s) => s.chairId === chair.id);
    if (!seat) failures.push(`chair ${chair.id} ${where(chair)} is not a seat: it needs a desk or table about 0.75 m in front of it and open floor within 1 m of it that joins the rest of the office (not walled in); turn or move it, or open a way to it`);
    else if (!findPath(grid, entry.point, seat.stand)) failures.push(`chair ${chair.id} ${where(chair)} cannot be reached on foot from the entrance with 0.6 m of room: widen the way to it or move what blocks it`);
  }
  if (!resolveRole(map, 'kitchen').objectId) failures.push('the engine finds no kitchen: add a block with model "kitchenette" that can be reached from the entrance');
  if (!coffeeSpotsOf(map).some(({ kind }) => kind === 'machine')) failures.push('the engine finds no coffee machine: add a block with model "coffee-machine"');
}

function checkRoof(map, { zones, elevator }, failures) {
  const file = 'roof.json';
  if (elevator) {
    const [x, z] = elevator.landing, entry = entranceOf(map);
    if (!floorRects(map).some((floor) => containsPoint(floor, x, z))) failures.push(`${file}: elevator.landing at x ${fmt(x)}, z ${fmt(z)} has no floor under it: move it onto a floor block of the map`);
    else if (!findPath(gridWithExit(map), LANDING, entry.point)) failures.push(`${file}: elevator.landing at x ${fmt(x)}, z ${fmt(z)} has no way to the entrance: join its floor to the entrance door`);
  }
  if (!zones) return;
  const building = buildingOutline(solidsOfBlocks(buildMap(new THREE.Scene(), map).blocks));
  if (roofLayout(building)) return;
  const all = Object.entries(zones).map(([name, [x0, z0, x1, z1]]) => ({ name, x0, z0, x1, z1 })), found = failures.length;
  const meets = (a, b) => a.x0 < b.x1 - 1e-6 && a.x1 > b.x0 + 1e-6 && a.z0 < b.z1 - 1e-6 && a.z1 > b.z0 + 1e-6;
  all.forEach((zone, i) => {
    for (const other of all.slice(i + 1)) if (meets(zone, other)) failures.push(`${file}: zones.${zone.name} overlaps zones.${other.name}: move or shrink one, or there is no roof`);
    if (zone.name !== 'courtyard' && building?.solids.some((solid) => meets(zone, solid))) failures.push(`${file}: zones.${zone.name} reaches into the building: move it outside, or there is no roof`);
  });
  if (failures.length === found) failures.push(`${file}: the zones do not fit the building: run scripts/office-from-plan.mjs again, or set outline to the building's [west, north, east, south]`);
}

function checkPeople(map, { receptionist, colleagues, hidden, stops }, failures) {
  const file = 'people.json', grid = buildWalkGrid(map);
  const named = [['receptionist.block', receptionist?.block], ['receptionist.desk', receptionist?.desk], ...colleagues.map(({ block }, i) => [`colleagues[${i}].block`, block]), ...hidden.map((block, i) => [`hidden[${i}]`, block])];
  for (const [field, id] of named) if (id !== undefined && !locate(map, id)) failures.push(`${file}: ${field} names "${id}", which is not in map.json: use the id of a block that is`);
  for (const [name, stop] of Object.entries(stops)) {
    if (!locate(map, stop.block)) failures.push(`${file}: stops.${name} stands beside "${stop.block}", which is not in map.json: use the id of a block that is`);
    else if (!resolveStop(map, grid, stop) && name !== 'dock') failures.push(`${file}: stops.${name} has no open floor within 1 m: change its offset from "${stop.block}"`);
  }
  for (const [from, to] of droneGaps(map)) failures.push(`${file}: drone.loops cannot be flown from "${from}" to "${to}": the drone passes no door, so use stops of rooms that open on one another, the dock's too`);
}

function checkTour(map, { trail }, failures) {
  const floors = floorRects(map);
  trail.forEach(({ at: [x, , z] }, i) => {
    if (!floors.some((floor) => containsPoint(floor, x, z))) failures.push(`tour.json: trail[${i}] at x ${fmt(x)}, z ${fmt(z)} is off the floor: move it onto a floor block`);
  });
}

/** The faults of a map, each a sentence naming the block and where it is and what to do; an empty list when the map is sound. */
export function checkMap(map) {
  const blocks = blocksOf(map), failures = [];
  const floors = floorRects(map);
  checkBlocks(blocks, failures);
  if (failures.length) return failures; // the later checks read kinds and fields that must be valid
  checkFloor(blocks, floors, failures);
  checkOverlaps(blocks, failures);
  checkDoors(map, blocks, floors, failures);
  checkPlaces(map, blocks, floors, failures);
  return failures;
}

/** The faults of an office folder: what the server would refuse or, when it takes the folder, what the engine would not find or could not reach. */
export function checkFolder(folder) {
  let loaded;
  try { loaded = loadOffice(folder); } catch (error) {
    if (!(error instanceof OfficeError)) throw error;
    return error.message.split('\n').map((line) => line.trim()).filter((line) => !line.endsWith('has mistakes:'));
  }
  const { office, map } = loaded, failures = [];
  setOffice(office);
  failures.push(...checkMap(map).map((message) => `map.json: ${message}`));
  checkRoof(map, office.roof, failures);
  checkPeople(map, office.people, failures);
  checkTour(map, office.tour, failures);
  return failures;
}

/** Prints the faults of a folder and returns the exit code. */
export function reportFolder(folder) {
  const failures = checkFolder(folder);
  for (const message of failures) console.error(`- ${message}`);
  console.log(failures.length ? `${folder}: ${failures.length} problem${failures.length > 1 ? 's' : ''}` : `${folder}: ok`);
  return failures.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.argv[2]) {
    console.error('usage: node scripts/office-check.mjs <office folder>');
    process.exit(2);
  }
  process.exit(reportFolder(process.argv[2]));
}
