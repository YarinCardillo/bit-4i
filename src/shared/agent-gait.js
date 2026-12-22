// How an agent moves: its walk gives speed and route, its species the body movement, and its id a
// small lasting difference. Steps follow the distance covered, so feet do not slide.
import { walkOf } from './agent-walk.js';

const LEG_LENGTH = 0.22; // of a stubby creature, with the sway of its hips
const PURPOSE_SPEED = { hurry: 1.12, work: 1, stroll: 0.9 };
const RUN_SPEED = 2.2; // metres per second
const RUN_SWING = 0.95, RUN_STRIDE = 1.3, RUN_JUMP = 1.6, RUN_AIR = 0.85;

// speed in metres per second when walking; bounce multiplies how high the body goes.
const WALK_STYLES = {
  calm: { speed: 0.8, pattern: 'pauses' },
  steady: { speed: 1.05, pattern: 'straight' },
  lively: { speed: 1.25, pattern: 'straight', bounce: 1.5 },
  runner: { speed: 1.15, pattern: 'rests', pace: 'run' },
  dreamer: { speed: 0.85, pattern: 'wanders' }
};

// Steppers swing their legs by `swing` radians; jumpers cover `jump` metres while in the air, for
// `air` of each cycle, and rest on the ground for the remainder.
const BODIES = {
  bear: { swing: 0.75, waddle: 0.17, bob: 0.05 },
  frog: { jump: 1.05, air: 0.55, height: 0.3 },
  cat: { swing: 0.9, waddle: 0.08, bob: 0.06 },
  bunny: { jump: 0.58, air: 0.78, height: 0.15 },
  glide: { swing: 0.25, waddle: 0.07, bob: 0.03, stride: 0.75, lean: 0.16 } // a figure on a gliding base: only the arms swing, and the stride is the glide's
};

/** A number from 0 to 1 that is always the same for the same text (FNV-1a). */
export function fractionOf(text) {
  let value = 2166136261;
  for (const char of text) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  // The last characters reach the high bits only with one more mix.
  return (Math.imul(value ^ (value >>> 15), 2246822519) >>> 0) / 2 ** 32;
}

// A factor between 0.94 and 1.06: each trait has its own key, so they vary apart.
const ownFactor = (id, trait) => 0.94 + fractionOf(`${trait}:${id}`) * 0.12;

/**
 * Move = { speed, stride, swing, waddle, bob, air, height, isRun, lean? }: (lean is how far a gliding walk leans forward) stride is the metres of one full
 * cycle (two steps, or one jump) and air the share of it spent moving.
 * @param {{ id: string, look: { species: string }, walk?: string }} agent
 * @returns {{ pattern: string, pace: string, walk: any, run: any }} pattern: its way along a route;
 *   pace: the one it keeps when nobody asks for another; walk and run: a Move each
 */
export function gaitOf({ id, look, walk }) {
  const { speed, pattern, pace = 'walk', bounce = 1 } = WALK_STYLES[walkOf(walk)];
  const { swing = 0, waddle = 0, bob = 0, jump = 0, air = 1, height = 0, stride = 0, lean } = BODIES[look.species];
  const quick = ownFactor(id, 'speed'), size = ownFactor(id, 'size');
  const strideOf = angle => (jump ? jump * size : stride || 4 * LEG_LENGTH * Math.sin(angle));
  return {
    pattern, pace,
    walk: { speed: speed * quick, stride: strideOf(swing * size), swing: swing * size, waddle: waddle * size,
      bob: bob * bounce, air, height: height * size * bounce, isRun: false, ...(lean && { lean }) },
    run: { speed: RUN_SPEED * quick, stride: strideOf(RUN_SWING) * (jump ? RUN_JUMP : RUN_STRIDE), swing: jump ? 0 : RUN_SWING,
      waddle: waddle / 2, bob: jump ? 0 : 0.09, air: jump ? RUN_AIR : 1, height: height * size, isRun: true }
  };
}

/** Metres per second: a walker is quicker for an order or a meeting and slower on a stroll. */
export const speedFor = (move, purpose) => move.speed * (move.isRun ? 1 : PURPOSE_SPEED[purpose]);

/** How much of a cycle's distance is covered at a point of it: a jumper stays put on the ground. */
export const coveredAt = ({ air }, cycle) => Math.min(1, cycle / air);

/** How high a jumper is at a point of the cycle. */
export function heightAt(move, cycle) {
  const share = coveredAt(move, cycle);
  return 4 * move.height * share * (1 - share);
}
