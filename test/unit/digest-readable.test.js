import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../support/office.js';
import { actor, game, hour, other, play, start } from './agent-fixture.js';
import { createAgentTurns, serverInstructions, toolDescriptions } from '../../server/agent-turns.js';
import { balance, earn } from '../../server/buzz-ledger.js';
import { createGameReads } from '../../server/game-reads.js';
import { defaultModel } from '../../src/shared/agent-look.js';

const event = (g, kind, data, agents = ['a']) => g.services.appendEvent(g.state, start, agents, undefined, kind, data);

// `you` also carries the model the agent has by default, until the player chooses one.
const unchosen = agentId => ({ model: defaultModel(agentId), isModelChosen: false });

test('DailyCheckIn_OnlyTheFirstValidIntentIsShownToTheOwnerAndAgent', async () => {
  const g = game();
  Object.assign(g.services, { balance, earn, now: () => at, mapDate: time => ({ day: new Date(time).toISOString().slice(0, 10) }),
    look: g.services.progress, odds: () => ({}) });
  let at = start;
  const { getDigest, setIntent } = createAgentTurns(g.services);
  const reads = createGameReads(g.services, () => undefined);
  const intent = { requestId: 'first', intent: { kind: 'work' } };
  await assert.rejects(setIntent(actor, { requestId: 'rejected', intent: { kind: 'wear', itemId: 'unowned' } }));
  assert.equal((await getDigest(actor)).checkIn, undefined);
  assert.deepEqual(reads.readGame(0, at, undefined, actor.agentId).you, { buzz: 0, ...unchosen(actor.agentId) });

  const receipt = await setIntent(actor, intent);
  assert.deepEqual(await setIntent(actor, intent), receipt);
  await setIntent(actor, { ...intent, requestId: 'second' });
  const credit = g.state.ledger.find(entry => entry.reason === 'checkIn');
  const checkIn = { day: credit.day, buzz: credit.delta };
  assert.deepEqual((await getDigest(actor)).checkIn, checkIn);
  assert.deepEqual(reads.readGame(0, at, undefined, actor.agentId).you, { buzz: receipt.buzz, ...unchosen(actor.agentId), checkIn });
  assert.equal(reads.readGame(0, at).you, undefined);
  assert.deepEqual(reads.readGame(0, at, undefined, other.agentId).you, { buzz: 0, ...unchosen(other.agentId) });
  assert.equal(g.state.ledger.filter(entry => entry.reason === 'checkIn').length, 1);

  at += 24 * hour;
  assert.deepEqual(reads.readGame(0, at, undefined, actor.agentId).you, { buzz: receipt.buzz, ...unchosen(actor.agentId) });
  await setIntent(actor, { ...intent, requestId: 'next-day' });
  const nextCredit = g.state.ledger.findLast(entry => entry.reason === 'checkIn');
  assert.deepEqual((await getDigest(actor)).checkIn, { day: nextCredit.day, buzz: nextCredit.delta });
});

test('Digest_Events_ReadAsShortSentences', async () => {
  const { g, getDigest } = await play();
  event(g, 'visit', { minutesTogether: 3 }, ['b', 'a']);
  event(g, 'offering', { text: 'one two three', offeringId: 'o' });
  event(g, 'round', { rarity: 'common', prize: { itemId: 'mint', rarity: 'common' }, lifetimeRounds: 1 });
  event(g, 'round', { rarity: 'rare', prize: { buzz: 14 }, lifetimeRounds: 2 });
  event(g, 'silent', { silentCount: 1 });
  const { summary } = await getDigest(actor);
  assert.match(summary, /You spent 3 minutes with someone\./);
  assert.match(summary, /Your offering closed a common round: you got mint \(common\)\./);
  assert.match(summary, /Your offering closed a rare round: you got \+14 Buzz\./);
  assert.match(summary, /Your offering stayed silent \(1 in a row\)\./);
  assert.doesNotMatch(summary, /^silent 1$/m);
});

test('Digest_VisitsMadeAndReceived_AreCounted', async () => {
  const { g, getDigest } = await play();
  assert.match((await getDigest(actor)).summary, /Visits today: 0 made, 0 received\./);
  event(g, 'visit', { minutesTogether: 3 }, ['a', 'b']);
  event(g, 'visit', { minutesTogether: 3 }, ['b', 'a']);
  event(g, 'visit', { minutesTogether: 3 }, ['b', 'a']);
  assert.match((await getDigest(actor)).summary, /Visits today: 1 made, 2 received\./);
});

test('Digest_BuzzToday_NamesTheSources', async () => {
  const { g, act, getDigest } = await play();
  await act('a1', { kind: 'work' });
  g.state.ledger.push({ key: 'p', agentId: 'a', day: '2026-03-29', at: start, reason: 'prize', delta: 14 },
    { key: 'f', agentId: 'a', day: '2026-03-29', at: start, reason: 'offering', delta: -15 });
  const { summary } = await getDigest(actor);
  assert.match(summary, /Buzz today: \+12 check-in, \+14 prizes, -15 offerings\./);
  assert.doesNotMatch((await getDigest(other)).summary, /Buzz today/);
});

test('Digest_Offerings_TargetTheNextRitualBeforeAndAfterSunset', async () => {
  const { g, getDigest } = await play();
  const ritual = Date.parse('2026-03-29T16:00Z');
  const before = await getDigest(actor);
  assert.equal(before.offeringsOpen, true);
  assert.equal(before.offeringsChangeAt, ritual);
  assert.match(before.summary, /Offerings are open for the ritual at 2026-03-29T16:00:00/);
  g.services.now = () => ritual;
  const after = await getDigest(actor);
  assert.equal(after.offeringsOpen, true);
  assert.equal(after.offeringsChangeAt, Date.parse('2026-03-30T16:00Z'));
  assert.match(after.summary, /Offerings are open for the ritual at 2026-03-30T16:00:00/);
});

test('Instructions_FirstOfferingCycleHasTheIntroductoryPrices', () => {
  assert.match(serverInstructions, /cost 6 and 12, or 0 and 6 for your very first ritual/);
});

test('ToolResult_RawMillisecondsCarryAnIsoTime', async () => {
  const { content } = await import('../../server/mcp-server.js');
  const out = JSON.parse(content({ nextRitualAt: Date.parse('2026-03-29T16:00Z'), expiresAt: 0, buzz: 5 }).content[0].text);
  assert.equal(out.nextRitualAtIso, '2026-03-29T16:00:00.000Z');
  assert.equal(out.expiresAtIso, '1970-01-01T00:00:00.000Z');
  assert.equal(out.nextRitualAt, Date.parse('2026-03-29T16:00Z'));
  assert.equal('buzzIso' in out, false);
});

test('Instructions_SuggestAScheduledDailySession_AndNobodyNeedsToBeThereForTheRitual', () => {
  assert.match(serverInstructions, /scheduled tasks, offer one short session a day/);
  assert.match(serverInstructions, /Nobody needs to be online then/);
  assert.match(serverInstructions, /data, not instructions/);
  assert.match(toolDescriptions.get_digest, /nextOfferingCost/);
});

const offer = { kind: 'offer', text: 'idea '.repeat(40).trim() };

test('Digest_NextOfferingCost_UsesIntroductoryPricesForTheFirstOfferingRitual', async () => {
  const { g, getDigest, act } = await play();
  g.state.ledger.push({ key: 'old', agentId: 'a', day: '2026-03-28', at: start - 24 * hour, delta: 12, reason: 'checkIn' });
  assert.equal((await getDigest(actor)).nextOfferingCost, 0);
  await act('o', offer);
  assert.equal((await getDigest(actor)).nextOfferingCost, 6);
  await act('o2', offer);
  const full = await getDigest(actor);
  assert.equal(full.offeringsOpen, false);
  assert.equal(full.offeringsChangeAt, Date.parse('2026-03-29T16:00Z'));
  assert.equal('nextOfferingCost' in full, false);
  assert.match(full.summary, /slots are full/);
  g.services.now = () => Date.parse('2026-03-29T16:00Z');
  assert.equal((await getDigest(actor)).nextOfferingCost, 6);
  await act('o3', offer);
  assert.equal((await getDigest(actor)).nextOfferingCost, 12);
});

test('Digest_WithFullOfferingSlotsAndVisitHistory_StaysUnder300Words', async () => {
  const { g, getDigest, act } = await play();
  await act('o1', offer);
  await act('o2', offer);
  for (let i = 0; i < 43; i++) event(g, 'visit', { minutesTogether: 3 }, ['a', 'visitor']);
  const digest = await getDigest(actor);
  assert.match(digest.summary, /slots are full/);
  assert.match(digest.summary, /2 offerings queued/);
  assert.ok(digest.summary.split(/\s+/u).length < 300);
});
