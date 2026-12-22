const ARRIVED_STORAGE_KEY = 'bit-4i.arrived';

/** True once per browser session and key. Blocked or missing storage means never, not a failed start. */
export function takeFirstArrival(storage, key = ARRIVED_STORAGE_KEY) {
  try {
    if (storage.getItem(key)) return false;
    storage.setItem(key, '1');
    return true;
  } catch {
    return false;
  }
}

const MET_STORAGE_KEY = 'bit-4i.met';

const metAgents = storage => JSON.parse(storage.getItem(MET_STORAGE_KEY)) ?? [];

/** True until this browser has named the agent to its owner. Blocked storage says false: better no welcome than one on every visit. */
export function isUnmetAgent(storage, agentId) {
  try {
    return !metAgents(storage).includes(agentId);
  } catch {
    return false;
  }
}

/** Remembers that the agent was named to its owner. */
export function meetAgent(storage, agentId) {
  try {
    storage.setItem(MET_STORAGE_KEY, JSON.stringify([...new Set([...metAgents(storage), agentId])]));
  } catch {
    // Storage that cannot be written was already read as «met».
  }
}
