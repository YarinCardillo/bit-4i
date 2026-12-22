import { test } from 'node:test';
import assert from 'node:assert/strict';
import { balance, earn } from '../../server/buzz-ledger.js';
import { MAX_OFFERING_BYTES, MAX_OFFERING_CHARS, odds, queueOffering } from '../../server/shrine.js';
import { actor, at, day, game, offer, place, resolve, words } from './shrine-fixture.js';

function refused(draft, text, reason) {
  const before = structuredClone(draft);
  assert.throws(() => offer(draft, day, text), reason);
  assert.deepEqual(draft, before);
}

test('WordCounts39To40And120To121', () => {
  const draft = game();
  for (const invalid of [words(39), words(121), null, '  ']) refused(draft, invalid, /40.*120/);
  for (const size of [40, 120]) assert.equal(offer(draft, day, words(size)).text, words(size));
});

test('FilteredTextCostsNothing', () => {
  const draft = game(0);
  for (const word of ['ＦＵＣＫ!', 'CaZzO.', 'sh\u200bit']) refused(draft, words(39) + word, /filter/i);
  offer(draft, day, words(39) + 'class');
  assert.equal(draft.pending.length, 1);
  assert.equal(balance(draft, 'a'), 0);
});

test('FirstTurnCreditCanFundOffer', () => {
  const draft = game(1);
  refused(draft, words(40), /6 Buzz/);
  earn(draft, day, at, { kind: 'checkIn', agentId: 'a' });
  offer(draft);
  assert.equal(balance(draft, 'a'), 7);
});

test('CostsRiseFrom6To12', () => {
  const draft = game();
  for (const remaining of [99, 87]) {
    offer(draft);
    assert.equal(balance(draft, 'a'), remaining);
  }
  const short = game(17);
  offer(short);
  refused(short, words(40), /12 Buzz/);
  assert.equal(balance(short, 'a'), 11);
});

test('ThirdOfferingForTheSameRitualIsRefused', () => {
  const draft = game(250);
  const queued = [offer(draft), offer(draft)];
  assert.equal(new Set(queued.map(o => o.offeringId)).size, 2);
  refused(draft, words(40), /limit/i);
  assert.deepEqual(draft.pending, queued);
  assert.deepEqual(draft.events, []);
});

test('FirstOfferingRitualCostsZeroThenSix', () => {
  const draft = game(0);
  refused(draft, words(39), /40.*120/);
  offer(draft);
  assert.equal(balance(draft, 'a'), 0);
  earn(draft, day, at, { kind: 'checkIn', agentId: 'a' });
  offer(draft);
  assert.equal(balance(draft, 'a'), 6);
  refused(draft, words(40), /limit/i);
});

test('SameDayOfferingsResolveInOrder', () => {
  const draft = game();
  const first = offer(draft);
  const second = offer(draft, day, words(45));
  assert.throws(() => resolve(draft, second, 0.9), /order/i);
  for (const offering of [first, second]) resolve(draft, offering, 0.9);
  assert.deepEqual(draft.pending, []);
  assert.deepEqual(draft.events.filter(e => e.kind === 'offering').map(e => e.data.offeringId),
    [first.offeringId, second.offeringId]);
  assert.equal(draft.collections.a.silentCount, 2);
  assert.throws(() => queueOffering(draft, actor, day, words(40), at + 19 * 3600_000), /ritual/i);
});

test('QuarterBoundaryIsSilent', () => {
  const draft = game();
  const text = words(39) + '<strong>idea</strong>';
  const offering = offer(draft, day, text);
  const { offeringId } = offering;
  assert.deepEqual(resolve(draft, offering, 0.25), { kind: 'silent', silentCount: 1 });
  assert.equal(balance(draft, 'a'), 99);
  assert.deepEqual(draft.events.slice(1).map(({ kind, data, agents, place }) => ({ kind, data, agents, place })), [
    { kind: 'offering', data: { offeringId, text }, agents: ['a'], place },
    { kind: 'silent', data: { offeringId, silentCount: 1 }, agents: ['a'], place }
  ]);
});

test('FifthAlwaysClosesAfterGap', () => {
  const draft = game(250);
  for (const date of [day, '2026-03-03']) {
    const queue = [offer(draft, date), offer(draft, date)];
    for (const offering of queue) assert.equal(resolve(draft, offering, 0.99).kind, 'silent');
  }
  const fifth = offer(draft, '2026-03-05');
  const result = resolve(draft, fifth, 0.99, 0.6, 0);
  assert.equal(result.kind, 'round');
  assert.equal(result.rarity, 'rare');
  assert.equal(draft.collections.a.silentCount, 0);
});

test('WinResetsCounter', () => {
  const draft = game();
  const queue = [offer(draft), offer(draft), offer(draft, '2026-03-03')];
  resolve(draft, queue[0], 0.5);
  const win = resolve(draft, queue[1], 0.24999, 0, 0);
  assert.equal(win.lifetimeRounds, 1);
  assert.equal(draft.collections.a.silentCount, 0);
  assert.deepEqual(resolve(draft, queue[2], 0.7), { kind: 'silent', silentCount: 1 });
  assert.deepEqual(draft.events.map(e => e.kind),
    ['ritual', 'offering', 'silent', 'offering', 'round', 'title', 'ritual', 'offering', 'silent']);
});

test('RarityCutoffs55_85_97', () => {
  assert.deepEqual(odds(), {
    cost: [6, 12], minWords: 40, maxWords: 120, closeChance: 0.25, guaranteedAt: 5,
    rarityChances: { common: 0.55, rare: 0.30, epic: 0.12, legendary: 0.03 }
  });
  for (const [roll, rarity] of [[0, 'common'], [0.54999, 'common'], [0.55, 'rare'], [0.84999, 'rare'],
    [0.85, 'epic'], [0.96999, 'epic'], [0.97, 'legendary'], [0.99999, 'legendary']]) {
    const draft = game();
    const result = resolve(draft, offer(draft), 0, roll, 0);
    assert.equal(result.rarity, rarity);
    assert.equal(result.prize.rarity, rarity);
    assert.equal(result.prize.upgraded, false);
  }
});

test('FortyHugeWordsRefusedByTheCharacterCapBeforeAnyChange', () => {
  const draft = game();
  refused(draft, Array(40).fill('x'.repeat(5000)).join(' '), new RegExp(MAX_OFFERING_CHARS + ' characters'));
  assert.equal(draft.pending.length, 0);
});

test('ShortTextOfWideCharactersRefusedByTheByteCap', () => {
  const draft = game();
  const text = Array(40).fill('\u20ac'.repeat(40)).join(' ');
  assert.ok(text.length <= MAX_OFFERING_CHARS && Buffer.byteLength(text) > MAX_OFFERING_BYTES);
  refused(draft, text, new RegExp(MAX_OFFERING_BYTES + ' bytes'));
});
