import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gaitOf } from '../../src/shared/agent-gait.js';
import { MOMENTS } from '../../src/shared/agent-moments.js';
import { createAgentSchedule } from '../../src/shared/agent-schedule.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { createGermoglio } = await import('../../src/scene/germoglio.js');
const { addProps, applyPose } = await import('../../src/viewer/agent-poses.js');

const AGENTS = ['a', 'b', 'c', 'd'].map((id, i) => ({ id, job: ['code', 'calls', 'clients', 'code'][i] }));
const SEATS = [...'12345678'].map(id => ({ id, use: Number(id) % 2 ? 'code' : 'clients' }));

/** Everybody arrives at once; returns what each was doing at every half second. */
function watch(seconds, { agents = AGENTS, during = () => {} } = {}) {
  let state = 7;
  const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
  const schedule = createAgentSchedule({ random, onTask: id => schedule.arrived(id) });
  schedule.setSeats(SEATS);
  schedule.setAgents(agents);
  const seen = [];
  for (let now = 0.5; now <= seconds; now += 0.5) {
    schedule.advance(now);
    during(schedule, now);
    seen.push(agents.map(({ id }) => ({ id, ...schedule.stateOf(id), moment: schedule.momentOf(id)?.name ?? null })));
  }
  return seen;
}

const FROM_OUTSIDE = ['wave', 'dance'];

test('moments are the same on every run, suit the activity and never take more than half of the agents', () => {
  const seen = watch(900);
  assert.deepEqual(seen, watch(900));
  const played = new Set();
  for (const everyone of seen) {
    const inMoment = everyone.filter(({ moment }) => moment);
    assert.ok(inMoment.length <= 2);
    for (const { activity, moment } of inMoment) {
      assert.ok(MOMENTS[activity].some(({ name }) => name === moment), `${activity}: ${moment}`);
      played.add(`${activity}:${moment}`);
    }
  }
  for (const activity of ['code', 'calls', 'clients']) {
    for (const { name } of MOMENTS[activity]) assert.ok(played.has(`${activity}:${name}`), `${activity}: ${name}`);
  }
});

test('a call starts by dialling and ends well or badly', () => {
  const own = watch(400, { agents: [{ id: 'solo', job: 'calls' }] }).map(([agent]) => agent);
  const first = own.findIndex(({ activity }) => activity === 'calls');
  const after = own.findIndex(({ activity }, i) => i > first && activity !== 'calls');
  assert.equal(own[first].moment, 'phone');
  assert.ok(own.slice(first, after).slice(-5).some(({ moment }) => ['joy', 'slump'].includes(moment)));
});

test('the order of the moments does not depend on the frame rate', () => {
  const playedAt = fps => {
    const schedule = createAgentSchedule({ random: () => 0.5, onTask: id => schedule.arrived(id) });
    schedule.setSeats(SEATS);
    schedule.setAgents([{ id: 'solo', job: 'code' }]);
    const names = [];
    let last = null;
    for (let frame = 1; frame <= 300 * fps; frame++) {
      schedule.advance(frame / fps);
      const name = schedule.momentOf('solo')?.name ?? null;
      if (name && name !== last) names.push(name);
      last = name;
    }
    return names.slice(0, 20);
  };
  assert.equal(playedAt(30).length, 20);
  assert.deepEqual(playedAt(120), playedAt(30));
});

test('a conversation has no moments, and neither has whoever announces', () => {
  const seen = watch(120, { during(schedule, now) {
    if (now === 5) schedule.meet('a', 'b').then(() => {});
    if (now === 10) schedule.announce('c', 'Hello everybody');
  } });
  const talking = seen.flat().filter(({ activity }) => activity === 'listen' || activity === 'talk');
  assert.ok(talking.length > 20);
  for (const { moment } of talking) assert.equal(moment, null);
});

test('a passer gets a wave only now and then, and good news makes somebody dance', () => {
  let waves = 0;
  // Nobody dances when half of them are already in a moment, so the news comes more than once.
  const seen = watch(100, { during(schedule, now) {
    if (schedule.greet('a')) waves++;
    if (now % 20 === 0) schedule.announce('b', 'We shipped', { isGoodNews: true });
  } });
  assert.ok(waves >= 1 && waves <= 4, String(waves));
  assert.ok(seen.flat().some(({ moment }) => moment === 'dance'));
});

test('every moment has a pose, seated and standing, that leaves from the base pose and returns to it', () => {
  const look = { species: 'cat', colour: '#ff7a66', accessory: 'none' };
  const figure = createGermoglio(look), props = addProps(figure), gait = gaitOf({ id: 'a', look }).walk;
  const pose = (activity, isSeated, moment) => {
    applyPose(figure, props, { activity, time: 0, cycle: 0, gait, isMoving: false, isSeated, lookYaw: null, moment });
    return [figure.torso, figure.head, ...figure.arms, ...figure.legs].flatMap(({ position, rotation }) => [...position.toArray(), rotation.x, rotation.y, rotation.z]);
  };
  const outside = MOMENTS.idle.filter(({ name }) => FROM_OUTSIDE.includes(name));
  for (const [activity, moments] of Object.entries(MOMENTS)) {
    for (const { name, seconds } of [...moments, ...outside]) {
      for (const isSeated of [true, false]) {
        const base = pose(activity, isSeated, null);
        assert.ok(seconds >= 1.5 && seconds <= 4);
        pose(activity, isSeated, { name, seconds, progress: 0.5 }).forEach(value => assert.ok(Number.isFinite(value), name));
        assert.notDeepEqual(pose(activity, isSeated, { name, seconds, progress: 0.4 }), base, name);
        for (const progress of [0, 1]) {
          pose(activity, isSeated, { name, seconds, progress }).forEach((value, i) => assert.ok(Math.abs(value - base[i]) < 1e-9, name));
        }
      }
    }
  }
});
