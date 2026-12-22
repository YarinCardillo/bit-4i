import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { stopChild } from '../../scripts/stop-child.mjs';

const GRACE_MS = 200;
const IGNORES_DISCONNECT = 'process.on("disconnect", () => {}); setInterval(() => {}, 1000); process.send("up");';
const EXITS_ON_DISCONNECT = 'process.on("disconnect", () => process.exit(0)); setInterval(() => {}, 1000); process.send("up");';

async function launch(code) {
  const child = spawn(process.execPath, ['-e', code], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  await once(child, 'message');
  return child;
}

test('StopChild_ChildIgnoringDisconnect_IsKilledAfterGrace', { timeout: 10_000 }, async () => {
  const child = await launch(IGNORES_DISCONNECT);
  await stopChild(child, GRACE_MS);
  assert.equal(child.signalCode, 'SIGKILL');
});

test('StopChild_ChildExitingOnDisconnect_IsNotKilled', { timeout: 10_000 }, async () => {
  const child = await launch(EXITS_ON_DISCONNECT);
  await stopChild(child, GRACE_MS);
  assert.equal(child.exitCode, 0);
});
