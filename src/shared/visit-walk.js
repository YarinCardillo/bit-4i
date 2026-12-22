// A visitor's walk from the cabin: the legs between their stops, standing a while at each, and where they are `elapsed`
// seconds after stepping out. Pure.

const lengthOf = leg => leg.slice(1).reduce((sum, point, i) => sum + Math.hypot(point.x - leg[i].x, point.z - leg[i].z), 0);

function along(leg, metres) {
  let left = metres;
  for (let i = 1; i < leg.length; i++) {
    const from = leg[i - 1], to = leg[i], length = Math.hypot(to.x - from.x, to.z - from.z);
    if (left <= length || i === leg.length - 1) {
      const share = length ? Math.min(1, left / length) : 1;
      return { x: from.x + (to.x - from.x) * share, z: from.z + (to.z - from.z) * share, heading: Math.atan2(to.x - from.x, to.z - from.z) };
    }
    left -= length;
  }
  return { x: leg[0].x, z: leg[0].z, heading: 0 };
}

/**
 * @param {({ x: number, z: number }[] | undefined)[]} legs the way to each stop, then the way out: one more than the stops; a leg not yet found is undefined
 * @param {{ seconds: number, heading: number }[]} stops how long they stand at the end of each leg but the last, and facing where
 * @param {number} speed metres per second
 * @param {number} elapsed
 * @returns {{ activity: 'walking' | 'standing' | 'done', x: number, z: number, heading: number, needs: number }} `needs` is the first leg
 *   to be found before this is known, or -1
 */
export function visitWalk(legs, stops, speed, elapsed) {
  let left = elapsed;
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (!leg) return { activity: 'walking', x: 0, z: 0, heading: 0, needs: i };
    const seconds = lengthOf(leg) / speed, end = leg.at(-1);
    if (left < seconds) return { activity: 'walking', ...along(leg, left * speed), needs: -1 };
    left -= seconds;
    if (i === stops.length) return { activity: 'done', x: end.x, z: end.z, heading: along(leg, Infinity).heading, needs: -1 };
    if (left < stops[i].seconds) return { activity: 'standing', x: end.x, z: end.z, heading: stops[i].heading, needs: -1 };
    left -= stops[i].seconds;
  }
  return { activity: 'done', x: 0, z: 0, heading: 0, needs: -1 };
}
