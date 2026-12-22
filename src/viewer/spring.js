// Second-order dynamics (t3ssel8r, "Giving Personality to Procedural Animations", after
// Wilmer's ideas): f is the response frequency in Hz, zeta the damping (below 1 it rings),
// r the initial response (negative anticipates, above 1 overshoots). Rebuilt here, one value
// per component, so a spring drives a position, a heading or a camera progress.
const TWO_PI = 2 * Math.PI;
const SUBSTEP = 1 / 120;
/** A browser pause must not explode the integration: longer gaps count as this much time. */
export const MAX_SPRING_SECONDS = 0.1;
const REST_DISTANCE = 1e-3;
const REST_SPEED = 1e-2;
const GLIDE_SETTLE_HZ_SECONDS = 1.6;

/** The scene's critically damped transition. */
export function createGlideSpring(duration = 0.45) {
  return createSpring({ f: GLIDE_SETTLE_HZ_SECONDS / duration, zeta: 1, r: 0 }, [0]);
}

export function createSpring({ f, zeta, r }, initial) {
  let k1, k2, k3;
  /** Sets the constants for a frequency, damping and response; the state (position, velocity) stays. */
  const setup = (frequency, damping, response) => {
    k1 = damping / (Math.PI * frequency);
    k2 = 1 / (TWO_PI * frequency) ** 2;
    k3 = response * damping / (TWO_PI * frequency);
  };
  setup(f, zeta, r);
  let y = Array.from(initial), yd = y.map(() => 0), previous = Array.from(initial);

  function advance(h, target) {
    // Semi-implicit Euler; k2 is clamped so a large step cannot go unstable.
    const stable = Math.max(k2, h * h / 2 + h * k1 / 2, h * k1);
    for (let i = 0; i < y.length; i++) {
      const xd = (target[i] - previous[i]) / h;
      y[i] += h * yd[i];
      yd[i] += h * (target[i] + k3 * xd - y[i] - k1 * yd[i]) / stable;
      previous[i] = target[i];
    }
  }

  return {
    /** Moves towards target (one number per component) and returns the new value. */
    update(dt, target) {
      const total = Math.min(dt, MAX_SPRING_SECONDS);
      if (!(total > 0)) return y;
      const steps = Math.ceil(total / SUBSTEP), h = total / steps;
      for (let i = 0; i < steps; i++) advance(h, target);
      return y;
    },
    /** The same spring with a new temperament: f and zeta scaled, r shifted, from the ones it was made with. */
    tune(frequencyScale, dampingScale, responseShift) { setup(f * frequencyScale, zeta * dampingScale, r + responseShift); },
    reset(value) { y = Array.from(value); previous = Array.from(value); yd = y.map(() => 0); },
    isAtRest(target) { return y.every((v, i) => Math.abs(v - target[i]) < REST_DISTANCE && Math.abs(yd[i]) < REST_SPEED); },
    get value() { return y; },
    get velocity() { return yd; }
  };
}
