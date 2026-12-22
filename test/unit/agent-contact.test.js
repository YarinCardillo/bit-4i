import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map } from '../support/office.js';
import { createGameRuntime } from '../../server/game-runtime.js';
import { createPresence } from '../../server/agent-presence.js';
import { earn } from '../../server/buzz-ledger.js';
import { resolveRole } from '../../server/map-roles.js';
import { agentSeatsOf, placesOf, workersOf } from '../../src/shared/office-workers.js';
import { connector, play, actor, other, entry, seat, start, hour } from './agent-fixture.js';

const MINUTES = 60_000;
const quiet = (g, calls = {}) => {
  assert.deepEqual(g.state.ledger, []);
  assert.deepEqual(g.state.turns, []);
  assert.deepEqual(g.state.calls ?? {}, calls);
};

test('Contact_AgentNotInOffice_EntersByTheElevatorWithoutEconomy', async () => {
  const { g, contact } = await play();
  contact(g.state, actor, start);
  const [script] = g.state.scripts;
  assert.equal(script.agentId, 'a');
  assert.equal(script.idle, true);
  assert.deepEqual(script.route[0], entry);
  assert.equal(g.state.events.filter(e => e.kind === 'arrival').length, 1);
  assert.equal(g.state.agents[0].agentId, 'a');
  quiet(g);
});

test('FirstMcpRequest_EntersAndLaterRequestsWriteNothing', async t => {
  const { g, login, rpc } = await connector(t);
  const { access_token } = await login();
  assert.equal(g.state.scripts.length, 0);
  await rpc(access_token, 'initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '1' } });
  assert.equal(g.state.scripts.length, 1);
  const writes = g.receiptKeys.length;
  await rpc(access_token, 'tools/list');
  await rpc(access_token, 'tools/list');
  assert.equal(g.receiptKeys.length, writes, 'a request inside the refresh window writes no state');
  quiet(g);
});

test('Contact_EightHoursAfterTheLastRequest_AgentLeaves', async () => {
  const { g, contact, settleAndEarn } = await play();
  contact(g.state, actor, start);
  contact(g.state, actor, start + 7 * hour);
  assert.equal(g.state.scripts[0].contactAt, start + 7 * hour);
  settleAndEarn(g.state, start + 8 * hour + MINUTES);
  assert.equal(g.state.scripts.length, 1, 'eight hours after the first contact it is still there');
  settleAndEarn(g.state, start + 15 * hour + MINUTES);
  assert.equal(g.state.scripts.length, 0);
  quiet(g);
});

test('Contact_RefreshedInsideTheWindow_ChangesNothing', async () => {
  const { g, contact } = await play();
  contact(g.state, actor, start);
  const before = JSON.stringify(g.state);
  contact(g.state, actor, start + 2 * MINUTES);
  assert.equal(JSON.stringify(g.state), before);
});

test('IntentScriptEndingAfterRecentContact_StaysAsPresence', async () => {
  const { g, act, contact, settleAndEarn } = await play();
  await act('w');
  contact(g.state, actor, start + 7 * hour);
  settleAndEarn(g.state, start + 9 * hour);
  assert.equal(g.state.scripts.length, 1);
  assert.equal(g.state.scripts[0].idle, true);
  assert.equal(g.state.scripts[0].seatId, undefined);
  assert.equal(g.state.ledger.filter(e => e.reason === 'hour').length, 2);
});

test('LeaveIntent_AgentLeavesForFreeAndUsingAToolBringsItBack', async () => {
  const { g, act, contact, getDigest } = await play();
  contact(g.state, actor, start);
  const result = await act('bye', { kind: 'leave' });
  assert.equal(result.left, true);
  assert.equal(g.state.scripts.length, 0);
  assert.equal(g.state.events.at(-1).kind, 'departure');
  quiet(g, { a: { day: '2026-03-29', intent: 1 } });
  contact(g.state, actor, start + 10 * MINUTES);
  assert.equal(g.state.scripts.length, 0, 'a background request does not undo it');
  assert.equal((await getDigest(actor)).you.inOffice, true);
  assert.equal(g.state.scripts.length, 1);
  assert.equal(g.state.left?.a, undefined);
  await act('bye-again', { kind: 'leave' });
  await act('back', { kind: 'wander' });
  assert.equal(g.state.scripts.length, 1);
});

test('Contact_EightHoursAfterLeaving_AgentEntersAgain', async () => {
  const { g, act, contact } = await play();
  await act('bye', { kind: 'leave' });
  contact(g.state, actor, start + 8 * hour + MINUTES);
  assert.equal(g.state.scripts.length, 1);
});

test('PresentAgentsWithoutAnIntent_StandAwayFromTheEntryPoint', async () => {
  const { g, contact } = await play();
  contact(g.state, actor, start);
  contact(g.state, other, start);
  for (const script of g.state.scripts) {
    const end = script.route.at(-1);
    assert.ok(Math.hypot(end.x - entry.x, end.z - entry.z) > 1, 'away from the entry point');
  }
});

test('AnnounceWithoutIntent_PresenceAloneIsEnough', async () => {
  const { g, act, contact } = await play();
  contact(g.state, actor, start);
  assert.equal((await act('a', { kind: 'announce', text: 'hi' })).announced, true);
});

test('RevokedLastConnection_AgentDepartsAtOnce', async () => {
  const { g, contact } = await play();
  contact(g.state, actor, start);
  const runtime = createGameRuntime({ ...g.services, store: { snapshot: () => structuredClone(g.state),
    transact: async (key, payload, at, change) => { await change(g.state); } },
  createPresence: services => createPresence({ ...services, earn }) });
  await runtime.depart('a');
  assert.equal(g.state.scripts.length, 0);
  assert.equal(g.state.events.at(-1).kind, 'departure');
});

test('Contact_FreeSeat_IdleAgentSitsAtItAndTheNextOneStands', async () => {
  const { g, contact } = await play();
  contact(g.state, actor, start);
  contact(g.state, other, start);
  const [first, second] = g.state.scripts;
  assert.equal(first.seatId, 'desk');
  assert.equal(first.idle, true);
  assert.equal(second.seatId, undefined, 'one agent per seat');
  quiet(g);
});

test('Contact_IdleAgentAtADesk_VisitingItPaysNothing', async () => {
  const { g, act, contact, settleAndEarn } = await play();
  contact(g.state, actor, start);
  await act('v', { kind: 'visit', targetId: actor.agentId }, other);
  assert.equal(g.state.presence.b.seatedWith, undefined);
  settleAndEarn(g.state, start + 5 * MINUTES);
  assert.equal(g.state.events.filter(e => e.kind === 'visit').length, 0);
  assert.equal(g.state.ledger.filter(e => e.reason === 'visit').length, 0);
});

test('Contact_SavedIdleScriptWithoutSeat_SitsAtTheNextContact', async () => {
  const { g, contact } = await play();
  contact(g.state, actor, start);
  const [script] = g.state.scripts;
  delete script.seatId;
  script.route = [entry];
  contact(g.state, actor, start + 6 * MINUTES);
  assert.equal(g.state.scripts[0].seatId, 'desk');
  assert.deepEqual(g.state.scripts[0].route.at(-1), seat);
});

test('SeatWithAChair_RouteEndsOnTheChairAndStandingUpReturnsToTheFloorBesideIt', async () => {
  const { game } = await import('./agent-fixture.js');
  const { createAgentTurns } = await import('../../server/agent-turns.js');
  const g = game();
  const sit = { x: 3.5, z: -0.07, isSeat: true };
  const base = g.services.resolveRole;
  g.services.resolveRole = (...args) => ({ ...base(...args), ...(args[1] === 'seat' && { sit }) });
  const { setIntent, contact, settleAndEarn } = createAgentTurns(g.services);
  await setIntent(actor, { requestId: 'w', intent: { kind: 'work' } });
  assert.deepEqual(g.state.scripts[0].route.slice(-2), [seat, sit]);
  // The work ends after a recent contact: the agent stands up beside the chair, without the seat.
  contact(g.state, actor, start + 7 * hour);
  settleAndEarn(g.state, start + 9 * hour);
  assert.deepEqual(g.state.scripts[0].route, [seat]);
  assert.equal(g.state.scripts[0].seatId, undefined);
});

test('SeatedAgentMovingOn_WalksFromTheChairThroughTheFloorBesideIt', async () => {
  const { game } = await import('./agent-fixture.js');
  const { createAgentTurns } = await import('../../server/agent-turns.js');
  const g = game();
  const sit = { x: 3.5, z: -0.07, isSeat: true };
  const base = g.services.resolveRole;
  g.services.resolveRole = (...args) => ({ ...base(...args), ...(args[1] === 'seat' && { sit }) });
  const { setIntent } = createAgentTurns(g.services);
  await setIntent(actor, { requestId: 'w', intent: { kind: 'work' } });
  const { now } = g.services;
  g.services.now = () => now() + 60_000; // the walk is over
  await setIntent(actor, { requestId: 'x', intent: { kind: 'wander' } });
  const [first, second] = g.state.scripts[0].route;
  assert.deepEqual([first, second], [{ x: 3.5, z: -0.07 }, seat]);
});

// An agent the server had put on a chair that an invented worker sits on now.
const taken = workersOf(map).filter(({ chairId }) => chairId).map(({ chairId }) => placesOf(map).seats.find(seat => seat.chairId === chairId));
const seatedOn = (agentId, seat, more) => ({ agentId, kind: 'wander', idle: true, seatId: seat.chairId, startedAt: start - hour, contactAt: start - hour, expiresAt: start + 7 * hour,
  route: [seat.stand, { x: seat.x, z: seat.z, isSeat: true }], ...more });
const officeWith = (...scripts) => ({ scripts, events: [], seq: 0, checkpoint: start - 1, ledger: [], presence: Object.fromEntries(scripts.map(({ agentId }) =>
  [agentId, { day: '2026-03-29', lastSettledAt: start - 60_000, presentMillis: 0 }])) });
const presenceOn = getMap => createPresence({ instance: { zone: 'Europe/Paris' }, get map() { return getMap(); }, resolveRole, earn: () => [],
  appendEvent: draft => { draft.events.push({}); } });

test('Reseat_TwoAgentsOnWorkersChairs_WalkFromThereToTwoFreeChairsAndLoseNothing', () => {
  const work = seatedOn('b', taken[1], { kind: 'work', idle: undefined, contactAt: start });
  const draft = officeWith(seatedOn('a', taken[0]), work), before = structuredClone(draft);
  presenceOn(() => map).reseat(draft, start);
  const free = agentSeatsOf(map).map(({ chairId }) => chairId), seats = draft.scripts.map(({ seatId }) => seatId);
  assert.ok(seats.every(id => free.includes(id)) && seats[0] !== seats[1], seats.join());
  draft.scripts.forEach((script, i) => {
    const old = before.scripts[i];
    assert.deepEqual(script.route[0], { x: taken[i].x, z: taken[i].z }, 'gets up from the chair it is on');
    assert.ok(script.route.at(-1).isSeat);
    assert.deepEqual({ ...script, route: 0, seatId: 0, startedAt: 0 }, { ...old, route: 0, seatId: 0, startedAt: 0 });
  });
  assert.deepEqual({ ...draft, scripts: 0 }, { ...before, scripts: 0 });
  const settled = structuredClone(draft);
  presenceOn(() => map).reseat(draft, start + 1000);
  assert.deepEqual(draft, settled, 'a good seat is left alone');
});

test('Reseat_NoChairFree_TheAgentStandsWithoutASeat', () => {
  const others = agentSeatsOf(map).map((seat, i) => seatedOn(`o${i}`, seat));
  const draft = officeWith(seatedOn('a', taken[0]), ...others);
  presenceOn(() => map).reseat(draft, start);
  const [script] = draft.scripts;
  assert.equal(draft.scripts.length, others.length + 1);
  assert.equal(script.seatId, undefined);
  assert.ok(!script.route.at(-1).isSeat);
});

test('Contact_AgentOnAWorkersChair_MovesAtOnce', () => {
  const draft = officeWith(seatedOn('a', taken[0], { contactAt: start - 1000 }));
  presenceOn(() => map).contact(draft, { agentId: 'a' }, start);
  assert.ok(agentSeatsOf(map).some(({ chairId }) => chairId === draft.scripts[0].seatId));
});

test('Reseat_AtTheServersStartAndAfterAMapEdit', async () => {
  let current = map, now = start, draft = officeWith(seatedOn('a', taken[0]));
  const { g } = await play(), { advance } = g.services;
  const runtime = createGameRuntime({ ...g.services, advance, now: () => now, get map() { return current; }, resolveRole,
    store: { snapshot: () => structuredClone(draft), transact: async (key, payload, at, change) => { change(draft); } },
    createPresence: () => presenceOn(() => current) });
  await runtime.sync();
  const first = draft.scripts[0].seatId;
  assert.ok(agentSeatsOf(map).some(({ chairId }) => chairId === first), 'at the start');
  current = { ...map, zones: map.zones.map(zone => ({ ...zone, blocks: zone.blocks.filter(({ id }) => id !== first) })) };
  now += 1000;
  await runtime.mapChanged();
  assert.notEqual(draft.scripts[0].seatId, first, 'the chair is gone');
  assert.equal(draft.events.length, 0);
});
