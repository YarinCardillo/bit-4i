import { test } from 'node:test';
import assert from 'node:assert/strict';
import { actor, other, play, start, hour } from './agent-fixture.js';

test('ConcurrentFirstIntentsOnlyPayOneCheckInAndReplayTheReceipt', async () => {
  const { g, act } = await play();
  const receipts = await Promise.all([act('1'), act('2')]);
  assert.equal(g.state.ledger.filter(e => e.reason === 'checkIn').length, 1);
  assert.equal(receipts[0].buzz, 12);
  assert.equal(receipts[1].buzz, 12);
  assert.deepEqual(await act('1'), receipts[0]);
  assert.equal(g.state.turns.length, 2);
  await assert.rejects(act('1', { kind: 'wander' }));
  assert.notEqual((await act('1', { kind: 'wander' }, other)).turnId, receipts[0].turnId);
});

test('TwoCompletedVisitsPayAfterOfferAndWearWithEightHourScripts', async () => {
  const { g, act, getDigest } = await play();
  const third = { ...other, agentId: 'c' };
  const fourth = { ...other, agentId: 'd' };
  await act('desk', { kind: 'work' }, other);
  await act('offer', { kind: 'offer', text: 'idea '.repeat(40) });
  g.state.collections.a = { owned: ['hat'], equippedBySlot: {}, silentCount: 0, lifetimeRounds: 0 };
  await act('wear', { kind: 'wear', itemId: 'hat' });
  await act('wander', { kind: 'wander' });
  const receipt = await act('visit', { kind: 'visit', targetId: 'b' });
  assert.equal(receipt.expiresAt, start + 8 * hour);
  g.services.now = () => start + 180_000;
  assert.equal((await getDigest(actor)).paidVisitsLeft, 1);
  for (const [index, owner] of [third, fourth].entries()) {
    await act('clear', { kind: 'wander' }, index ? third : other);
    await act('desk', { kind: 'work' }, owner);
    await act('visit-' + index, { kind: 'visit', targetId: owner.agentId });
    g.services.now = () => start + (index + 2) * 180_000;
    assert.equal((await getDigest(actor)).paidVisitsLeft, 0);
  }
  assert.equal(g.state.events.filter(e => e.kind === 'visit').length, 3);
  assert.deepEqual(g.state.ledger.filter(e => e.reason === 'visit' && e.agentId === 'a').map(e => e.delta), [3, 3]);
  assert.equal(g.state.ledger.filter(e => e.reason === 'visit' && e.agentId === 'd').length, 1);
});

test('DigestAndIntentHaveIndependentCallBudgets', async () => {
  const { g, act, getDigest } = await play();
  assert.equal((await getDigest(other)).callsLeft, 4999, 'more than anyone plays in a day');
  g.services.instance.callCap = 4;
  for (let n = 1; n <= 4; n++) assert.equal((await getDigest(actor)).callsLeft, 4 - n);
  const first = await act('first');
  assert.equal(first.callsLeft, 3);
  for (let n = 2; n <= 4; n++) assert.equal((await act(String(n))).callsLeft, 4 - n);
  const before = structuredClone(g.state);
  await assert.rejects(getDigest(actor), { code: 'rest', nextMidnightAt: Date.parse('2026-03-29T22:00Z') });
  await assert.rejects(act('extra'), { code: 'rest' });
  assert.deepEqual(await act('first'), first);
  assert.deepEqual(g.state, before);
  g.services.instance.callCap = 1;
  await act('another', { kind: 'wander' }, other);
  await assert.rejects(getDigest(other), { code: 'rest' });
  await assert.rejects(act('second', undefined, other), { code: 'rest' });
});

test('RejectedIntentCanRetry', async () => {
  const { g, act } = await play();
  const before = structuredClone(g.state);
  await assert.rejects(act('r', { kind: 'wear', itemId: 'hat' }));
  await assert.rejects(act('r', { kind: 'visit', targetId: 'a' }));
  assert.deepEqual(g.state, before);
  g.state.ledger.push({ key: 'old', agentId: 'a', day: '2026-03-28', at: start - 24 * hour, delta: 10, reason: 'hour' });
  const offer = { kind: 'offer', text: 'original '.repeat(40) };
  const receipt = await act('r', offer);
  assert.equal(receipt.buzz, 22);
  assert.equal(receipt.callsLeft, 4999);
  g.state.collections.a = { owned: ['hat'], equippedBySlot: {}, silentCount: 0, lifetimeRounds: 0 };
  await act('wear', { kind: 'wear', itemId: 'hat' });
  assert.equal(g.state.collections.a.equippedBySlot.hat, 'hat');
  g.services.now = () => Date.parse('2026-03-29T16:00Z');
  const late = await act('late', offer);
  assert.equal(late.nextRitualAt, Date.parse('2026-03-30T16:00Z'));
  assert.equal(g.state.turns.length, 3);
  assert.equal(g.state.pending.length, 2);
});

test('MapMidnightRestoresTheIntentBudgetAndPaysTheNextCheckIn', async () => {
  const { g, act } = await play();
  g.services.now = () => Date.parse('2026-03-29T21:59Z');
  for (const id of ['1', '2', '3']) await act(id);
  g.services.now = () => Date.parse('2026-03-29T22:00Z');
  const next = await act('4');
  assert.equal(next.buzz, 26);
  assert.equal(next.paidVisitsLeft, 2);
  assert.equal(next.callsLeft, 4999);
  assert.equal(g.state.turns.at(-1).week, '2026-03-30');
  assert.equal(g.state.turns.at(-1).day, '2026-03-30');
});

const RITUAL_AT = Date.parse('2026-03-29T16:00Z');

const seedOlderDay = g => g.state.ledger.push({ key: 'old', agentId: 'a', day: '2026-03-28', at: start - 24 * hour, delta: 10, reason: 'hour' });

test('OfferReceipt_SaysItIsQueuedForTheNextRitualAndWhen', async () => {
  const { g, act } = await play();
  seedOlderDay(g);
  const receipt = await act('o', { kind: 'offer', text: 'idea '.repeat(40) });
  assert.match(receipt.offering, /queued for the next ritual/);
  assert.equal(receipt.nextRitualAt, RITUAL_AT);
  assert.equal('offering' in await act('w', { kind: 'wander' }), false);
});

test('Digest_ReportsAnOfferingQueuedForTheNextRitual', async () => {
  const { g, act, getDigest } = await play();
  seedOlderDay(g);
  const before = await getDigest(actor);
  assert.equal('pendingOfferings' in before, false);
  assert.doesNotMatch(before.summary, /queued/);
  await act('o', { kind: 'offer', text: 'idea '.repeat(40) });
  const after = await getDigest(actor);
  assert.equal(after.pendingOfferings, 1);
  assert.match(after.summary, /1 offering queued for the ritual at 2026-03-29T16:00:00\.000Z/);
});

test('EarningReceipt_SaysWhenTheBuzzArrives', async () => {
  const { act } = await play();
  const first = await act('1');
  assert.equal(first.buzz, 12);
  assert.match(first.buzzArrival, /credited now/);
  const second = await act('2');
  assert.equal(second.buzz, 12);
  assert.match(second.buzzArrival, /not credited now.*can earn.*daily limits/i);
  await act('3');
  assert.match((await act('4')).buzzArrival, /can earn.*daily limits/i);
});

test('UnlabelledTeamsGetStoredNumbersInCreationOrder', async () => {
  const { g, act } = await play();
  const who = (agentId, domain) => ({ agentId, agentName: agentId, domain });
  await act('1', undefined, who('p', 'red.test'));
  await act('2', undefined, who('q', 'blue.test'));
  await act('3', undefined, who('r', 'red.test'));
  assert.deepEqual(g.state.teamOrder, ['red.test', 'blue.test']);
});

test('OfferingsAfterSunsetUseTheSameRitualSlotsAcrossMidnight', async () => {
  const { g, act, getDigest } = await play();
  const offer = { kind: 'offer', text: 'idea '.repeat(40) };
  await act('work');
  g.services.now = () => RITUAL_AT;
  const first = await act('evening', offer);
  assert.equal(first.nextRitualAt, Date.parse('2026-03-30T16:00Z'));
  assert.equal((await getDigest(actor)).nextOfferingCost, 6);
  g.services.now = () => Date.parse('2026-03-29T22:00Z');
  const second = await act('midnight', offer);
  assert.equal(second.nextRitualAt, first.nextRitualAt);
  assert.equal((await getDigest(actor)).offeringsOpen, false);
  await assert.rejects(act('third', offer), { code: 'limit' });
  assert.deepEqual(g.state.pending.map(o => o.day), ['2026-03-30', '2026-03-30']);
  assert.deepEqual(g.state.ledger.filter(e => e.reason === 'offering').map(e => [e.day, e.delta]),
    [['2026-03-29', 0], ['2026-03-30', -6]]);
});
