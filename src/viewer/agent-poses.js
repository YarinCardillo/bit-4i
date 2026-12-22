// The held poses of an agent, one function per activity. Time 0 gives the still pose that reduced
// motion shows, so every activity can be told apart without movement. The springs that make the body
// follow itself (turn, head, ears, tail) live here too.
import * as THREE from 'three';
import { MAT } from '../scene/materials.js';
import { addPart } from '../scene/parts.js';
import { placeCrown } from '../scene/figure-headwear.js';
import { HAND_Y, HIP_Y, SEAT_HIPS } from '../scene/germoglio.js';
import { fractionOf, heightAt } from '../shared/agent-gait.js';
import { MOODS, MOOD_OF, TEMPERS } from '../shared/agent-temper.js';
import { MAX_SPRING_SECONDS, createSpring } from './spring.js';

const TABLE_Y = 0.58; // a desk top, seen from a figure raised onto its chair
const GLANCE_SECONDS = 1.9, BLINK_SLOT_SECONDS = 1.1, BLINK_SECONDS = 0.17;
const TAPS_PER_SECOND = 6;
const LEAN_BONUS = [0, 0.1, 0.2], LEAN_SLOT_SECONDS = 2; // how far a leaner leans in, and how often it changes its mind
const SEARCH_SECONDS = 0.8, CROUCH_SECONDS = 0.25, EYES_CLOSE_SECONDS = 0.6;
const SETTLED_SECONDS = 9; // a still pose is a state long begun
const SPIN_FIRST_SECONDS = 1.4, SPIN_EVERY_SECONDS = 5; // a spinner's first turn of the chair, and how long it waits for each next one
const BREATH_SIZE = 0.03, BREATH_SPEED = 2.1; // asleep it breathes slowly
const EYES_SHUT = new Set(['happy', 'arc', 'closed']); // a blink does not interrupt them
const SQUASH_PER_SPEED = 0.035, SQUASH_MAX = 0.12;

const swing = (time, speed, size) => Math.sin(time * speed) * size;

// Standing about: now and then a look to one side, at uneven moments and never in a cycle.
function glance(seed, time) {
  if (!time) return { arms: [[0, 0], [0, 0]], head: [0, 0, 0] };
  const chance = fractionOf(`glance:${seed}:${Math.floor(time / GLANCE_SECONDS + seed)}`);
  const yaw = chance < 0.55 ? 0 : chance < 0.8 ? 0.55 : -0.45;
  return { arms: [[0, 0], [0, 0]], head: [chance > 0.92 ? 0.15 : 0, yaw, 0], expr: yaw > 0 ? 'right' : yaw < 0 ? 'left' : 'open' };
}

const isBlinking = (seed, time) => {
  const at = time / BLINK_SLOT_SECONDS + seed * 7;
  return time > 0 && fractionOf(`blink:${seed}:${Math.floor(at)}`) < 0.35 && (at % 1) * BLINK_SLOT_SECONDS < BLINK_SECONDS;
};

// Each sets left and right arm [x, z] and the head [x, y, z], for a figure facing +Z.
const POSES = {
  idle: (t, seed) => glance(seed, t),
  // Hands above the desk, one and then the other, leaning towards the screen; a leaner leans in a little more, now and then.
  code: (t, seed, { seconds, habit }) => {
    const tap = Math.floor(t * TAPS_PER_SECOND) % 2;
    const lean = habit === 'lean' ? LEAN_BONUS[Math.floor(fractionOf(`lean:${seed}:${Math.floor(t / LEAN_SLOT_SECONDS)}`) * LEAN_BONUS.length)] + Math.min(0.12, seconds * 0.04) : 0;
    return { arms: [[-1.5 - tap * 0.35, 0.1], [-1.85 + tap * 0.35, -0.1]], head: [0.22, 0, 0], lean: 0.14 + lean, expr: 'work' };
  },
  // Waiting at the desk: hands in the lap, glancing about (a spinner turns its chair now and then, in applyPose).
  wait: (t, seed) => ({ ...glance(seed, t), arms: [[-0.9, 0], [-0.9, 0]], lean: 0.05 }),
  // Looking for something on the screen: one hand up, the eyes and head going left, right and up.
  search: t => {
    const at = Math.floor(t / SEARCH_SECONDS) % 3;
    return { arms: [[-0.9, 0], [-2.3, 0]], head: [-0.08, at === 0 ? -0.3 : at === 1 ? 0.35 : 0, 0], expr: ['left', 'right', 'up'][at] };
  },
  // A reward: a crouch first, then the big stretch of a stretcher (arms wide, eyes closed after a moment) or a cheer.
  reward: (t, seed, { seconds, habit }) => {
    if (seconds < CROUCH_SECONDS) return { arms: [[-0.6, 0], [-0.6, 0]], head: [0, 0, 0], lift: -0.09, lean: 0.2, expr: 'arc' };
    if (habit === 'stretch') return { arms: [[-3, -0.7], [-3, 0.7]], head: [-0.35, 0, 0], lift: 0.03, lean: -0.32, expr: seconds > EYES_CLOSE_SECONDS ? 'closed' : 'arc' };
    return { arms: [[-2.8, 0], [-2.8, 0]], head: [-0.18, 0, 0], lift: 0.11, lean: -0.08, expr: 'arc' };
  },
  // Falling asleep over the desk, or, for one who stands, sinking where it is.
  sleep: () => ({ arms: [[-1.2, 0], [-1.2, 0]], head: [0.55, 0, 0], lift: -0.02, lean: 0.45, expr: 'closed' }),
  sink: () => ({ arms: [[0.3, 0], [0.3, 0]], head: [0.5, 0, 0], lift: -0.07, lean: 0.32, expr: 'closed' }),
  // The phone at one ear, the other hand explaining.
  calls: t => ({ arms: [[-1.1 + swing(t, 4.5, 0.5), -0.5 + swing(t, 3, 0.3)], [-2.4, 0.95]], head: [swing(t, 4.5, 0.07), 0, -0.14] }),
  // Both hands open over the table.
  clients: t => ({ arms: [[-1.2 + swing(t, 3.4, 0.3), -0.75 - swing(t, 3.4, 0.25)], [-1.2 - swing(t, 2.6, 0.3), 0.75 + swing(t, 2.6, 0.25)]], head: [swing(t, 5, 0.09), swing(t, 1.1, 0.3), 0] }),
  // A bite, then chewing with the hand down.
  eat: t => (Math.sin(t * 1.8) >= 0
    ? { arms: [[-0.2, 0], [-1.75, -0.5]], head: [-0.08, 0, 0], expr: 'happy' }
    : { arms: [[-0.2, 0], [-1.1, -0.15]], head: [swing(t, 9, 0.07), 0, 0] }),
  talk: t => ({ arms: [[-0.5 + swing(t, 5, 0.3), -0.25], [-1.7 + swing(t, 7, 0.5), 0.25]], head: [swing(t, 8, 0.1), 0, swing(t, 4, 0.06)] }),
  listen: t => ({ arms: [[0.05, 0], [0.05, 0]], head: [Math.max(0, swing(t, 2.4, 0.16)), 0, 0.1] })
};
const PROP_OF = { calls: 'phone', eat: 'cup' };

const BLEND_SECONDS = 0.35;
const CHIN = [-1.7, 0.55], UP = [-2.85, 0.85]; // a hand there, with z towards the middle and outwards
// The head is wider than the shoulders, so a raised arm has to open out to show beside it.
const FRONT = [-1.15, 0.3];
const beat = (t, speed) => Math.abs(Math.sin(t * speed));

// The moments of agent-moments.js: what each changes of the pose it interrupts. An arm left out (null)
// keeps doing what it did, so a caller nods with the phone at the ear. lean and roll tilt the body,
// lift raises it; the greeting and everything on a call use the left hand, the right one holds the phone.
const MOMENT_POSES = {
  typeFast: t => ({ arms: [[-1.65 + swing(t, 23, 0.4), 0.1], [-1.65 - swing(t, 23, 0.4), -0.1]], head: [0.25, swing(t, 12, 0.12), 0], lean: 0.22, expr: 'work' }),
  think: t => ({ arms: [[-1, 0.1], [CHIN[0], -CHIN[1]]], head: [-0.12, 0.2, 0.2 + swing(t, 2, 0.05)], lean: -0.1, expr: t % 1.8 < 0.9 ? 'up' : 'left' }),
  sip: t => ({ arms: [null, [-1.75 + swing(t, 3, 0.08), -0.45]], head: [-0.2, 0, 0], lean: -0.08, prop: 'cup', expr: 'blink' }),
  // A crouch, then a big stretch, eyes closed after a moment.
  stretch: t => (t < CROUCH_SECONDS
    ? { arms: [[-0.6, 0], [-0.6, 0]], head: [0, 0, 0], lean: 0.2, lift: -0.09, expr: 'arc' }
    : { arms: [[-3, -0.7], [-3, 0.7]], head: [-0.35, 0, 0], lean: -0.32, lift: 0.03, expr: t > EYES_CLOSE_SECONDS ? 'closed' : 'arc' }),
  doze: () => ({ arms: [[-1.2, 0], [-1.2, 0]], head: [0.55, 0, 0], lean: 0.45, lift: -0.02, expr: 'closed' }),
  cheer: t => ({ arms: [[UP[0], -UP[1] + swing(t, 12, 0.3)], [UP[0], UP[1] - swing(t, 12, 0.3)]], head: [-0.2, 0, 0], lift: beat(t, 9) * 0.1, expr: 'happy' }),
  despair: t => ({ arms: [[-2.1, 0.12], [-2.1, -0.12]], head: [0.42, swing(t, 5, 0.2), 0], lean: 0.2, expr: 'blink' }),
  phone: t => ({ arms: [[-1.45 + beat(t, 7) * 0.2, 0.55], [-1.4, -0.35]], head: [0.35, 0, 0], prop: 'phone', expr: 'down' }),
  pitch: t => ({ arms: [[-1.6, -0.35 - beat(t, 3) * 1], null], head: [swing(t, 6, 0.12), 0, 0], lean: 0.16, expr: 'open' }),
  nod: t => ({ arms: [[-0.7, 0.35], null], head: [beat(t, 4.5) * 0.4, 0, 0], expr: 'open' }),
  joy: t => ({ arms: [[UP[0], -UP[1]], null], head: [-0.2, 0, 0], lift: beat(t, 6) * 0.26, expr: 'happy' }),
  slump: () => ({ arms: [[-0.35, 0.05], [-0.35, -0.05]], head: [0.45, 0, 0], lean: 0.2, expr: 'down' }),
  wave: t => ({ arms: [[UP[0], -UP[1] + swing(t, 10, 0.4)], null], head: [-0.08, 0, -0.12], expr: 'happy' }),
  show: t => ({ arms: [[-1.3, -0.7 + swing(t, 3, 0.2)], [-1.35 + swing(t, 5, 0.12), -0.15]], head: [0.2, 0.15, 0], lean: 0.12, prop: 'laptop', expr: 'open' }),
  notes: t => ({ arms: [FRONT, [-1.15 + swing(t, 9, 0.1), -0.2 + swing(t, 13, 0.2)]], head: [0.4, 0, 0], lean: 0.14, prop: 'notebook', expr: 'down' }),
  laugh: t => ({ arms: [[-0.95, 0.5], [-0.95, -0.5]], head: [-0.35 + swing(t, 13, 0.1), 0, 0.08], lean: -0.14, lift: beat(t, 7) * 0.05, expr: 'happy' }),
  dance: t => ({ arms: [[-1.7 + swing(t, 6, 1.1), -0.7], [-1.7 - swing(t, 6, 1.1), 0.7]], head: [0, 0, -swing(t, 6, 0.15)], roll: swing(t, 6, 0.2), lift: beat(t, 6) * 0.1, expr: 'happy' })
};

const mix = (from, to, share) => from + (to - from) * share;
const mixAll = (from, to, share) => (to ? from.map((value, i) => mix(value, to[i], share)) : from);

/** Blends a moment into a pose and out of it; share is how much of the moment shows. */
function withMoment(pose, moment) {
  const still = { expr: 'open', lean: 0, roll: 0, lift: 0, prop: null, ...pose };
  if (!moment) return still;
  const time = moment.progress * moment.seconds;
  const edge = Math.max(0, Math.min(1, time / BLEND_SECONDS, (moment.seconds - time) / BLEND_SECONDS));
  const share = edge * edge * (3 - 2 * edge);
  const { arms, head, lean = 0, roll = 0, lift = 0, prop = null, expr } = MOMENT_POSES[moment.name](time);
  return { arms: pose.arms.map((arm, i) => mixAll(arm, arms[i], share)), head: mixAll(pose.head, head, share),
    lean: mix(still.lean, lean, share), roll: mix(still.roll, roll, share), lift: mix(still.lift, lift, share), prop, expr: share > 0.5 ? expr : still.expr };
}

/**
 * Adds what the figure can use; only the one in use is visible.
 * @param {{ root: any, arms: any[] }} figure
 */
export function addProps({ root, arms }) {
  const hand = arms[1];
  // These two lie on the table in front of a seated figure.
  const laptop = new THREE.Group(), notebook = new THREE.Group();
  laptop.position.set(0, TABLE_Y, 0.62);
  addPart(laptop, MAT.aluFrame, 0.36, 0.03, 0.24, 0, 0.015, 0);
  addPart(laptop, MAT.aluFrame, 0.36, 0.24, 0.03, 0, 0.13, 0.12);
  addPart(laptop, MAT.codeScreen, 0.32, 0.19, 0.01, 0, 0.13, 0.1, false);
  notebook.position.set(0, TABLE_Y, 0.55);
  addPart(notebook, MAT.redSafety, 0.36, 0.02, 0.28, 0, 0.01, 0);
  addPart(notebook, MAT.paperWhite, 0.32, 0.02, 0.24, 0, 0.03, 0);
  root.add(laptop, notebook);
  return {
    phone: addPart(hand, MAT.darkMetal, 0.09, 0.2, 0.06, 0, HAND_Y, 0),
    cup: addPart(hand, MAT.whiteFurn, 0.13, 0.15, 0.13, 0, HAND_Y, 0.06),
    laptop, notebook
  };
}

const EAR_GAIN = { bunny: 1, cat: 0.45, bear: 0.3, frog: 0 };

// Each figure has the temperament its id gave it (agent-temper.js), and its mood tunes it: the same spring, new temper.
function springsOf({ temper = 'careful' }) {
  const t = TEMPERS[temper];
  const spring = (f, zeta, r, size) => createSpring({ f, zeta, r }, new Array(size).fill(0));
  return { yaw: null, turn: spring(t.f, t.z, t.r, 1), head: spring(t.f * 0.7, Math.min(1, t.z * 1.05), 0, 2), lift: spring(t.f * 1.4, t.z * 0.8, t.r > 0 ? t.r * 0.5 : 0, 1),
    lean: spring(t.f, t.z, t.r * 0.7, 1), spin: spring(1.1, 0.55, -0.6, 1), ears: spring(2.4, 0.32, 0, 2), tail: spring(2, 0.3, 0, 2),
    mood: null, moodSeconds: 0, spinTarget: 0, spinAt: 0 };
}

/** The springs take the temper of a new mood: what hangs follows the figure's own speed as well. */
function retune(springs, temper, mood) {
  const m = MOODS[mood], t = TEMPERS[temper];
  for (const name of ['turn', 'head', 'lift', 'lean', 'spin']) springs[name].tune(m.f, m.z, m.r);
  for (const name of ['ears', 'tail']) springs[name].tune(t.f / 2.4 * m.f, t.z / 0.55 * m.z, m.r);
}

/** Where a spring is after dt seconds on its way to the target; without time passing it is there. */
function follow(spring, dt, target) {
  if (dt > 0) return spring.update(dt, target);
  spring.reset(target);
  return target;
}

/**
 * @param {any} figure from createGermoglio or createFamilyFigure (whose antenna swings by `earGain`)
 * @param {Record<string, any>} props from addProps
 * @param {{ activity: string, time: number, cycle: number, gait: any, isMoving: boolean, isSeated: boolean, lookYaw: number | null,
 *   moment?: { name: string, seconds: number, progress: number } | null, dt?: number }} state
 *   activity is one of POSES (idle, code, ..., and the states wait, search, reward, sleep, sink);
 *   gait is the Move in use (agent-gait.js) and cycle the point of its stride, from 0 to 1; lookYaw turns the head away from the body, to look at somebody;
 *   moment is one of MOMENTS (agent-moments.js) and how far it has gone, from 0 to 1; dt is the seconds
 *   since the last pose, which the springs need: without it the figure takes the pose at once
 */
export function applyPose(figure, props, { activity, time, cycle, gait, isMoving, isSeated, lookYaw, moment = null, dt = 0 }) {
  const { root, spin, torso, head, arms, legs, ears, tail, seed, face, habit = null, temper = 'careful', earGain = EAR_GAIN[figure.species], hip = HIP_Y } = figure; // the hips are at the figure's own height
  const springs = figure.springs ??= springsOf(figure);
  // Sitting with nothing to do is waiting; what the activity is sets the mood, and a new mood retunes the springs.
  const name = activity === 'idle' && isSeated ? 'wait' : activity;
  const mood = MOOD_OF[name] ?? 'away';
  if (springs.mood !== mood) {
    Object.assign(springs, { mood, moodSeconds: 0, spinAt: SPIN_FIRST_SECONDS + fractionOf(`spin:${seed}`) * 2 });
    retune(springs, temper, mood);
  }
  springs.moodSeconds = dt > 0 ? springs.moodSeconds + Math.min(dt, MAX_SPRING_SECONDS) : SETTLED_SECONDS;
  const isJumper = gait.height > 0;
  const step = isMoving && !isJumper ? Math.sin(cycle * 2 * Math.PI) : 0;
  // 0 on the ground, 1 at the top of the jump.
  const rise = isMoving && isJumper ? heightAt(gait, cycle) / gait.height : 0;
  const isCrouched = isMoving && isJumper && rise === 0;
  const isRunning = isMoving && gait.isRun;
  let walk;
  if (isJumper) {
    // Running, a jumper stretches its arms back; walking, it reaches forward.
    const reach = (isRunning ? 1.3 : -1.5) * rise;
    walk = { arms: [[reach, -0.2], [reach, 0.2]], head: [isCrouched ? 0.1 : -0.12 * rise, 0, 0] };
  } else if (isRunning) {
    // Arms pump high in front; the head stays up while the body leans.
    walk = { arms: [[-1.1 + step * 0.9, -0.15], [-1.1 - step * 0.9, 0.15]], head: [-0.22, 0, 0] };
  } else walk = { arms: [[step * gait.swing, 0], [-step * gait.swing, 0]], head: [0, 0, -step * gait.waddle * 0.6] };
  const base = name === 'walk' ? (isMoving ? walk : glance(seed, time)) : POSES[name](time, seed, { seconds: springs.moodSeconds, habit });
  const pose = withMoment(base, moment);
  arms.forEach((arm, i) => arm.rotation.set(pose.arms[i][0], 0, pose.arms[i][1]));
  const seat = isSeated ? SEAT_HIPS - hip : 0;
  const [lift] = follow(springs.lift, dt, [pose.lift]), [lean] = follow(springs.lean, dt, [isRunning ? 0.3 : pose.lean + (isMoving ? gait.lean ?? 0.08 : 0)]);
  legs.forEach((leg, i) => {
    const forward = i ? step : -step;
    leg.rotation.x = isSeated ? -1.45 : isJumper ? rise * 0.9 : forward * gait.swing;
    // A stepper picks its foot up: the legs are too short to read by their swing alone.
    leg.position.y = hip + (isSeated ? seat : lift + Math.max(0, forward) * 0.07);
  });
  const [pitch, yaw] = follow(springs.head, dt, [pose.head[0], lookYaw ?? pose.head[1]]);
  head.rotation.set(pitch, yaw, pose.head[2]);
  torso.position.y = hip + seat + lift + (isCrouched ? -0.05 : isMoving ? Math.abs(Math.cos(cycle * 2 * Math.PI)) * gait.bob : 0);
  torso.rotation.set(lean, 0, step * gait.waddle + pose.roll);
  // A landing flattens the body and a hop stretches it, from the speed of the lift; asleep it breathes slowly.
  const breath = mood === 'sleep' ? BREATH_SIZE * Math.sin(time * BREATH_SPEED + seed * 10) : 0;
  const squash = THREE.MathUtils.clamp(-springs.lift.velocity[0] * SQUASH_PER_SPEED, -SQUASH_MAX, SQUASH_MAX) + breath;
  torso.scale.set(1 + squash * 0.6, 1 - squash, 1 + squash * 0.6);

  // The root takes a new heading at once; the body winds up and follows it.
  const heading = springs.yaw ??= root.rotation.y;
  const turned = heading + Math.atan2(Math.sin(root.rotation.y - heading), Math.cos(root.rotation.y - heading));
  springs.yaw = turned;
  // A spinner waiting turns its chair all the way round, now and then.
  if (mood === 'wait' && habit === 'spin' && dt > 0 && springs.moodSeconds >= springs.spinAt) {
    springs.spinTarget += 2 * Math.PI;
    springs.spinAt = springs.moodSeconds + SPIN_EVERY_SECONDS + fractionOf(`spin:${seed}:${springs.spinTarget}`) * 4;
  }
  spin.rotation.y = follow(springs.turn, dt, [turned])[0] - turned + follow(springs.spin, dt, [springs.spinTarget])[0];

  // What hangs follows the way the body moves.
  const bounce = isMoving ? Math.cos(cycle * 4 * Math.PI) * 0.25 + rise * 0.5 : 0;
  const back = (isMoving ? 0.35 : 0) + bounce - torso.rotation.x * 0.5 - head.rotation.x * 0.5;
  const sway = THREE.MathUtils.clamp(-spin.rotation.y, -0.6, 0.6) + torso.rotation.z * 2;
  const [earBack, earSway] = follow(springs.ears, dt, [back, sway]);
  ears.forEach(ear => ear.rotation.set(-earBack * earGain, 0, earSway * earGain));
  if (tail) {
    const [tailBack, tailSway] = follow(springs.tail, dt, [back, step * 0.7 + sway + (pose.expr === 'happy' ? 0.5 : 0)]);
    tail.rotation.set(-tailBack * 0.6, tailSway, 0);
  }
  placeCrown(figure);
  face.expr = isBlinking(seed, time) && !EYES_SHUT.has(pose.expr) ? 'blink' : pose.expr;
  for (const [name, prop] of Object.entries(props)) prop.visible = (pose.prop ?? PROP_OF[activity]) === name;
}
