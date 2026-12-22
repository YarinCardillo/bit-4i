import { balance } from './buzz-ledger.js';

const BUZZ_PRIZE = 12;
const GUARANTEED_PIECE_ROUND = 12;

const TIERS = {
  common: { mint: 'form', coral: 'form', ink: 'form', paperPartyHat: 'head' },
  rare: { stripedBeanie: 'head' },
  epic: { emberMotes: 'effect' },
  legendary: { golden: 'form', unicornHorn: 'head' }
};
const CATALOG = Object.fromEntries(Object.entries(TIERS).map(([rarity, items]) => [rarity, Object.keys(items)]));
/** The drop catalogue: every item and the slot it is worn in. */
export const SLOTS = Object.assign({}, ...Object.values(TIERS));
const TITLES = [
  [0, 'garage'], [1, 'preSeed'], [3, 'seed'], [6, 'seriesA'],
  [10, 'seriesB'], [15, 'seriesC'], [25, 'preIpo']
];

class UnownedItemError extends Error {
  code = 'unowned';
  reason = this.message;
}

/** Find the highest threshold reached across all weeks. */
export function titleKey(rounds) {
  return TITLES.findLast(([threshold]) => rounds >= threshold)[1];
}

/** Return a fresh empty collection until the first result is recorded. */
function collection(draft, agentId) {
  return Object.hasOwn(draft.collections, agentId) ? draft.collections[agentId]
    : { owned: [], equippedBySlot: {}, silentCount: 0, lifetimeRounds: 0 };
}

/** Initialize only on settlement. Agent IDs can also be inherited object keys. */
export function settleCollection(draft, agentId) {
  const items = collection(draft, agentId);
  if (!Object.hasOwn(draft.collections, agentId)) {
    Object.defineProperty(draft.collections, agentId, { value: items, enumerable: true, writable: true, configurable: true });
  }
  return items;
}

/** Equip one owned piece without disturbing the other slots. */
export function wear(draft, agentId, itemId) {
  const { owned, equippedBySlot } = collection(draft, agentId);
  if (!owned.includes(itemId)) throw new UnownedItemError('Choose an owned item');
  equippedBySlot[SLOTS[itemId]] = itemId;
  return { ...equippedBySlot };
}

/** Draw from the rolled tier or higher, with a lower-tier fallback for late rounds. */
export function drop(draft, agentId, rolled, random) {
  const { owned, lifetimeRounds } = collection(draft, agentId);
  const rarities = Object.keys(TIERS);
  const rolledIndex = rarities.indexOf(rolled);
  const pools = rarities.slice(rolledIndex);
  if (lifetimeRounds + 1 >= GUARANTEED_PIECE_ROUND) pools.push(...rarities.slice(0, rolledIndex).reverse());
  for (const rarity of pools) {
    const missing = Object.keys(TIERS[rarity]).filter(id => !owned.includes(id));
    if (!missing.length) continue;
    const itemId = missing[Math.floor(random() * missing.length)];
    owned.push(itemId);
    wear(draft, agentId, itemId);
    return { itemId, rarity, upgraded: rarities.indexOf(rarity) > rolledIndex };
  }
  return { buzz: BUZZ_PRIZE };
}

/** The title and equipped pieces only, without the ledger scan that the balance needs. */
export function look(draft, agentId) {
  const { equippedBySlot, lifetimeRounds } = collection(draft, agentId);
  return { titleKey: titleKey(lifetimeRounds), equippedBySlot: { ...equippedBySlot } };
}

/** Build the public collection summary without modifying game state. */
export function progress(draft, agentId) {
  const { owned, equippedBySlot, silentCount, lifetimeRounds } = collection(draft, agentId);
  const ownedByRarity = Object.fromEntries(Object.entries(TIERS).map(([rarity, items]) =>
    [rarity, Object.keys(items).filter(id => owned.includes(id))]));
  return {
    buzz: balance(draft, agentId), lifetimeRounds, titleKey: titleKey(lifetimeRounds), silentCount,
    ownedByRarity, catalogByRarity: structuredClone(CATALOG),
    equippedBySlot: { ...equippedBySlot }, collectionSize: Object.keys(SLOTS).length
  };
}
