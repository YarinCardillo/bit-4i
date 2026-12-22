const distanceTo = ({ left, right, top, bottom }, x, y) => Math.hypot(Math.max(left - x, 0, x - right), Math.max(top - y, 0, y - bottom));

/** The target whose box is nearest to the point, within reach pixels; among those that hold the point, the one whose middle is nearer. */
export function nearestTarget(targets, x, y, reach) {
  let best;
  for (const target of targets) {
    const { left, right, top, bottom } = target.box;
    const distance = distanceTo(target.box, x, y), toMiddle = Math.hypot((left + right) / 2 - x, (top + bottom) / 2 - y);
    if (distance <= reach && (!best || distance < best.distance || distance === best.distance && toMiddle < best.toMiddle)) best = { target, distance, toMiddle };
  }
  return best?.target;
}
