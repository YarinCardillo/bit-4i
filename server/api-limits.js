import { createLimiter } from './invites.js';

const MINUTE = 60_000;
// watch: everybody who watches without an account from one network, where a whole office can sit.
const LIMITS = { api: [300, MINUTE], game: [60, MINUTE], perf: [10, 60 * MINUTE], watch: [1200, MINUTE] };
const STREAMS_PER_SESSION = 3;
const STREAMS_TOTAL = 200;
const STREAMS_ANONYMOUS = 100;
const STREAMS_PER_NETWORK = 20;

/**
 * Per-session budgets for /api. A key is a verified account id; callers pass nothing for the administrator
 * or an anonymous viewer, who are not limited here (the invite gate and the administrator token cover them).
 * Where anybody may watch there is no gate: the caller passes the viewer's network, to watch and to openStream.
 */
export function createApiLimits({ now = Date.now, streamsPerSession = STREAMS_PER_SESSION, streamsTotal = STREAMS_TOTAL, streamsAnonymous = STREAMS_ANONYMOUS } = {}) {
  const limiters = Object.fromEntries(Object.entries(LIMITS).map(([kind, [max, windowMs]]) => [kind, createLimiter({ max, windowMs, now })]));
  const open = new Map(), openByNetwork = new Map();
  let total = 0, anonymous = 0;
  return {
    /** Count one call of kind (api, game, perf, watch) for key; false when the budget is spent. */
    spend(kind, key) {
      if (!key) return true;
      if (limiters[kind].isBlocked(key)) return false;
      limiters[kind].record(key);
      return true;
    },
    /** Reserve an event stream; returns its release function, or null when the session or its pool is full. Viewers without a session share a pool of their own. */
    openStream(key, network) {
      if (network && (openByNetwork.get(network) ?? 0) >= STREAMS_PER_NETWORK) return null;
      if (key ? total >= streamsTotal || (open.get(key) ?? 0) >= streamsPerSession : anonymous >= streamsAnonymous) return null;
      if (key) { total++; open.set(key, (open.get(key) ?? 0) + 1); } else anonymous++;
      if (network) openByNetwork.set(network, (openByNetwork.get(network) ?? 0) + 1);
      let isReleased = false;
      return () => {
        if (isReleased) return;
        isReleased = true;
        if (network) {
          const held = openByNetwork.get(network) - 1;
          if (held) openByNetwork.set(network, held); else openByNetwork.delete(network);
        }
        if (!key) { anonymous--; return; }
        total--;
        const left = open.get(key) - 1;
        if (left) open.set(key, left); else open.delete(key);
      };
    }
  };
}
