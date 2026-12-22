const MAX_HOURS = 2;
const MAX_VISITS = 2;
const CREDITS = { checkIn: 12, hour: 1, visit: 3 };

/** Buzz carries across days, including debits and prizes. */
export function balance(draft, agentId) {
  return draft.ledger.reduce((sum, entry) => entry.agentId === agentId ? sum + entry.delta : sum, 0);
}

/** Today's posted check-in credit, including the opening-day multiplier. */
export function dailyCheckIn(draft, agentId, day) {
  const entry = draft.ledger.findLast(entry => entry.agentId === agentId && entry.day === day && entry.reason === 'checkIn');
  if (entry) return { day, buzz: entry.delta };
}

/** Record one signed change per source, even if a settlement is replayed. */
export function post(draft, agentId, day, at, reason, delta, sourceId) {
  const key = JSON.stringify([day, agentId, reason, sourceId]);
  if (draft.ledger.some(entry => entry.key === key)) return;
  const entry = { key, agentId, day, at, reason, delta };
  draft.ledger.push(entry);
  return entry;
}

/** Remaining visit credits for that day's completed visits, made or received. */
export function paidVisitsLeft(draft, agentId, day) {
  const count = draft.ledger.filter(entry => entry.agentId === agentId && entry.day === day && entry.reason === 'visit').length;
  return Math.max(0, MAX_VISITS - count);
}

/** Settle server-generated activity facts, capping each participant independently. */
export function earn(draft, day, at, source) {
  const { kind, ordinal, pair } = source;
  if (!Object.hasOwn(CREDITS, kind)) throw new TypeError('Unknown activity');
  if (kind === 'hour' && (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > MAX_HOURS)) return [];
  const isVisit = kind === 'visit';
  if (isVisit && pair[0] === pair[1]) return [];

  const sourceId = isVisit ? [...pair].sort() : kind === 'hour' ? ordinal : null;
  const entries = [];
  for (const agentId of isVisit ? pair : [source.agentId]) {
    if (isVisit && !paidVisitsLeft(draft, agentId, day)) continue;
    const entry = post(draft, agentId, day, at, kind, CREDITS[kind], sourceId);
    if (entry) entries.push(entry);
  }
  return entries;
}
