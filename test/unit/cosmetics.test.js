import { test } from 'node:test';
import assert from 'node:assert/strict';
import { look, progress, wear } from '../../server/cosmetics.js';
import { day, game, offer, resolve } from './shrine-fixture.js';

test('EightUniquePieces', () => {
  const draft = game(500);
  assert.throws(() => wear(draft, 'a', 'mint'), /own/i);
  assert.deepEqual(draft.collections, {});
  const prizes = [];
  for (const date of [day, '2026-03-03', '2026-03-04', '2026-03-05']) {
    const queue = Array.from({ length: Math.min(2, 8 - prizes.length) }, () => offer(draft, date));
    for (const offering of queue) {
      const { prize } = resolve(draft, offering, 0, 0, 0);
      prizes.push(prize.itemId);
      assert.ok(Object.values(progress(draft, 'a').equippedBySlot).includes(prize.itemId));
    }
  }
  assert.equal(new Set(prizes).size, 8);
  const card = progress(draft, 'a');
  assert.equal(card.collectionSize, 8);
  assert.deepEqual(card.catalogByRarity, card.ownedByRarity);
  assert.deepEqual(progress(game(), 'a').catalogByRarity, card.ownedByRarity);
  assert.equal(card.buzz, 500 - 4 * (6 + 12));
  assert.deepEqual(card.ownedByRarity, {
    common: ['mint', 'coral', 'ink', 'paperPartyHat'], rare: ['stripedBeanie'],
    epic: ['emberMotes'], legendary: ['golden', 'unicornHorn']
  });
  assert.deepEqual(card.equippedBySlot, { form: 'golden', head: 'unicornHorn', effect: 'emberMotes' });
  assert.deepEqual(wear(draft, 'a', 'paperPartyHat'), { form: 'golden', head: 'paperPartyHat', effect: 'emberMotes' });
  assert.equal(progress(draft, 'a').equippedBySlot.head, 'paperPartyHat');
  assert.throws(() => wear(draft, 'a', 'crown'), /own/i);
});

test('SkipsTwoFullTiers', () => {
  const draft = game();
  draft.collections.a = {
    owned: ['mint', 'coral', 'ink', 'paperPartyHat', 'stripedBeanie'],
    equippedBySlot: { head: 'stripedBeanie', form: 'mint' }, silentCount: 0, lifetimeRounds: 5
  };
  const result = resolve(draft, offer(draft), 0, 0, 0);
  assert.equal(result.rarity, 'common');
  assert.deepEqual(result.prize, { itemId: 'emberMotes', rarity: 'epic', upgraded: true });
  assert.deepEqual(progress(draft, 'a').equippedBySlot, { head: 'stripedBeanie', form: 'mint', effect: 'emberMotes' });
  assert.equal(draft.events.at(-2).data.rarity, 'common');
  assert.deepEqual(draft.events.at(-1).data, { lifetimeRounds: 6, titleKey: 'seriesA' });
});

test('NoHigherPiecePays12Once', () => {
  const draft = game();
  const queue = [offer(draft), offer(draft), offer(draft, '2026-03-03')];
  assert.equal(resolve(draft, queue[0], 0, 0.99, 0.99).prize.itemId, 'unicornHorn');
  assert.equal(resolve(draft, queue[1], 0, 0.99, 0.99).prize.itemId, 'golden');
  const result = resolve(draft, queue[2], 0, 0.99);
  assert.deepEqual(result, { kind: 'round', rarity: 'legendary', prize: { buzz: 12 }, lifetimeRounds: 3 });
  const restarted = structuredClone(draft);
  assert.deepEqual(resolve(restarted, queue[2]), result);
  assert.deepEqual(restarted, draft);
  assert.equal(progress(draft, 'a').buzz, 105 - 6 - 12 - 6 + 12);
  assert.equal(draft.collections.a.owned.length, 2);
});

test('AllSevenTitleThresholds', () => {
  const draft = game(2000);
  const thresholds = { 0: 'garage', 1: 'preSeed', 3: 'seed', 6: 'seriesA', 10: 'seriesB', 15: 'seriesC', 25: 'preIpo' };
  let title = thresholds[0];
  assert.equal(progress(draft, 'a').titleKey, title);
  for (let count = 1; count <= 26; count++) {
    const date = '2026-03-' + String(count + 1).padStart(2, '0');
    const offering = offer(draft, date);
    const result = resolve(draft, offering, 0, 0, 0);
    if (count > 8) assert.deepEqual(result.prize, { buzz: 12 });
    title = thresholds[count] ?? title;
    const card = progress(draft, 'a');
    assert.equal(card.lifetimeRounds, count);
    assert.equal(card.titleKey, title);
    assert.equal(draft.events.at(-1).kind, thresholds[count] ? 'title' : 'round');
  }
  assert.equal(draft.events.filter(e => e.kind === 'title').length, 6);
});

test('LookMatchesProgressTitleAndEquippedPieces', () => {
  const draft = { collections: { a: { owned: ['mint'], equippedBySlot: { form: 'mint' }, silentCount: 0, lifetimeRounds: 3 } }, ledger: [] };
  const { titleKey, equippedBySlot } = progress(draft, 'a');
  assert.deepEqual(look(draft, 'a'), { titleKey, equippedBySlot });
  assert.deepEqual(look(draft, 'nobody'), { titleKey: 'garage', equippedBySlot: {} });
});

test('RoundTwelveReplacesBuzzWithAPieceFromTheHighestMissingTier', () => {
  const draft = game();
  draft.collections.a = { owned: ['golden', 'unicornHorn'], equippedBySlot: {}, silentCount: 0, lifetimeRounds: 10 };
  const first = offer(draft);
  const second = offer(draft);
  const eleventh = resolve(draft, first, 0, 0.99);
  const twelfth = resolve(draft, second, 0, 0.99, 0);
  assert.equal(twelfth.lifetimeRounds, 12);
  assert.equal(twelfth.rarity, 'legendary');
  assert.deepEqual(eleventh.prize, { buzz: 12 });
  assert.deepEqual(twelfth.prize, { itemId: 'emberMotes', rarity: 'epic', upgraded: false });
  assert.equal(progress(draft, 'a').equippedBySlot.effect, 'emberMotes');
  assert.equal(draft.ledger.filter(e => e.reason === 'prize').length, 1);
});
