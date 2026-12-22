import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { mapDate } from './clock-events.js';
import { seedTeamOrder } from './team-standings.js';

const RECEIPT_TTL = 30 * 24 * 60 * 60 * 1000;
// A DELETE is retried within minutes; a day covers any client backoff, and bounds one receipt per disconnect.
const DISCONNECT_RECEIPT_TTL = 24 * 60 * 60 * 1000;
// A contact, a chess step, a talk step and a digest never replay, and an intent is retried within minutes: an agent that picks the same
// simple id again the next day must act, not read yesterday's answer.
const SHORT_RECEIPT_TTL = 60 * 60 * 1000;
const retentionOf = key => key.startsWith('disconnect:') ? DISCONNECT_RECEIPT_TTL : /^((contact|chess|talk):|\["(intent|digest)")/.test(key) ? SHORT_RECEIPT_TTL : RECEIPT_TTL;

export class ReceiptConflict extends Error {}

/** Record neutral facts in transaction order, including both participants of a visit. */
export function appendEvent(draft, at, agents, place, kind, data) {
  const event = { seq: ++draft.seq, at, ...mapDate(at, draft.zone), agents, ...(place && { place }), kind, data };
  draft.events.push(event);
  return event;
}

async function replace(path, text) {
  const temp = path + '.tmp';
  try {
    // A leftover file keeps its old mode, so every replacement starts from a fresh owner-only file.
    await rm(temp, { force: true });
    await writeFile(temp, text, { flush: true, mode: 0o600, flag: 'wx' });
    await rename(temp, path);
  } catch (error) {
    await rm(temp, { force: true });
    throw error;
  }
}

/** Open one serialized writer per game directory. The initial checkpoint applies only to a new game. */
export async function openGameStore({ directory, zone, checkpoint = Date.now(), notify = undefined }) {
  await mkdir(directory, { recursive: true });
  const path = join(directory, 'game.json');
  let state;
  try {
    state = JSON.parse(await readFile(path, 'utf8'));
    await chmod(path, 0o600);
    // A snapshot left half-written by an older version keeps its old mode.
    await rm(path + '.tmp', { force: true });
    if (seedTeamOrder(state.draft)) await replace(path, JSON.stringify(state));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    state = { draft: { agents: [], scripts: [], turns: [], pending: [], ledger: [], collections: {},
      events: [], presence: {}, checkpoint, seq: 0, teamOrder: [] }, receipts: {} };
    await replace(path, JSON.stringify(state));
  }

  let queue = Promise.resolve();
  /** Commit the change and its receipt together, or replay the original result. */
  function transact(key, payload, at, change) {
    async function run() {
      const receipt = Object.hasOwn(state.receipts, key) && state.receipts[key];
      if (receipt && receipt.at > at - retentionOf(key)) {
        if (!isDeepStrictEqual(receipt.payload, payload)) throw new ReceiptConflict('Key reused with different payload');
        return structuredClone(receipt.result);
      }

      const draft = structuredClone(state.draft);
      // The time zone belongs to the instance, not to the persisted draft.
      Object.defineProperty(draft, 'zone', { value: zone });
      const result = await change(draft);
      // A key older than the retention can no longer be replayed by a live client.
      const receipts = Object.fromEntries(Object.entries({ ...state.receipts, [key]: { at, payload, result } })
        .filter(([name, receipt]) => name === key || receipt.at > at - retentionOf(name)));
      const text = JSON.stringify({ draft, receipts });
      const committed = JSON.parse(text);
      await replace(path, text);
      state = committed;
      notify?.(state.draft.seq);
      return result;
    }
    queue = queue.then(run, run);
    return queue;
  }

  /** Read committed events strictly after a cursor, optionally for one participant. */
  function eventsAfter(seq, agentId) {
    return structuredClone(state.draft.events.filter((event) =>
      event.seq > seq && (agentId === undefined || event.agents.includes(agentId))));
  }

  return { transact, eventsAfter, snapshot: () => structuredClone(state.draft) };
}
