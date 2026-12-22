// Doors, the part without three.js: which blocks slide or swing, which way and when
// they open. Nothing is stored for them: a door is recognised by how it is built.
import { KINDS } from './kinds-schema.js';

export const OPEN_METRES = 1.2;
// A walker standing on the opening distance must not flicker the door: it counts as gone only past this.
export const CLEAR_METRES = 1.5;
export const CLOSE_SECONDS = 0.6;
const LEAF_MIN_WIDTH = 0.6, LEAF_MAX_WIDTH = 1.3;
// How far from the door's own plane a wall may lie and still be the wall the door is set in.
const WALL_REACH = 0.2;

/**
 * The leaf width and the indexes of the sliding parts of a door entry, or null. A door is a passable custom block with an
 * aluminium frame, one frosted leaf and steel handles; all but the frame slides (a sign on the leaf too).
 */
export function slidingDoorOf(entry) {
  if (entry.kind !== 'custom' || !entry.isPassable) return null;
  const leaves = entry.parts.filter(p => p.mat === 'frosted');
  const has = mat => entry.parts.some(p => p.mat === mat);
  if (leaves.length !== 1 || !has('aluFrame') || !has('steelInox')) return null;
  const width = leaves[0].size[0];
  if (width < LEAF_MIN_WIDTH || width > LEAF_MAX_WIDTH) return null;
  return { width, parts: entry.parts.flatMap((p, i) => p.mat === 'aluFrame' ? [] : [i]) };
}

/** A wall's box in the door's own axes. */
function wallInDoorAxes(door, wall) {
  const angle = (door.rot ?? 0) * Math.PI / 180, turn = ((wall.rot ?? 0) - (door.rot ?? 0)) * Math.PI / 180;
  const dx = wall.pos[0] - door.pos[0], dz = wall.pos[2] - door.pos[2];
  const x = Math.cos(angle) * dx - Math.sin(angle) * dz, z = Math.sin(angle) * dx + Math.cos(angle) * dz;
  const { w, d } = KINDS.wall.footprint(wall);
  const cos = Math.abs(Math.cos(turn)), sin = Math.abs(Math.sin(turn));
  const halfX = (cos * w + sin * d) / 2, halfZ = (sin * w + cos * d) / 2;
  return { left: x - halfX, right: x + halfX, back: z - halfZ, front: z + halfZ, isAlong: sin < 0.1 };
}

/**
 * Which way along its local x a door slides, -1 or 1: where more wall takes the leaf in, not through
 * a wall that meets it at a corner; on equal terms, away from the handles.
 */
export function slideSide(map, entry) {
  const { width } = slidingDoorOf(entry);
  const leaf = entry.parts.find(p => p.mat === 'frosted'), handle = entry.parts.find(p => p.mat === 'steelInox');
  const walls = map.zones.flatMap(zone => zone.blocks).filter(b => b.kind === 'wall')
    .map(wall => wallInDoorAxes(entry, wall)).filter(w => w.back < WALL_REACH && w.front > -WALL_REACH);
  const room = side => {
    const from = leaf.at[0] + side * width - width / 2, to = from + width;
    return walls.reduce((sum, w) => {
      const overlap = Math.min(to, w.right) - Math.max(from, w.left);
      return overlap <= 0 ? sum : w.isAlong ? sum + overlap : sum - width;
    }, 0);
  };
  const away = handle.at[0] < leaf.at[0] ? 1 : -1;
  return room(-away) > room(away) + 0.1 ? -away : away;
}

const TWIN_METRES = 1.2; // between the centres of a double door's leaves
const PANIC_DOOR = ['aluFrame', 'glassExt', 'redSafety'];
const isPanicLeaf = entry => entry.kind === 'custom' && entry.parts.length === PANIC_DOOR.length
  && PANIC_DOOR.every(mat => entry.parts.some(p => p.mat === mat));

/**
 * On which side along its local x a panic door (a framed glass leaf with a red bar) hangs, -1 or 1: away from its
 * twin. Null for any other block.
 */
export function hingedSide(map, entry) {
  if (!isPanicLeaf(entry)) return null;
  const angle = (entry.rot ?? 0) * Math.PI / 180;
  const along = ({ pos }) => Math.cos(angle) * (pos[0] - entry.pos[0]) - Math.sin(angle) * (pos[2] - entry.pos[2]);
  const twin = map.zones.flatMap(zone => zone.blocks).find(other => other.id !== entry.id && isPanicLeaf(other)
    && Math.hypot(other.pos[0] - entry.pos[0], other.pos[2] - entry.pos[2]) < TWIN_METRES);
  return twin && along(twin) < 0 ? 1 : -1;
}

export const CLOSED = Object.freeze({ isOpen: false, clearSeconds: 0 });

/** The door's next state, given the nearest walker's distance in metres and the seconds since the last call. */
export function nextDoor({ isOpen, clearSeconds }, distance, dt) {
  if (distance <= (isOpen ? CLEAR_METRES : OPEN_METRES)) return { isOpen: true, clearSeconds: 0 };
  const seconds = clearSeconds + dt;
  return isOpen && seconds < CLOSE_SECONDS ? { isOpen, clearSeconds: seconds } : CLOSED;
}
