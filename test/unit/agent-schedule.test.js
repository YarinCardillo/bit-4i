import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentSchedule, readingSeconds } from '../../src/shared/agent-schedule.js';

const AGENTS = [{ id: 'a', job: 'code' }, { id: 'b', job: 'calls' }, { id: 'c', job: 'clients' }];
const SEATS = [{ id: 'desk-1', use: 'code' }, { id: 'desk-2', use: 'code' }, { id: 'table-1', use: 'clients' }];

/** A schedule on a hand-cranked clock; every walk takes two seconds unless the test holds it. */
function village({ agents = AGENTS, seats = SEATS, seed = 1 } = {}) {
  let now = 0, state = seed;
  const tasks = [], events = [], walks = new Map(), held = new Set();
  const random = () => { state = (state * 16807) % 2147483647; return state / 2147483647; };
  const schedule = createAgentSchedule({
    random,
    onTask(id, { kind, seatId, meeting, request }) { tasks.push({ id, kind, seatId, isOrder: Boolean(request), meeting }); walks.set(id, now + 2); },
    onEvent: event => events.push({ ...event, at: now })
  });
  schedule.setSeats(seats);
  schedule.setAgents(agents);
  async function run(seconds, check = () => {}) {
    for (const end = now + seconds; now < end;) {
      now += 0.5;
      schedule.advance(now);
      for (const [id, at] of walks) if (now >= at && !held.has(id)) { walks.delete(id); schedule.arrived(id); }
      check();
      for (let i = 0; i < 5; i++) await null; // let whoever awaits a line go on
    }
  }
  return { schedule, tasks, events, held, run, kindsOf: id => tasks.filter(task => task.id === id).map(({ kind }) => kind) };
}

test('nobody sleeps: each agent always has a task and never repeats the last one', async () => {
  const { schedule, run, kindsOf } = village();
  await run(1200, () => { for (const { id } of AGENTS) assert.ok(schedule.taskOf(id)); });
  for (const { id, job } of AGENTS) {
    const kinds = kindsOf(id);
    assert.ok(kinds.length > 15, id);
    kinds.forEach((kind, i) => { if (i && kind !== 'idle') assert.notEqual(kind, kinds[i - 1], id); });
    assert.ok(new Set(kinds).size >= 3, `${id} has variety`);
    assert.ok(kinds.filter(kind => kind === job).length >= kinds.length / 3, `${id} mostly does its job`);
  }
});

test('a seat holds one agent at a time, and without a free seat an agent stands', async () => {
  const agents = ['a', 'b', 'c', 'd'].map(id => ({ id, job: 'code' }));
  const { schedule, tasks, run } = village({ agents, seats: [{ id: 'only', use: 'code' }] });
  await run(600, () => {
    const taken = agents.map(({ id }) => schedule.taskOf(id).seatId).filter(Boolean);
    assert.equal(new Set(taken).size, taken.length);
  });
  assert.ok(tasks.some(({ kind }) => kind === 'code') && tasks.some(({ kind }) => kind === 'idle'));
});

test('a line waits until both are there, and both stay for every line', async () => {
  const { schedule, events, held, run } = village();
  held.add('b');
  let isSaid = false;
  const meeting = schedule.meet('a', 'b');
  await run(1);
  const { say, end } = await meeting;
  say('a', 'hello').then(shown => { isSaid = shown; });
  say('b', 'hi');
  end();
  await run(20);
  assert.deepEqual(events, []);
  assert.equal(schedule.stateOf('a').activity, 'listen');
  held.clear();
  await run(1);
  assert.deepEqual(schedule.stateOf('a'), { activity: 'talk', partnerId: 'b', text: 'hello' });
  assert.deepEqual(schedule.stateOf('b'), { activity: 'listen', partnerId: 'a', text: null });
  await run(20);
  assert.ok(isSaid);
  assert.deepEqual(events.map(({ type }) => type), ['meetstart', 'line', 'line', 'meetend']);
  assert.ok(events[2].at - events[1].at >= 4.5 && events[3].at - events[2].at >= 4.5);
  assert.equal(await (await meeting).say('a', 'too late'), false);
});

test('A meets B while B meets A, and a ring of three: every meeting completes in turn', async () => {
  const { schedule, events, run } = village();
  for (const [a, b] of [['a', 'b'], ['b', 'a'], ['b', 'c'], ['c', 'a']]) {
    schedule.meet(a, b).then(async meeting => { await meeting.say(a, 'one'); await meeting.say(b, 'two'); meeting.end(); });
  }
  await run(120);
  const started = events.filter(({ type }) => type === 'meetstart').map(({ aId, bId }) => aId + bId);
  assert.deepEqual(started, ['ab', 'ba', 'bc', 'ca']);
  assert.equal(events.filter(({ type }) => type === 'meetend').length, 4);
  assert.equal(events.filter(({ type }) => type === 'line').length, 8);
});

test('after a meeting each goes on to something other than before it', async () => {
  for (let seed = 1; seed <= 20; seed++) {
    const { schedule, run, kindsOf } = village({ seed });
    await run(5);
    const before = { a: kindsOf('a').at(-1), b: kindsOf('b').at(-1) };
    schedule.meet('a', 'b').then(meeting => meeting.end());
    await run(4);
    for (const id of ['a', 'b']) {
      const kinds = kindsOf(id);
      assert.notEqual(kinds[kinds.lastIndexOf('meet') + 1], undefined);
      assert.notEqual(kinds[kinds.lastIndexOf('meet') + 1], before[id]);
    }
  }
});

test('a silent meeting ends by itself after a minute', async () => {
  const { schedule, events, run } = village();
  schedule.meet('a', 'b');
  await run(80);
  const [start, end] = events;
  assert.equal(end.type, 'meetend');
  assert.ok(end.at - start.at >= 60 && end.at - start.at < 62);
});

test('an order waits for the conversation, then comes before any other work or meeting', async () => {
  const { schedule, tasks, run } = village();
  const meeting = schedule.meet('a', 'b');
  await run(4);
  let isFed = false;
  schedule.meet('a', 'c').then(next => next.end());
  schedule.order('a', 'eat').then(() => { isFed = true; });
  await run(10);
  assert.equal(schedule.taskOf('a').kind, 'meet');
  (await meeting).end();
  await run(60);
  const own = tasks.filter(({ id }) => id === 'a').map(({ kind }) => kind);
  assert.deepEqual(own.slice(own.indexOf('meet'), own.indexOf('meet') + 3), ['meet', 'eat', 'meet']);
  assert.ok(isFed && own.length > own.lastIndexOf('meet') + 1, 'it went back to work by itself');
});

test('an order interrupts scripted work, and work sends the agent to its job', async () => {
  const { schedule, run, kindsOf } = village();
  await run(4);
  let isBack = false;
  schedule.order('b', 'work').then(() => { isBack = true; });
  await run(3);
  assert.equal(kindsOf('b').at(-1), 'calls');
  assert.ok(isBack);
  await assert.rejects(schedule.order('b', 'dance'));
  await assert.rejects(schedule.order('b', 'eat', { pace: 'fly' }));
  await assert.rejects(schedule.order('nobody', 'eat'));
  await assert.rejects(schedule.meet('a', 'a'));
});

test('an announcement is made from the seat and stays up for its reading time', async () => {
  const { schedule, events, run } = village({ agents: [{ id: 'a', job: 'code' }] });
  await run(300, () => {});
  while (schedule.taskOf('a').seatId === null) await run(1);
  const { seatId } = schedule.taskOf('a');
  const words = Array(30).fill('word').join(' ');
  schedule.announce('a', words);
  await run(0.5);
  assert.deepEqual(events.at(-1).text, words);
  assert.equal(schedule.taskOf('a').seatId, seatId);
  await run(8);
  assert.equal(schedule.stateOf('a').text, words);
  await run(6);
  assert.equal(schedule.stateOf('a').text, null);
  assert.equal(readingSeconds('hi'), 4.5);
});

test('whoever leaves ends its meeting and nothing stays pending; a lost seat is left', async () => {
  const { schedule, events, run } = village();
  const { say } = await Promise.all([schedule.meet('a', 'b'), run(4)]).then(([meeting]) => meeting);
  const waiting = schedule.meet('b', 'c');
  const line = say('a', 'bye');
  await run(1);
  schedule.setAgents(AGENTS.filter(({ id }) => id !== 'b'));
  assert.equal(await line, false);
  await assert.rejects(waiting);
  assert.equal(events.at(-1).type, 'meetend');
  schedule.setSeats([]);
  await run(1);
  for (const id of ['a', 'c']) assert.equal(schedule.taskOf(id).seatId, null);
});

test('an announcement on the way to a seat is made standing, and frees the seat', async () => {
  const { schedule, held, run } = village({ agents: [{ id: 'a', job: 'code' }] });
  held.add('a');
  for (let i = 0; i < 400 && !schedule.taskOf('a')?.seatId; i++) {
    if (schedule.taskOf('a')) schedule.arrived('a');
    await run(1);
  }
  assert.ok(schedule.taskOf('a').seatId && !schedule.taskOf('a').isThere);
  schedule.announce('a', 'Hello');
  await run(0.5);
  assert.equal(schedule.taskOf('a').kind, 'announce');
  assert.equal(schedule.taskOf('a').seatId, null);
});

test('whoever listens to the end of a meeting finds the new agents already there', async () => {
  const seen = [];
  const schedule = createAgentSchedule({
    onTask: id => schedule.arrived(id),
    onEvent: ({ type }) => { if (type === 'meetend') seen.push(schedule.stateOf('new').activity); }
  });
  schedule.setAgents(AGENTS);
  schedule.meet('a', 'b');
  schedule.advance(1);
  schedule.advance(2);
  schedule.setAgents([{ id: 'b', job: 'calls' }, { id: 'new', job: 'code' }]);
  assert.deepEqual(seen, ['idle']);
});
