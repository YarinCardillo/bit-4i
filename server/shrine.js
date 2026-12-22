import { balance, post } from './buzz-ledger.js';
import { hasBlockedWord } from './word-filter.js';
import { drop, settleCollection, titleKey } from './cosmetics.js';

const COST = [6, 12];
const FIRST_CYCLE_COST = [0, COST[0]];
const MIN_WORDS = 40;
const MAX_WORDS = 120;
// A 120-word text is about 1,000 characters; the caps leave room for long words and accents, and the byte cap bounds wide characters.
export const MAX_OFFERING_CHARS = 2000;
export const MAX_OFFERING_BYTES = 4096;
const CLOSE_CHANCE = 0.25;
const GUARANTEED_AT = 5;
const RARITY_PERCENT = { common: 55, rare: 30, epic: 12, legendary: 3 };

class OfferingError extends Error {
  constructor(code, reason) {
    super(reason);
    this.code = code;
    this.reason = reason;
  }
}

function offeringSlot(draft, agentId, ritualDay) {
  let slot = 0, firstCycle = true;
  for (const entry of draft.ledger) {
    if (entry.agentId !== agentId || entry.reason !== 'offering') continue;
    const targetDay = entry.ritualDay ?? entry.day;
    if (targetDay === ritualDay) slot++;
    if (targetDay < ritualDay) firstCycle = false;
  }
  return { slot, cost: (firstCycle ? FIRST_CYCLE_COST : COST)[slot] };
}

/** Buzz price for the next ritual, or undefined when its slots are full. */
export function offeringCost(draft, agentId, ritualDay) {
  return offeringSlot(draft, agentId, ritualDay).cost;
}

/** Validate a submission before reserving its slot, including a zero-cost first slot. */
export function queueOffering(draft, actor, ritualDay, text, at, day = ritualDay) {
  const { agentId } = actor;
  // Checked before the text is split or stored: a huge string must not reach the state.
  if (typeof text === 'string' && text.length > MAX_OFFERING_CHARS) {
    throw new OfferingError('tooLong', `Write at most ${MAX_OFFERING_CHARS} characters`);
  }
  if (typeof text === 'string' && Buffer.byteLength(text) > MAX_OFFERING_BYTES) {
    throw new OfferingError('tooLong', `Write at most ${MAX_OFFERING_BYTES} bytes`);
  }
  const count = typeof text === 'string' && text.trim() ? text.trim().split(/\s+/u).length : 0;
  if (count < MIN_WORDS || count > MAX_WORDS) {
    throw new OfferingError('wordCount', `Write between ${MIN_WORDS} and ${MAX_WORDS} words`);
  }
  if (hasBlockedWord(text)) throw new OfferingError('filtered', 'Replace words blocked by the filter');
  if (draft.events.some(e => e.kind === 'ritual' && e.day === ritualDay)) {
    throw new OfferingError('ritual', 'The ritual has already started');
  }

  const { slot, cost } = offeringSlot(draft, agentId, ritualDay);
  if (cost === undefined) throw new OfferingError('limit', 'Offering limit reached for the next ritual');
  if (balance(draft, agentId) < cost) throw new OfferingError('funds', `Offering requires ${cost} Buzz`);

  const offeringId = JSON.stringify([ritualDay, agentId, slot]);
  const offering = { offeringId, agentId, day: ritualDay, text };
  const entry = post(draft, agentId, day, at, 'offering', 0 - cost, offeringId);
  if (ritualDay !== day) entry.ritualDay = ritualDay;
  draft.pending.push(offering);
  return offering;
}

/** Expose the same costs and probabilities used to settle the ritual. */
export function odds() {
  const rarityChances = Object.fromEntries(Object.entries(RARITY_PERCENT).map(([key, n]) => [key, n / 100]));
  return {
    cost: [...COST], minWords: MIN_WORDS, maxWords: MAX_WORDS,
    closeChance: CLOSE_CHANCE, guaranteedAt: GUARANTEED_AT, rarityChances
  };
}

function rollRarity(draw) {
  let cutoff = 0;
  for (const [rarity, percent] of Object.entries(RARITY_PERCENT)) {
    cutoff += percent;
    if (draw < cutoff / 100) return rarity;
  }
  throw new RangeError('Invalid rarity draw');
}

function outcome(draft, offering, at, random, items) {
  if (random() >= CLOSE_CHANCE && items.silentCount < GUARANTEED_AT - 1) {
    return { kind: 'silent', silentCount: ++items.silentCount };
  }
  items.silentCount = 0;
  const rarity = rollRarity(random());
  const prize = drop(draft, offering.agentId, rarity, random);
  if (prize.buzz) post(draft, offering.agentId, offering.day, at, 'prize', prize.buzz, offering.offeringId);
  return { kind: 'round', rarity, prize, lifetimeRounds: ++items.lifetimeRounds };
}

/** Bind the store's event writer. Resolve in queue order inside the ritual transaction. */
export function createResolver(appendEvent) {
  return function resolveOffering(draft, offering, at, random) {
    const { offeringId, day } = offering;
    const index = draft.pending.findIndex(o => o.day === day);
    if (draft.pending[index]?.offeringId !== offeringId) {
      const prior = draft.events.find(e => (e.kind === 'round' || e.kind === 'silent') && e.data.offeringId === offeringId);
      if (!prior) throw new OfferingError('order', 'Resolve pending offerings in order');
      const { kind, data } = prior;
      return kind === 'silent' ? { kind, silentCount: data.silentCount }
        : { kind, rarity: data.rarity, prize: data.prize, lifetimeRounds: data.lifetimeRounds };
    }

    const [queued] = draft.pending.splice(index, 1);
    const { agentId, text } = queued;
    const place = draft.events.findLast(e => e.kind === 'ritual' && e.day === day)?.place;
    const append = (kind, data) => appendEvent(draft, at, [agentId], place, kind, data);
    append('offering', { offeringId, text });

    const items = settleCollection(draft, agentId);
    const previous = titleKey(items.lifetimeRounds);
    const result = outcome(draft, queued, at, random, items);
    const { kind, ...data } = result;
    append(kind, { offeringId, ...data });
    const title = titleKey(items.lifetimeRounds);
    if (title !== previous) append('title', { lifetimeRounds: items.lifetimeRounds, titleKey: title });
    return result;
  };
}
