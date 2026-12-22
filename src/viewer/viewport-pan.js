import * as THREE from 'three';

const PAN_MARGIN = 2; // metres beyond the map's edge that the view centre may reach
const PAN_EASE = 3; // metres over which outward movement eases to a stop

/** Advance one axis freely until it enters the soft stop, then ease towards the boundary. */
export function panAxis(current, distance, min, max) {
  if (min >= max) return min;
  if (!distance) return current;
  const direction = Math.sign(distance);
  const limit = direction < 0 ? min : max;
  const gap = Math.abs(limit - current);
  const band = Math.min(PAN_EASE, (max - min) / 2);
  const free = Math.max(0, gap - band);
  const travel = Math.abs(distance);
  if (travel <= free) return current + distance;
  return limit - direction * Math.min(gap, band) * Math.exp(-(travel - free) / band);
}

/** Keeps the view centre (the controls target) over the map's footprint plus a small margin. */
export function createViewportPan() {
  let min = new THREE.Vector2(), max = new THREE.Vector2();

  function setBounds(bounds) {
    min.set(bounds.min.x - PAN_MARGIN, bounds.min.z - PAN_MARGIN);
    max.set(bounds.max.x + PAN_MARGIN, bounds.max.z + PAN_MARGIN);
  }

  /** Moves the target by delta (if given), easing to a stop at the edge, and pulls a target left outside back in. */
  function constrain(target, delta) {
    const x = THREE.MathUtils.clamp(target.x, min.x, max.x);
    const z = THREE.MathUtils.clamp(target.z, min.y, max.y);
    target.x = delta ? panAxis(x, delta.x, min.x, max.x) : x;
    target.z = delta ? panAxis(z, delta.z, min.y, max.y) : z;
    return target;
  }

  return { setBounds, constrain };
}
