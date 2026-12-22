// Night colour grade and vignette (t3ssel8r, a0Sv and VEP4), drawn in the final blit.
import { MathUtils } from 'three';

const DAY_VIGNETTE = 0.07; // kept light: a phone reads the corners
const NIGHT_VIGNETTE = 0.45;
const FULL_NIGHT_BELOW = 0.05;
const FULL_DAY_ABOVE = 0.6;

/** GLSL multiplier shared by the final blit and fixture lighting. */
export const NIGHT_GRADE = 'mix(vec3(1.0), vec3(0.78, 0.9, 1.12), nightTint)';

/** tint 0..1 is how far the colours lean to night blue; daylight is 1 at noon, 0 at night. */
export function nightGrade(daylight) {
  const light = Number.isFinite(daylight) ? daylight : 1;
  const tint = 1 - MathUtils.smoothstep(light, FULL_NIGHT_BELOW, FULL_DAY_ABOVE);
  return { tint, vignette: MathUtils.lerp(DAY_VIGNETTE, NIGHT_VIGNETTE, tint) };
}
