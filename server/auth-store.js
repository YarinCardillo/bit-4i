import fs from 'node:fs';
import { dirname } from 'node:path';

/** In-memory adapter for tests and for instances that accept losing sign-ins on restart. */
export function createAuthMemoryStore() {
  let snapshot;
  return { load: () => snapshot && structuredClone(snapshot), save(next) { snapshot = structuredClone(next); } };
}

/** The new snapshot is already in place but its directory entry may not be durable: the state is the new one, not the old. */
export class AuthSnapshotReplacedError extends Error {
  constructor(cause) {
    super('Auth snapshot replaced but not confirmed durable', { cause });
    this.name = 'AuthSnapshotReplacedError';
  }
}

/** Write data to path when given, then flush it to disk; a directory is only flushed. */
function syncPath(path, data) {
  const fd = fs.openSync(path, data === undefined ? 'r' : 'w', 0o600);
  try {
    if (data !== undefined) {
      // writeSync may write fewer bytes than asked without failing.
      const bytes = Buffer.from(data);
      for (let written = 0; written < bytes.length;) written += fs.writeSync(fd, bytes, written);
    }
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * JSON file adapter, mode 0600, replaced atomically like the server's other data files.
 * shortcut: synchronous write on every change, fine for a few hundred small entries; batch if it grows.
 */
export function createAuthFileStore(path) {
  return {
    load() {
      try {
        return JSON.parse(fs.readFileSync(path, 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    },
    save(snapshot) {
      const tmp = `${path}.${process.pid}.tmp`;
      syncPath(tmp, JSON.stringify(snapshot));
      fs.renameSync(tmp, path);
      try {
        syncPath(dirname(path));
      } catch (error) {
        throw new AuthSnapshotReplacedError(error);
      }
    }
  };
}

/** Drop stored tokens and browser sessions whose actor fails keeps(actor); the clients stay. */
export function purgeAuthCredentials(store, keeps = /** @type {(actor: any) => boolean} */ (() => false)) {
  const saved = store.load();
  if (!saved) return;
  const kinds = ['refresh', 'access', 'browser'];
  const kept = Object.fromEntries(kinds.map(kind => [kind, (saved[kind] ?? []).filter(entry => keeps(entry.actor))]));
  if (kinds.some(kind => kept[kind].length !== (saved[kind]?.length ?? 0))) store.save({ ...saved, ...kept });
}
