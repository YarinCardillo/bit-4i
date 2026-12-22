import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { map } from '../support/office.js';
import { FAMILIES, VARIANTS, waitingCreature } from '../../src/shared/agent-look.js';
import { momentAt } from '../../src/shared/agent-moments.js';
import { walkOutPath } from '../../src/shared/elevator.js';
import { createFigureSpace } from '../../src/viewer/figure-space.js';

// The figure's materials draw their textures on import. Only canvas dimensions matter here.
globalThis.document = { hidden: false, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
let isReduced = false;
globalThis.window = { matchMedia: () => ({ get matches() { return isReduced; } }) };
const { arriveAsPlayer } = await import('../../src/viewer/player-arrival.js');
const { animate, creatureFigure } = await import('../../src/viewer/game-creatures.js');

const CORAL = { agentId: 'mine', model: { family: 'macchinette', species: 'coral' }, equippedBySlot: {}, crowned: false };
const RIDE_SECONDS = 1.6, FRAME = 1 / 30;

function office() {
  const events = new THREE.EventDispatcher(), scene = new THREE.Scene();
  let ride = null, elapsed = 0;
  const viewer = { scene, events, figureSpace: createFigureSpace(map), walkProps: () => [], poses: 0, rig: { setPose() { viewer.poses++; } },
    elevator: { centre: new THREE.Vector3(), ride(options) { ride = options; options.figure.visible = false; return { shaft: { id: 'P1' } }; } } };
  const run = seconds => {
    for (let t = 0; t < seconds; t += FRAME) {
      elapsed += FRAME;
      if (ride && elapsed >= RIDE_SECONDS) { ride.figure.visible = true; ride.onDone(); ride = null; }
      events.dispatchEvent({ type: 'frame', elapsed });
    }
  };
  const drawn = () => { const names = []; scene.traverseVisible(node => { if (/^(player|agent):/.test(node.name)) names.push(node.name); }); return names; };
  return { viewer, run, drawn };
}
const jointsOf = ({ userData: { agent } }) => JSON.stringify(agent.joints.map(({ rotation, position }) => [...rotation.toArray(), ...position.toArray()]));

test('PlayerArrival_AChosenModel_RidesUpAsThatModelAndMovesWhileItWalksAndStands', () => {
  isReduced = false;
  const { viewer, run, drawn } = office();
  const player = arriveAsPlayer(viewer, map, { creature: CORAL, isRiding: true });
  assert.equal(viewer.poses, 1, 'the camera frames the pavilion before the first frame');
  assert.deepEqual(drawn(), [], 'unseen until the cabin is up');
  run(RIDE_SECONDS + 0.3);
  assert.equal(player.figure.userData.agent.family, 'macchinette');
  const walking = jointsOf(player.figure);
  run(0.2);
  assert.notEqual(jointsOf(player.figure), walking);
  run(2);
  const stop = walkOutPath(map, 'P1').at(-1);
  assert.deepEqual([player.position.x, player.position.z], [stop.x, stop.z]);
  const poses = new Set();
  for (let i = 0; i < 24; i++) { run(1); poses.add(jointsOf(player.figure)); }
  assert.ok(poses.size > 12, `${poses.size} poses in 24 seconds of standing`);
});

test('PlayerArrival_ALaterLoad_StandsAtItsSpotWithoutARide', () => {
  isReduced = false;
  const { viewer, run, drawn } = office();
  arriveAsPlayer(viewer, map, { creature: CORAL, isRiding: false });
  run(0.1);
  assert.deepEqual(drawn(), ['player:mine']);
  assert.equal(viewer.poses, 0, 'the camera keeps the view of before the reload');
});

test('PlayerArrival_AnotherModelIsPicked_ReplacesTheFigureOnTheSpot', () => {
  isReduced = false;
  const { viewer, run, drawn } = office();
  const player = arriveAsPlayer(viewer, map, { creature: CORAL, isRiding: false });
  run(0.1);
  const at = player.position.clone();
  player.show({ ...CORAL, model: { family: 'cappelli', species: 'moss' } });
  run(0.1);
  assert.equal(player.figure.userData.agent.family, 'cappelli');
  assert.deepEqual(drawn(), ['player:mine']);
  assert.deepEqual(player.position, at);
});

test('PlayerArrival_TheAgentEntersTheOfficeAndLeaves_ThereIsNeverASecondFigure', () => {
  isReduced = false;
  const { viewer, run, drawn } = office();
  const player = arriveAsPlayer(viewer, map, { creature: CORAL, isRiding: true });
  player.show(null);
  run(RIDE_SECONDS + 2);
  assert.deepEqual(drawn(), []);
  assert.equal(player.figure, null);
  player.show(CORAL);
  run(0.1);
  assert.deepEqual(drawn(), ['player:mine']);
});

test('PlayerArrival_ReducedMotion_StandsStill', () => {
  isReduced = true;
  const { viewer, run } = office();
  const player = arriveAsPlayer(viewer, map, { creature: CORAL, isRiding: true });
  run(0.2);
  const still = jointsOf(player.figure);
  run(15);
  assert.equal(jointsOf(player.figure), still);
  isReduced = false;
});

test('WaitingCreature_OnlyForAConnectedAgentThatIsNotInTheOffice', () => {
  const you = { hasAgent: true, agentId: 'mine', model: CORAL.model };
  const own = { agentId: 'mine', equippedBySlot: { head: 'stripedBeanie' }, crowned: true };
  assert.equal(waitingCreature({ creatures: [own] }), null, 'nobody is signed in');
  assert.equal(waitingCreature({ you: { ...you, hasAgent: false }, creatures: [own] }), null, 'no agent is connected');
  assert.equal(waitingCreature({ you, creatures: [{ ...own, script: { kind: 'work' } }] }), null, 'the agent is drawn in the office');
  assert.deepEqual(waitingCreature({ you, creatures: [{ ...own, script: null }] }), { ...CORAL, equippedBySlot: own.equippedBySlot, crowned: true });
  assert.deepEqual(waitingCreature({ you, creatures: [] }), CORAL, 'an agent that never took a turn');
});

test('MomentAt_SameIdAndClock_IsTheSameMomentAndLeavesPausesBetweenThem', () => {
  const seen = new Set();
  let calm = 0;
  for (let t = 1e9; t < 1e9 + 600; t += 0.5) {
    const moment = momentAt('p', 'code', t);
    assert.deepEqual(momentAt('p', 'code', t), moment);
    if (moment) { seen.add(moment.name); assert.ok(moment.progress >= 0 && moment.progress < 1); } else calm++;
  }
  assert.ok(seen.has('stretch') && seen.size >= 5, [...seen].join());
  assert.ok(calm > 600, `${calm} of 1200 instants without a moment`);
  assert.equal(momentAt('p', 'sink', 1e9), null);
});

test('Animate_EveryFamilyAtWork_PlaysItsMoments', () => {
  for (const family of FAMILIES) {
    const figure = creatureFigure({ agentId: 'p', equippedBySlot: {}, crowned: false, model: { family, species: VARIANTS[family][0] } });
    let raised = 0;
    // Hands over the head: only a stretch or a cheer does that at a desk.
    for (let t = 0; t < 600; t += 1 / 12) {
      animate(figure, { seconds: 1e9 + t, isMoving: false, dt: 1 / 12, activity: 'code' });
      raised = Math.min(raised, figure.userData.arms[0].rotation.x);
    }
    assert.ok(raised < -2.6, `${family}: arms at ${raised}`);
  }
});
