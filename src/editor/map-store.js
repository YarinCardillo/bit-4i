// The editor's copy of the map: local edits applied at once and sent to the server in order,
// undo and redo, and the changes others (the agent) make, merged in when nothing is in flight.
import { applyOps, locate } from '../shared/map-ops.js';
import { text } from '../ui/strings.js';

const RETRY_MS = [1000, 2000, 5000, 10000];

/** Ids added, changed or removed between two versions of the map. */
export function diffMaps(before, after) {
  const index = (map) => new Map(map.zones.flatMap((z) => z.blocks.map((b) => [b.id, b])));
  const a = index(before);
  const b = index(after);
  const changed = [];
  for (const [id, entry] of b) if (!a.has(id) || JSON.stringify(a.get(id)) !== JSON.stringify(entry)) changed.push(id);
  const removed = [...a.keys()].filter((id) => !b.has(id));
  return { changed, removed };
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('./api.js').createApi>} deps.api
 * @param {(change: { changed: string[], removed: string[], remote: boolean, author?: string }) => void} deps.onChange
 * @param {(status: { state: 'saved'|'saving'|'offline'|'error'|'signin', pending: number, message?: string }) => void} deps.onStatus
 */
export function createMapStore({ api, onChange, onStatus }) {
  let map = null;
  let rev = 0;
  const undoStack = [];
  const redoStack = [];
  const pending = [];
  let sending = false;
  let hasRejectedEdits = false;
  let resyncWanted = false;
  let resyncAuthor;

  const status = (state, message) => onStatus({ state, pending: pending.length, message });
  const idsOf = (ops) => {
    const changed = new Set();
    const removed = new Set();
    for (const op of ops) {
      const id = op.op === 'add' ? op.entry.id : op.id;
      if (op.op === 'remove') { removed.add(id); changed.delete(id); } else { changed.add(id); removed.delete(id); }
    }
    return { changed: [...changed], removed: [...removed] };
  };

  async function flush() {
    if (sending) return;
    sending = true;
    let attempt = 0;
    while (pending.length) {
      status('saving');
      try {
        ({ rev } = await api.postOps(pending[0]));
        pending.shift();
        attempt = 0;
      } catch (error) {
        if (error.status === 400) {
          // The server refused the batch: someone changed the same block. Take the server's map.
          hasRejectedEdits = true;
          pending.shift();
          status('error', text('saveRefused').replace('{error}', error.message));
          resyncWanted = true;
          continue;
        }
        // The admin session ended: keep the queue and retry, so signing in again from another tab saves it.
        if (error.status === 401) status('signin', attempt === 0 ? text('saveSignedOutQueued') : undefined);
        else status('offline');
        await new Promise((r) => setTimeout(r, RETRY_MS[Math.min(attempt++, RETRY_MS.length - 1)]));
      }
    }
    sending = false;
    if (resyncWanted && !(await resync(resyncAuthor))) return;
    status('saved');
  }

  function apply(ops, { record }) {
    const inverse = applyOps(map, ops);
    if (record) {
      undoStack.push({ ops, inverse });
      redoStack.length = 0;
    }
    onChange({ ...idsOf(ops), remote: false });
    pending.push(ops);
    flush();
    return inverse;
  }

  /** Fetches the server's map and reports what differs from the local one. False if offline. */
  async function resync(author) {
    let fresh;
    try {
      fresh = await api.getMap();
    } catch {
      resyncWanted = true;
      status('offline');
      return false;
    }
    resyncWanted = false;
    resyncAuthor = undefined;
    const change = diffMaps(map, fresh.map);
    map = fresh.map;
    rev = fresh.rev;
    hasRejectedEdits = false;
    if (change.changed.length || change.removed.length) onChange({ ...change, remote: true, author });
    return true;
  }

  return {
    get map() { return map; },
    get rev() { return rev; },
    /** The queue keeps the active write until its response arrives. */
    get hasUnsavedChanges() { return pending.length > 0 || hasRejectedEdits; },
    get canUndo() { return undoStack.length > 0; },
    get canRedo() { return redoStack.length > 0; },

    /** Starts from a map already fetched from the server. */
    init(initialMap, initialRev) {
      map = initialMap;
      rev = initialRev;
      status('saved');
    },

    /** Applies ops locally (throws MapOpError if invalid), records them for undo, saves them. */
    commit(ops) {
      apply(ops, { record: true });
    },

    entry(id) {
      return locate(map, id)?.entry ?? null;
    },

    undo() {
      const step = undoStack.pop();
      if (!step) return false;
      try {
        apply(step.inverse, { record: false });
        redoStack.push(step);
        return true;
      } catch {
        // The blocks it touched were changed by someone else since: that step is gone.
        status('error', text('undoStale'));
        return false;
      }
    },

    redo() {
      const step = redoStack.pop();
      if (!step) return false;
      try {
        apply(step.ops, { record: false });
        undoStack.push(step);
        return true;
      } catch {
        status('error', text('redoStale'));
        return false;
      }
    },

    /** A change made elsewhere: merge it once local edits are saved. */
    async remoteChanged(event) {
      if (event.rev <= rev) return;
      resyncAuthor = event.author;
      if (sending || pending.length) { resyncWanted = true; return; }
      if (await resync(event.author)) status('saved');
    }
  };
}
