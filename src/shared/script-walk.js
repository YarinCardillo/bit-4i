// How an agent covers the route of its script: the viewer draws it by these numbers, and the server reads from them where
// the agent is when it gets a new order half way.
import { DOORS_SECONDS } from './elevator.js';

export const WALK_SPEED = 1.4;
// A hop fades the figure out where it stands and in where it lands, each as long as the lift's doors take to open.
export const HOP_METRES = DOORS_SECONDS * WALK_SPEED;

/** The floor point an agent has reached at an instant, or null once it is at the end of its route. */
export function pointOnTheWay({ route, startedAt }, at) {
  let left = Math.max(0, at - startedAt) * WALK_SPEED / 1000;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1], b = route[i];
    const length = b.warp ? 2 * HOP_METRES : Math.hypot(b.x - a.x, b.z - a.z);
    if (left < length) {
      if (b.warp) return { x: b.x, z: b.z };
      if (b.isSeat || a.isSeat) return b.isSeat ? { x: a.x, z: a.z } : { x: b.x, z: b.z };
      return { x: a.x + (b.x - a.x) * left / length, z: a.z + (b.z - a.z) * left / length };
    }
    left -= length;
  }
  return null;
}
