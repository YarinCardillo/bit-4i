import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FAMILIES, VARIANTS } from '../../src/shared/agent-look.js';
import { gaitOf } from '../../src/shared/agent-gait.js';
import { HABITS, MOODS, MOOD_OF, TEMPERS, habitOf, temperOf } from '../../src/shared/agent-temper.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {}, clearRect() {}, save() {}, restore() {}, translate() {} }) }) };
const { creatureFigure } = await import('../../src/viewer/game-creatures.js');
const { applyPose } = await import('../../src/viewer/agent-poses.js');

const IDS = Array.from({ length: 60 }, (_, i) => `agent-${i}`);
const FRAME_SECONDS = 1 / 12;

function run(figure, state, seconds, { walk } = {}) {
  const agent = figure.userData.agent, gait = gaitOf({ id: 'a', look: { species: agent.species } }).walk;
  const rest = agent.torso.position.y; // as built, standing
  const seen = { yaw: 0, scaleMax: 1, scaleMin: 1, lean: 0, lift: 0, exprs: new Set(), arms: 0 };
  for (let frame = 0; frame * FRAME_SECONDS < seconds; frame++) {
    const time = frame * FRAME_SECONDS;
    applyPose(agent, {}, { gait, cycle: walk ? (time * 2) % 1 : 0, lookYaw: null, dt: FRAME_SECONDS, time, ...state, moment: state.moment ? { ...state.moment, progress: time / state.moment.seconds } : null });
    seen.yaw = Math.max(seen.yaw, Math.abs(agent.spin.rotation.y));
    seen.scaleMax = Math.max(seen.scaleMax, agent.torso.scale.y);
    seen.scaleMin = Math.min(seen.scaleMin, agent.torso.scale.y);
    seen.lean = Math.max(seen.lean, agent.torso.rotation.x);
    seen.lift = Math.min(seen.lift, state.isSeated ? 0 : agent.torso.position.y - rest);
    seen.arms = Math.max(seen.arms, -agent.arms[0].rotation.x);
    seen.exprs.add(agent.face.expr);
  }
  return seen;
}
const figureOf = (family, species, id) => creatureFigure({ agentId: id, equippedBySlot: {}, crowned: false, model: { family, species } });
const idWith = (key, value) => IDS.find(id => (key === 'habit' ? habitOf(id) : temperOf(id)) === value);

test('Temper_SameIdSameTemper_AllSixAppear', () => {
  for (const id of IDS) assert.equal(temperOf(id), temperOf(id));
  assert.deepEqual([...new Set(IDS.map(temperOf))].sort(), Object.keys(TEMPERS).sort());
  assert.deepEqual([...new Set(IDS.map(habitOf))].sort(), [...HABITS].sort());
  for (const family of FAMILIES) assert.equal(figureOf(family, VARIANTS[family][0], 'agent-7').userData.agent.temper, temperOf('agent-7'));
});

test('Moods_EveryActivityHasOneAndTheSpringsRetune', () => {
  for (const mood of Object.values(MOOD_OF)) assert.ok(MOODS[mood], mood);
  const figure = figureOf('lumi', 'pearl', 'agent-1'), seated = { isSeated: true, isMoving: false, activity: 'code' };
  run(figure, seated, 1);
  assert.equal(figure.userData.agent.springs.mood, 'work');
  run(figure, { ...seated, activity: 'sleep' }, 1);
  assert.equal(figure.userData.agent.springs.mood, 'sleep');
});

for (const family of FAMILIES) for (const species of VARIANTS[family]) {
  test(`Animations_${family}${species}_EveryOneCanBeReached`, () => {
    const standing = { isSeated: false, isMoving: false }, seated = { isSeated: true, isMoving: false };
    const still = run(figureOf(family, species, 'agent-0'), { ...standing, activity: 'idle' }, 3);
    // The chair turn: a spinner waiting at its desk turns right round.
    assert.ok(run(figureOf(family, species, idWith('habit', 'spin')), { ...seated, activity: 'idle' }, 20).yaw > Math.PI, 'a chair turn');
    // Working leans towards the screen, with the glyph or dot eyes.
    const working = run(figureOf(family, species, idWith('habit', 'lean')), { ...seated, activity: 'code' }, 6);
    assert.ok(working.lean > still.lean + 0.1 && working.exprs.has('work'), 'a lean at work');
    // A reward: a crouch then the stretch (arms high, eyes closed) of a stretcher, a cheer for the rest.
    const stretcher = run(figureOf(family, species, idWith('habit', 'stretch')), { ...standing, activity: 'reward' }, 3);
    assert.ok(stretcher.lift < -0.05 && stretcher.arms > 2.5 && stretcher.exprs.has('closed') && stretcher.exprs.has('arc'), 'a crouch, then a big stretch');
    const cheerer = run(figureOf(family, species, idWith('habit', null)), { ...standing, activity: 'reward' }, 3);
    assert.ok(cheerer.arms > 2.5 && cheerer.lift < -0.05 && cheerer.exprs.has('arc'), 'a crouch, then a cheer');
    // Falling asleep: slumped, closed eyes, breathing; one who stands sinks.
    const asleep = run(figureOf(family, species, 'agent-0'), { ...seated, activity: 'sleep' }, 6);
    assert.ok(asleep.lean > 0.4 && asleep.exprs.has('closed') && asleep.scaleMax > 1 && asleep.scaleMin < 1, 'asleep: slumped, shut eyes, breathing');
    assert.ok(run(figureOf(family, species, 'agent-0'), { ...standing, activity: 'sink' }, 6).exprs.has('closed'), 'a standing agent sinks');
    // A hop squashes and stretches the body.
    const hopper = run(figureOf(family, species, 'agent-0'), { ...standing, activity: 'reward' }, 3);
    assert.ok(hopper.scaleMax > 1.005 || hopper.scaleMin < 0.995, 'squash and stretch');
  });
}

test('Glide_HoneyAndRose_LeanIntoTheirWalk', () => {
  const walk = look => run(figureOf('macchinette', look, 'agent-0'), { activity: 'walk', isMoving: true, isSeated: false }, 3, { walk: true }).lean;
  assert.ok(walk('honey') > walk('sky') + 0.05 && walk('rose') > walk('coral') + 0.05);
});
