import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

/** Asks a forked child to stop by closing its IPC channel, and kills it when it misses the deadline. */
export async function stopChild(child, graceMs) {
  const hasExited = () => child.exitCode !== null || child.signalCode !== null;
  if (hasExited()) return;
  const exited = once(child, 'exit');
  if (child.connected) child.disconnect();
  const cancel = new AbortController();
  const timedOut = delay(graceMs, true, { signal: cancel.signal }).catch(() => false);
  if (await Promise.race([exited.then(() => false), timedOut])) {
    child.kill('SIGKILL');
    await exited;
  }
  cancel.abort();
}
