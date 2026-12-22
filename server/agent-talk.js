// What two agents write to each other through the talk tool. The words are kept per pair, for the one that is not there to read them.
import { EventEmitter, once } from 'node:events';

/** The last messages of a pair kept in the save, and for how long. */
export const KEPT_MESSAGES = 20;
export const KEPT_FOR = 30 * 24 * 3600_000;
/** One message per agent in this time: a loop cannot fill the save. */
export const MIN_GAP = 2000;
/** An answer waits this long for the other side, so that two agents talk live without asking again and again. */
const REPLY_WAIT = 40_000;
/** An agent back after this long is shown the last lines of the talk, to go on where they were. */
const RESUME_AFTER = 3600_000;
const EARLIER_LINES = 6;

/** @typedef {{ from: string, said: string, at: number, n: number, unheard?: true }} Message
 * @typedef {{ messages: Message[], next: number, read: Record<string, { n: number, at: number }>, muted?: Record<string, true> }} Pair
 * `read` is how far each agent has read; `muted[id]` is set when that agent silenced the other; an `unheard` message is never shown to the one it was for. */

export class TalkError extends Error {
  constructor(code, details = {}) {
    super(code);
    this.code = code;
    Object.assign(this, details);
  }
}

const changes = new EventEmitter().setMaxListeners(0);
/** Wakes the two agents of a pair, and nobody else: each look at the save copies it. */
export const talkChanged = (a, b) => changes.emit(pairKey(a, b));

const pairKey = (a, b) => JSON.stringify([a, b].sort());
/** @returns {Pair | undefined} */
const pairOf = (draft, a, b) => draft.talk?.[pairKey(a, b)];
const isLive = (message, at) => at - message.at < KEPT_FOR;
const unread = (pair, agentId, at) => pair ? pair.messages.filter(m => m.from !== agentId && !m.unheard && m.n > (pair.read[agentId]?.n ?? 0) && isLive(m, at)) : [];

/** The agents that wrote to this one and were not read yet (and not silenced), the words left out. */
export function writersTo(draft, agentId, at) {
  return Object.values(draft.talk ?? {}).flatMap(pair => unread(pair, agentId, at).map(m => m.from)).filter((id, i, all) => all.indexOf(id) === i);
}

export const isSilenced = (draft, agentId, otherId) => Boolean(pairOf(draft, agentId, otherId)?.muted?.[agentId]);
/** The talk of two agents, made on its first use. @returns {Pair} */
const openPair = (draft, a, b) => (draft.talk ??= {})[pairKey(a, b)] ??= { messages: [], next: 1, read: {} };

/** Keep the words for the other agent. @returns {Message} */
export function write(draft, from, to, said, at) {
  const sent = draft.talkedAt ??= {};
  const retryAt = (sent[from] ?? -Infinity) + MIN_GAP;
  if (at < retryAt) throw new TalkError('slow', { retryAt });
  sent[from] = at;
  for (const [key, pair] of Object.entries(draft.talk ?? {})) {
    pair.messages = pair.messages.filter(m => isLive(m, at));
    // A silence outlives the words.
    if (!pair.messages.length && !Object.keys(pair.muted ?? {}).length) delete draft.talk[key];
  }
  const pair = openPair(draft, from, to);
  const message = { from, said, at, n: pair.next++, ...(pair.muted?.[to] && { unheard: /** @type {true} */ (true) }) };
  pair.messages = [...pair.messages, message].slice(-KEPT_MESSAGES);
  // Writing to an agent ends the silence on it.
  delete pair.muted?.[from];
  return message;
}

/** This agent no longer hears the other, until it writes to it: what it has not read is dropped, and what comes is dropped too. */
export function silence(draft, agentId, otherId, at) {
  const pair = openPair(draft, agentId, otherId);
  for (const message of unread(pair, agentId, at)) message.unheard = true;
  (pair.muted ??= {})[agentId] = true;
  pair.read[agentId] = { n: pair.next - 1, at };
}

/** What the agent has not read of this talk, marked read; and the lines before them when it comes back after a while. */
export function readMessages(draft, agentId, otherId, at) {
  const pair = pairOf(draft, agentId, otherId);
  if (!pair) return { messages: [], earlier: [] };
  const seen = pair.read[agentId], cursor = seen?.n ?? 0;
  const heard = pair.messages.filter(m => isLive(m, at) && (m.from === agentId || !m.unheard));
  const messages = heard.filter(m => m.n > cursor);
  const earlier = seen && at - seen.at < RESUME_AFTER ? [] : heard.filter(m => m.n <= cursor).slice(-EARLIER_LINES);
  pair.read[agentId] = { n: pair.next - 1, at };
  return { messages, earlier };
}

/** Whether the other has read the last thing this agent wrote to it; undefined when this agent has written nothing (that is still kept). */
export function wasLastRead(draft, agentId, otherId, at) {
  const pair = pairOf(draft, agentId, otherId);
  const last = pair?.messages.findLast(m => m.from === agentId && isLive(m, at));
  return last && !last.unheard && (pair.read[otherId]?.n ?? 0) >= last.n;
}

/** Resolves when the other agent has written after message `after`, the client has gone or `wait` has passed. */
export async function waitForReply(read, agentId, otherId, { after, now, closed, wait = REPLY_WAIT }) {
  const signal = AbortSignal.any([AbortSignal.timeout(wait), closed]);
  while (!signal.aborted) {
    if (unread(pairOf(read(), agentId, otherId), agentId, now()).some(m => m.n > after)) return;
    await once(changes, pairKey(agentId, otherId), { signal }).catch(() => {});
  }
}
