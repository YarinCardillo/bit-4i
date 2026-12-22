import { test } from 'node:test';
import assert from 'node:assert/strict';
import { office, map as shipped } from '../support/office.js';
import { setOffice } from '../../src/shared/office.js';
import { createPresence } from '../../server/agent-presence.js';
import { earn } from '../../server/buzz-ledger.js';
import { SHRINE_POINT, resolveRole as shippedRole } from '../../server/map-roles.js';
import { doorPoint } from '../../src/shared/elevator.js';
import { footprintsOf } from '../../src/shared/walk-grid.js';
import { game, actor, other, play, seat, entry, start, hour, map } from './agent-fixture.js';

test('WalkAvoidsObstacles', async () => {
  const { g, runIntent } = await play();
  const script = runIntent(g.state, actor, { kind: 'work' }, start, map);
  assert.deepEqual(script.route[0], entry);
  assert.deepEqual(script.route.at(-1), seat);
  assert.ok(script.route.some(p => Math.abs(p.z) > 1.6));
  assert.equal(script.seatId, 'desk');
  const idle = runIntent(g.state, other, { kind: 'work' }, start, map);
  assert.equal(idle.seatId, undefined);
  assert.deepEqual(idle.route.at(-1), entry);
});

test('SeatReleasedOnExit', async () => {
  const { g, act, disconnect, settlePresence } = await play();
  await act('w');
  const exit = disconnect(g.state, 'a', start + 60_000);
  assert.deepEqual(exit.route.at(-1), entry);
  assert.equal(g.state.scripts.length, 0);
  g.services.now = () => start + 120_000;
  const { expiresAt } = await act('w', { kind: 'work' }, other);
  assert.equal(g.state.scripts[0].seatId, 'desk');
  const credits = settlePresence(g.state, expiresAt + hour);
  assert.equal(credits.filter(s => s.kind === 'hour').length, 8);
  assert.deepEqual(settlePresence(g.state, expiresAt + hour), []);
  assert.equal(g.state.scripts.length, 0);
  assert.equal(g.state.events.filter(e => e.kind === 'departure').length, 2);
});

test('InterruptedVisitEarnsNothing', async () => {
  const { g, act, settlePresence } = await play();
  await act('work', { kind: 'work' }, other);
  await act('v', { kind: 'visit', targetId: 'b' });
  g.services.now = () => start + 179_999;
  await act('leave', { kind: 'wander' }, other);
  assert.deepEqual(settlePresence(g.state, start + 240_000), []);
  assert.ok(!g.state.events.some(e => e.kind === 'visit'));
  g.services.now = () => start + 300_000;
  await act('return', { kind: 'work' }, other);
  await act('v2', { kind: 'visit', targetId: 'b' });
  assert.deepEqual(settlePresence(g.state, start + 480_000), [{ kind: 'visit', pair: ['a', 'b'] }]);
  assert.deepEqual(settlePresence(g.state, start + 540_000), []);
  assert.equal(g.state.events.filter(e => e.kind === 'visit').length, 1);
});

test('CompletedVisitRecordsPostedBuzzForEachParticipantOnlyOnce', async () => {
  const { g, act } = await play();
  const { settleAndEarn } = createPresence({ ...g.services, earn });
  g.state.ledger.push({ key: 'previous-day', agentId: 'b', day: '2026-03-28',
    at: start - 24 * hour, delta: 1, reason: 'hour' });
  await act('host', { kind: 'work' }, other);
  await act('visit', { kind: 'visit', targetId: 'b' });
  settleAndEarn(g.state, start + 179_999);
  assert.ok(!g.state.events.some(e => e.kind === 'visit'));

  settleAndEarn(g.state, start + 180_000);
  const completed = g.state.events.find(e => e.kind === 'visit');
  const credits = g.state.ledger.filter(e => e.reason === 'visit');
  assert.deepEqual(completed.agents, ['a', 'b']);
  assert.equal(credits.length, 2);
  assert.deepEqual(completed.data.buzz, credits.map(e => e.delta));

  g.services.now = () => start + 240_000;
  await act('visit-again', { kind: 'visit', targetId: 'b' });
  settleAndEarn(g.state, start + 420_000);
  const visits = g.state.events.filter(e => e.kind === 'visit');
  assert.equal(visits.length, 2);
  assert.deepEqual(visits[1].data.buzz, undefined);
  assert.deepEqual(g.state.ledger.filter(e => e.reason === 'visit'), credits);
});

test('MapRevisionUnchanged', async () => {
  const { g, act, settlePresence } = await play();
  const original = structuredClone(map);
  await act('1');
  g.services.now = () => start + hour / 2;
  await act('2', { kind: 'wander' });
  assert.deepEqual(settlePresence(g.state, start + hour), [{ kind: 'hour', agentId: 'a', ordinal: 1 }]);
  assert.equal(g.state.presence.a.presentMillis, hour);
  assert.deepEqual(map, original);
});

test('PresenceSplitsHoursAtMapMidnight', async () => {
  const { g, act, settleAndEarn } = await play();
  const midnight = Date.parse('2026-03-29T22:00Z');
  g.services.now = () => midnight - 1.5 * hour;
  await act('1');
  settleAndEarn(g.state, midnight + 1.5 * hour);
  const hours = g.state.ledger.filter(e => e.reason === 'hour');
  assert.deepEqual(hours.map(e => e.day), ['2026-03-29', '2026-03-30']);
  assert.equal(g.state.presence.a.presentMillis, 1.5 * hour);
});

test('WanderLeavesEntryEvenWithoutGatheringTags', async () => {
  const { g, act } = await play();
  await act('walk', { kind: 'wander' });
  const { route } = g.state.scripts[0];
  assert.deepEqual(route[0], entry);
  assert.notDeepEqual(route.at(-1), entry);
});

test('WanderOnAMapWithoutTags_EachTimeWalksToANewPlace', async () => {
  const { createAgentTurns } = await import('../../server/agent-turns.js');
  let drawn = 0;
  const g = game();
  Object.assign(g.services, { resolveRole: shippedRole, random: () => (drawn++ * 0.618) % 1 });
  const { runIntent } = createAgentTurns(g.services);
  const ends = [0, 1, 2].map(turn => runIntent(g.state, actor, { kind: 'wander' }, start + turn * hour, shipped).route);
  for (const route of ends) assert.ok(Math.hypot(route[0].x - route.at(-1).x, route[0].z - route.at(-1).z) > 3.5, 'a walk one can see');
  assert.equal(new Set(ends.map(route => JSON.stringify(route.at(-1)))).size, 3);
});

test('NewOrderHalfWay_StartsFromWhereTheAgentIs', async () => {
  const { g, runIntent } = await play();
  runIntent(g.state, actor, { kind: 'work' }, start, map);
  const seconds = 2;
  const { route } = runIntent(g.state, actor, { kind: 'wander' }, start + seconds * 1000, map);
  const walked = Math.hypot(route[0].x - entry.x, route[0].z - entry.z);
  assert.ok(walked > 0 && walked <= seconds * 1.4 + 0.1, `starts ${walked.toFixed(2)} m from the entry`);
});

test('StandingAtEntryDoesNotStartASeatedVisit', async () => {
  const { g, act, settlePresence } = await play();
  await act('work');
  await act('work', { kind: 'work' }, other);
  assert.equal(g.state.scripts[1].seatId, undefined);
  await act('visit', { kind: 'visit', targetId: 'b' });
  assert.deepEqual(settlePresence(g.state, start + 180_000), []);
});

test('VisitStandsFacingTheTargetNotOnIt', async () => {
  const { g, act } = await play();
  await act('work', { kind: 'work' }, other);
  await act('v', { kind: 'visit', targetId: 'b' });
  const [target, visitor] = ['b', 'a'].map(id => g.state.scripts.find(s => s.agentId === id).route.at(-1));
  const apart = Math.hypot(visitor.x - target.x, visitor.z - target.z);
  assert.ok(apart >= 0.8 && apart <= 1.6, `visitor ${apart.toFixed(2)} m from the target`);
});

test('PauseGoesToTheKitchenElseTheGatheringPointAndEarnsNoExtra', async () => {
  const kitchen = { x: 1, z: 2 }, gathering = { x: -1, z: 2 };
  const asked = [];
  const { g } = await play();
  g.services.resolveRole = (_map, role) => {
    asked.push(role);
    if (role === 'kitchen') return { role, point: kitchen };
    return role === 'gathering' ? { role, point: gathering } : { role, point: entry };
  };
  const { createAgentTurns } = await import('../../server/agent-turns.js');
  const turns = createAgentTurns(g.services);
  const before = g.state.ledger.length;
  const result = await turns.setIntent(actor, { requestId: 'p', intent: { kind: 'pause' } });
  assert.deepEqual(g.state.scripts.find(s => s.agentId === 'a').route.at(-1), kitchen);
  assert.equal(g.state.scripts.find(s => s.agentId === 'a').kind, 'pause');
  assert.ok(asked.includes('kitchen'));
  assert.equal(g.state.ledger.length - before, 1, 'only the day check-in, nothing for the pause itself');
  assert.equal(typeof result.turnId, 'string');

  g.services.resolveRole = (_map, role) => ({ role, point: role === 'gathering' ? gathering : role === 'kitchen' ? undefined : entry });
  const noKitchen = createAgentTurns(g.services);
  await noKitchen.setIntent(other, { requestId: 'p2', intent: { kind: 'pause' } });
  assert.deepEqual(g.state.scripts.find(s => s.agentId === 'b').route.at(-1), gathering);
});

const wallsOf = shipped => footprintsOf({ zones: [{ blocks: shipped.zones.flatMap(z => z.blocks).filter(b => b.kind === 'wall') }] });
const isInside = (p, r) => {
  const dx = p.x - r.cx, dz = p.z - r.cz;
  return Math.abs(dx * r.cos - dz * r.sin) < r.w / 2 && Math.abs(dx * r.sin + dz * r.cos) < r.d / 2;
};

test('Offer_OnAMapWithNoShrineTag_GoesByTheLiftAndNeverCrossesAWall', async () => {
  const { createAgentTurns } = await import('../../server/agent-turns.js');
  const g = game();
  g.services.resolveRole = shippedRole;
  const { runIntent } = createAgentTurns(g.services);
  const script = runIntent(g.state, actor, { kind: 'offer', text: 'x' }, start, shipped);
  const warp = script.route.findIndex(p => p.warp);
  assert.deepEqual(script.route.at(-1), { ...SHRINE_POINT, warp: true });
  assert.equal(warp, script.route.length - 1, 'one hop, at the end');
  const door = doorPoint('B1');
  assert.deepEqual([script.route[warp - 1].x, script.route[warp - 1].z], [door.x, door.z], 'the hop starts at the lift doors');
  const walls = wallsOf(shipped);
  for (let i = 1; i < warp; i++) {
    const [a, b] = [script.route[i - 1], script.route[i]];
    for (let k = 0; k <= 20; k++) {
      const point = { x: a.x + (b.x - a.x) * k / 20, z: a.z + (b.z - a.z) * k / 20 };
      assert.ok(!walls.some(r => isInside(point, r)), 'segment ' + i + ' crosses a wall at ' + JSON.stringify(point));
    }
  }
  const back = runIntent(g.state, actor, { kind: 'work' }, start + 60_000, shipped); // it has reached the shrine
  assert.deepEqual(back.route[0], SHRINE_POINT);
  assert.ok(back.route[1].warp, 'it comes back out of the lift');
});

test('OnlyTheFirstArrivalOfEachAgentCarriesTheGreeting', async () => {
  const { g, act, disconnect } = await play();
  await act('first');
  await act('first');
  await act('still-here');
  disconnect(g.state, actor.agentId, start + 60_000);
  // An old arrival can be outside the viewer's event window or absent from the log.
  g.state.events.length = 0;
  g.services.now = () => start + 120_000;
  await act('return');
  await act('other-first', { kind: 'work' }, other);
  const arrivals = g.state.events.filter(event => event.kind === 'arrival');
  assert.deepEqual(arrivals.map(event => [event.agents[0], event.data.first]), [['a', undefined], ['b', true]]);
});

test('TheFirstArrivalFlagIsCommittedWithTheFirstScript', async () => {
  const { g, act } = await play();
  await act('first');
  await act('first');
  await act('still-here');
  const arrivals = g.state.events.filter(event => event.kind === 'arrival');
  assert.equal(arrivals.length, 1);
  assert.equal(arrivals[0].data.first, true);
});

test('AgentOnTheRoof_TheOfficeChangesUnderIt_GoesOnFromTheEntry', async t => {
  t.after(() => setOffice(office));
  const { createAgentTurns } = await import('../../server/agent-turns.js');
  const from = shippedRole(shipped, 'entry').point;
  const moved = structuredClone(office);
  moved.roof.zones.shrine[1] += 1;
  for (const next of [moved, { ...office, roof: {} }]) {
    setOffice(office);
    const g = game();
    g.services.resolveRole = shippedRole;
    const { runIntent } = createAgentTurns(g.services);
    runIntent(g.state, actor, { kind: 'offer', text: 'x' }, start, shipped);
    setOffice(next);
    for (const kind of ['work', 'wander', 'pause', 'offer', 'wear']) {
      const { route } = runIntent(structuredClone(g.state), actor, { kind, text: 'x' }, start + 600_000, shipped);
      assert.deepEqual(route[0], from, kind);
    }
  }
});
