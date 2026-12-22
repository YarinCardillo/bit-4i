import { fractionOf } from '../shared/agent-gait.js';
import { containsPoint } from '../shared/floor-footprints.js';
import { CEILING_HEIGHT, CEILING_SWITCH_MINUTES } from '../shared/light-points.js';
import { roomRegions } from '../shared/room-regions.js';

const CEILING_MIN_DELAY = 1;
export const CEILING_FADE_MINUTES = 1;
export const ROOM_FLOOR_MARGIN = 0.025;
const WALL_MARGIN = 0.25;

// One blink every so often: two short dips and a last one, at the hand-drawn pace of the scene.
const FLICKER_EVERY = 25;
const FLICKER_GAINS = [0.35, 1, 1, 1, 0.15, 0.6, 1, 1, 1, 0.35];
const FLICKER_HZ = 10;

/** Which of the lit rooms blinks at this second (-1 for none) and how much of its light is left. */
export function ceilingFlicker(seconds, count) {
  const turn = Math.floor(seconds / FLICKER_EVERY);
  const start = turn * FLICKER_EVERY + fractionOf(`flicker:${turn}`) * (FLICKER_EVERY - 2);
  const gain = FLICKER_GAINS[Math.floor((seconds - start) * FLICKER_HZ)];
  return gain === undefined ? { index: -1, gain: 1 } : { index: Math.floor(fractionOf(`room:${turn}`) * count), gain };
}

function nearest(points, x, z) {
  let best, distance = Infinity;
  for (const point of points) {
    const next = (point[0] - x) ** 2 + (point[1] - z) ** 2;
    if (next >= distance) continue;
    best = point;
    distance = next;
  }
  return best;
}

function midpoint(points) {
  return [0, 1].map(axis => points.reduce((sum, point) => sum + point[axis], 0) / points.length);
}

/** The ceiling light of every room, the rooms with a desk, and which room each spot belongs to, from one floor and wall raster. */
export function officeLightLayout(map, floors) {
  const { grid, labels, regions, centre, labelAt } = roomRegions(map, floors);
  const { width, height, minX, minZ, cell } = grid;
  const byHeight = [...floors].sort((a, b) => b.top - a.top);
  const floorAt = (x, z) => byHeight.find(floor => containsPoint(floor, x, z));
  const floorCells = Array.from(labels, (_, index) => floorAt(...centre(index)));
  const deskRooms = new Set(map.zones.flatMap(({ blocks }) => blocks.filter(({ kind }) => kind === 'desk').map(({ pos: [x, , z] }) => labelAt(x, z))));

  const firstFloors = regions.map(region => floorCells[region[0]].id);
  const rooms = regions.map((region, index) => {
    const tiles = region.map(centre);
    const [x, z] = nearest(tiles, ...midpoint(tiles));
    const floor = floorAt(x, z);
    const origin = firstFloors[index];
    const seed = firstFloors.indexOf(origin) === firstFloors.lastIndexOf(origin) ? origin : `${origin}:${tiles[0].join(',')}`;
    const delay = CEILING_MIN_DELAY
      + (CEILING_SWITCH_MINUTES - CEILING_MIN_DELAY - CEILING_FADE_MINUTES) * fractionOf(`ceiling:${seed}`);
    const bounds = { left: Infinity, right: -Infinity, back: Infinity, front: -Infinity, delay };
    for (const [px, pz] of tiles) {
      bounds.left = Math.min(bounds.left, px - WALL_MARGIN);
      bounds.right = Math.max(bounds.right, px + WALL_MARGIN);
      bounds.back = Math.min(bounds.back, pz - WALL_MARGIN);
      bounds.front = Math.max(bounds.front, pz + WALL_MARGIN);
    }
    return { floor, bounds };
  });

  // One flat light per room, as wide as the room; who is in decides which are on (room-occupancy.js).
  const fills = rooms.map(({ floor, bounds }, index) => ({ at: [(bounds.left + bounds.right) / 2, floor.top + CEILING_HEIGHT, (bounds.back + bounds.front) / 2],
    halfSpan: [(bounds.right - bounds.left) / 2, 0, (bounds.front - bounds.back) / 2], room: index + 1 }));
  const roomBounds = rooms.map(room => room.bounds);

  // Label wall faces by the nearest room. Floor height still keeps the roof outside the mask.
  const data = new Float32Array(Math.max(1, width) * Math.max(1, height) * 2);
  const reach = Math.floor(WALL_MARGIN / cell);
  for (let index = 0; index < labels.length; index++) {
    const floor = floorCells[index];
    if (!floor) continue;
    let room = labels[index];
    if (!room) {
      const col = index % width, row = Math.floor(index / width);
      let distance = (WALL_MARGIN / cell) ** 2;
      for (let dz = -reach; dz <= reach; dz++) {
        for (let dx = -reach; dx <= reach; dx++) {
          const cx = col + dx, cz = row + dz;
          if (cx < 0 || cx >= width || cz < 0 || cz >= height) continue;
          const next = labels[cz * width + cx];
          if (!next || dx * dx + dz * dz >= distance) continue;
          room = next;
          distance = dx * dx + dz * dz;
        }
      }
    }
    data[index * 2] = room;
    data[index * 2 + 1] = floor.top;
  }

  function roomAt(x, y, z) {
    const col = Math.floor((x - minX) / cell), row = Math.floor((z - minZ) / cell);
    if (col < 0 || col >= width || row < 0 || row >= height) return 0;
    const index = (row * width + col) * 2;
    const top = data[index + 1];
    return y >= top - ROOM_FLOOR_MARGIN && y < top + CEILING_HEIGHT ? data[index] : 0;
  }
  return { data, width: Math.max(1, width), height: Math.max(1, height), x: minX, z: minZ, cell, rooms: roomBounds, fills, deskRooms, roomAt };
}
