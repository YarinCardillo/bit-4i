// Animation on twos (t3ssel8r, 1FrI): a pose is held for several frames and changes at a low
// rate, as in hand-drawn animation, so moving things match the pixel art instead of gliding.
export const TWOS_HZ = 10;

/** advance(seconds, hz) returns the stepped time when a new pose is due, or null while it is held; `hz` changes the rate for this call (who sits types slower than who walks). */
export function createTwos(hz = TWOS_HZ) {
  let last = NaN;
  return {
    advance(seconds, rate = hz) {
      const tick = Math.floor(seconds * rate);
      if (tick === last) return null;
      last = tick;
      return tick / rate;
    },
    reset() { last = NaN; }
  };
}
