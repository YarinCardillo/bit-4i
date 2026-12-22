// A new title is awarded to the human once per browser: the card shows it, then stays quiet.
const STORAGE_KEY = 'bit-4i.titles';

/**
 * True when this agent's title differs from the one this browser last saw, and remembers the new one.
 * The first look at an agent only records its title: nothing is awarded for a title that was already there.
 */
export function titleAwarded(storage, agentId, titleKey) {
  try {
    const seen = JSON.parse(storage.getItem(STORAGE_KEY)) ?? {};
    if (seen[agentId] === titleKey) return false;
    storage.setItem(STORAGE_KEY, JSON.stringify({ ...seen, [agentId]: titleKey }));
    return agentId in seen;
  } catch {
    return false; // blocked storage cannot tell a new title from an old one
  }
}
