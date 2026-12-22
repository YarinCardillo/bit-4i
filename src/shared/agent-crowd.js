// How a walker makes way for the others near it, without three.js or the map.

const LOOK_AHEAD = 1.6, CLEARANCE = 0.7; // metres
const BLOCKED_WIDTH = 0.45, STOP_METRES = 0.5, SLOW_METRES = 0.7;

/**
 * @typedef {{ x: number, z: number, heading: number, isMoving: boolean }} Walker
 * @param {Walker} me
 * @param {Walker[]} others
 * @returns {{ pace: number, shift: number | null }} pace: share of its speed, 0 when it has to wait;
 *   shift: metres to step to its right (left when negative), or null when nobody is near
 */
export function makeWay(me, others) {
  const sin = Math.sin(me.heading), cos = Math.cos(me.heading);
  let pace = 1, shift = null, nearest = Infinity;
  for (const other of others) {
    const dx = other.x - me.x, dz = other.z - me.z;
    const ahead = dx * sin + dz * cos, side = dz * sin - dx * cos;
    if (other === me || ahead < -STOP_METRES || ahead > LOOK_AHEAD || Math.abs(side) > 1.4 * CLEARANCE) continue;
    shift ??= 0; // somebody is beside: stay where it is until they are past
    if (ahead <= 0 || Math.abs(side) >= CLEARANCE) continue;
    if (Math.abs(side) < BLOCKED_WIDTH) pace = Math.min(pace, Math.max(0, (ahead - STOP_METRES) / SLOW_METRES));
    if (ahead >= nearest) continue;
    nearest = ahead;
    // Two who come towards each other both keep to their right and share the step; anybody else
    // is passed on the side with more room.
    const isOncoming = other.isMoving && Math.cos(other.heading - me.heading) < -0.3;
    if (isOncoming) shift = (side + CLEARANCE) / 2;
    else shift = side > 0 ? side - CLEARANCE : side + CLEARANCE;
  }
  return { pace, shift };
}
