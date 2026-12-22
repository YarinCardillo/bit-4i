// Who an agent is before any state: how it moves (a temperament), and the small habit it has. Both come from its id,
// so the same agent moves the same way every time. What its state does to the temperament is the mood.
// The numbers were tuned by eye against the poses of src/viewer/agent-poses.js.
import { fractionOf } from './agent-gait.js';

/** Spring temperaments: f the speed, zeta the damping, r the anticipation (negative) or overshoot (positive). */
export const TEMPERS = {
  nervous: { f: 3.6, z: 0.3, r: 1.2 }, // quick, overshoots, jittery
  solid: { f: 1.3, z: 0.95, r: 0 }, // slow, heavy, no overshoot
  dreamy: { f: 1.5, z: 0.45, r: -1.2 }, // anticipates, drifts
  brisk: { f: 2.8, z: 0.6, r: -0.5 },
  bouncy: { f: 2.4, z: 0.25, r: 0.8 },
  careful: { f: 2, z: 0.8, r: -0.3 }
};
/** What a state does to the springs: tighter when working, loose when waiting, bouncy on a reward, slow asleep. */
export const MOODS = {
  work: { f: 1.2, z: 1.3, r: 0 }, wait: { f: 0.85, z: 0.9, r: 0 }, away: { f: 0.95, z: 1, r: 0 },
  reward: { f: 1.3, z: 0.5, r: 1 }, sleep: { f: 0.35, z: 1.5, r: 0 }
};
/** The mood of each activity the poses know. Whatever is not here is away. */
export const MOOD_OF = { walk: 'away', idle: 'away', code: 'work', search: 'work', wait: 'wait', reward: 'reward', cheer: 'reward', sleep: 'sleep', sink: 'sleep' };

const TEMPER_NAMES = Object.keys(TEMPERS);
/** A habit: spin on the chair while waiting, lean towards the screen while working, stretch for a reward. */
export const HABITS = ['spin', 'lean', 'stretch', null];

/** The temperament (a key of TEMPERS) of an agent, the same for the same id. */
export const temperOf = id => TEMPER_NAMES[Math.floor(fractionOf(`temper:${id}`) * TEMPER_NAMES.length)];
/** The habit of an agent, or null: the same for the same id. */
export const habitOf = id => HABITS[Math.floor(fractionOf(`habit:${id}`) * HABITS.length)];
