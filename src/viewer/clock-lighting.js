import { Color, MathUtils } from 'three';

const { smoothstep, lerp, clamp } = MathUtils;
const FADE_MS = 2000;
// Below this sun height the light stays golden (the time palettes' golden anchor); up to 10 degrees it
// blends into the day, slowly enough that the afternoon dims without a visible step.
const GOLDEN_TOP = 2;
// Golden hour as in t3ssel8r's frames: the sun is orange and lights the faces turned to it, while the sky
// light is already cool (his lawn is teal, his stone mauve), so only lit faces and lamps read orange.
// The sky and the ceiling lamps help: lamps are on from here, as the offices light up from the real light outside (map-clock.js).
const GOLDEN = { background: '#c47c84', hemiColor: '#6aa2ff', groundColor: '#40507a',
  hemi: 1.6, dir: 1.3, dirColor: '#ff9a48', indoor: 0.5 };
// At sunset and dawn, blend 15 percent towards a lavender sky light and a deeper, brighter orange sun.
const WARMTH = 0.15;
const WARM_GOLDEN = { background: '#e8886c', hemiColor: '#d8a0b8', groundColor: '#7a5a6a',
  hemi: GOLDEN.hemi, dir: GOLDEN.dir * 1.6, dirColor: '#ff7a1e', indoor: GOLDEN.indoor };
// The warmth fades out between the horizon and this many degrees below it, where dusk begins.
const WARMTH_FADE_DEGREES = 3;

// Overcast golden hour keeps the earlier grey light.
const GREY_GOLDEN = { ...GOLDEN, background: '#a3a3a3', hemiColor: '#bbbbbb',
  groundColor: '#aeaeae', dirColor: '#c2c2c2', hemi: 0.9, dir: 1.35, indoor: 0 };
// Just below the horizon the light that remains is the moon's: it turns cool within this many degrees,
// so the sun's orange never lights the floors from above after sunset.
const SUNSET_COOLING = 3;
const BLUE = { background: '#3049ac', hemiColor: '#598eff', groundColor: '#557fe8',
  hemi: 0.84, dir: 0.68, dirColor: '#8faeff', indoor: 0.85 };

function blend(a, b, t) {
  const color = (key) => new Color(a[key]).lerp(new Color(b[key]), t);
  return {
    background: color('background'), hemiColor: color('hemiColor'),
    groundColor: color('groundColor'), dirColor: color('dirColor'),
    hemi: lerp(a.hemi, b.hemi, t), dir: lerp(a.dir, b.dir, t), indoor: lerp(a.indoor, b.indoor, t)
  };
}

function clockLook(elevation, cloudiness, day, night) {
  if (elevation === 10 && cloudiness === 0) return day;
  if (elevation === -12) return night;
  const overcast = clamp((cloudiness - 0.6) / 0.4, 0, 1);
  let golden = overcast > 0 ? blend(GOLDEN, GREY_GOLDEN, overcast) : GOLDEN;
  const warm = WARMTH * (1 - overcast) * smoothstep(elevation, -WARMTH_FADE_DEGREES, 0);
  if (warm > 0) golden = blend(golden, WARM_GOLDEN, warm);
  let look;
  if (elevation >= 0) look = blend(golden, day, smoothstep(elevation, GOLDEN_TOP, 10));
  else if (elevation >= -6) look = blend(BLUE, golden, smoothstep(elevation, -6, 0));
  else look = blend(night, BLUE, smoothstep(elevation, -12, -6));
  if (elevation < 0) look.dirColor.lerp(new Color(BLUE.dirColor), 1 - smoothstep(elevation, -SUNSET_COOLING, 0));
  look.indoor = Math.max(look.indoor, night.indoor * smoothstep(cloudiness, 0.8, 1));
  look.dir *= 1 - cloudiness * 0.45 * smoothstep(elevation, -12, -6);
  return look;
}

/** Apply initial light immediately and animate only changes to the visible default scene. */
export function createClockBlend(apply, day, night) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let current, target, frame, lastMode, lastElevation, lastCloudiness;

  function settle() {
    cancelAnimationFrame(frame);
    frame = null;
    if (target) apply(current = target);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) settle(); });
  motion.addEventListener('change', () => { if (motion.matches) settle(); });

  return (state, mode) => {
    const elevation = clamp(state.sunElevation, -12, 10);
    if (lastMode === mode && (mode !== 'auto' || (elevation === lastElevation && state.cloudiness === lastCloudiness))) return;
    lastMode = mode;
    lastElevation = elevation;
    lastCloudiness = state.cloudiness;
    target = mode === 'auto' ? clockLook(elevation, state.cloudiness, day, night) : mode === 'night' ? night : day;
    if (!current || target === current || document.hidden || motion.matches) return settle();
    cancelAnimationFrame(frame);
    const from = current;
    const start = performance.now();
    function step(now) {
      if (now - start >= FADE_MS) return settle();
      apply(current = blend(from, target, smoothstep(now - start, 0, FADE_MS)));
      frame = requestAnimationFrame(step);
    }
    frame = requestAnimationFrame(step);
  };
}
