// The editor write gate: locked by default, open on an explicitly private host, token-only otherwise; the game needs a token.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AUTHOR } from '../../src/editor/api.js';

const STARTUP_TIMEOUT_MS = 10_000;
const PRIVATE = { BIT4I_PRIVATE: '1' };
const SERVER = new URL('../../server/server.js', import.meta.url).pathname;

function launch(t, env) {
  const dir = mkdtempSync(join(tmpdir(), 'bit4i-gate-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, 'dist'));
  writeFileSync(join(dir, 'dist', 'index.html'), '<!DOCTYPE html><title>bit-4i</title>');
  const rest = { ...process.env };
  delete rest.BIT4I_ADMIN_TOKEN;
  delete rest.BIT4I_INSTANCE;
  delete rest.BIT4I_PRIVATE;
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...rest, BIT4I_HOST: '127.0.0.1', BIT4I_PORT: '0', BIT4I_DATA: join(dir, 'data'), BIT4I_DIST: join(dir, 'dist'), BIT4I_WEATHER_URL: '', ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  t.after(() => proc.exitCode === null && proc.kill());
  let stderr = '';
  proc.stderr.on('data', chunk => { stderr += chunk; });
  const started = new Promise((resolve, reject) => {
    proc.stdout.on('data', chunk => {
      const match = /on (http:\/\/[\d.]+:\d+)/.exec(String(chunk));
      if (match) resolve(match[1]);
    });
    proc.on('exit', code => reject(Object.assign(new Error(`server exited with ${code}`), { code, stderr })));
    setTimeout(() => reject(new Error('server did not start within 10 s')), STARTUP_TIMEOUT_MS).unref();
  });
  return { started, stderr: () => stderr };
}

test('NoTokenNoPrivateMode_WritesStayLocked', async (t) => {
  const base = await launch(t, {}).started;
  assert.equal((await (await fetch(base + '/api/map')).json()).canEdit, false);
  assert.equal((await fetch(base + '/api/history')).status, 403);
});

test('PrivateModeWithoutAdminToken_EditorCanWrite', async (t) => {
  const base = await launch(t, PRIVATE).started;
  assert.equal((await (await fetch(base + '/api/map')).json()).canEdit, true);
  assert.equal((await fetch(base + '/api/history')).status, 200);
  const saved = await fetch(base + '/api/comments', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ author: AUTHOR, text: 'Check the seat', pos: [0, 0, 0] })
  });
  assert.equal(saved.status, 200);
});

test('WithAdminToken_OnlyTheHeaderCanWrite', async (t) => {
  const base = await launch(t, { BIT4I_ADMIN_TOKEN: 'test-only-admin-token' }).started;
  assert.equal((await (await fetch(base + '/api/map')).json()).canEdit, false);
  assert.equal((await fetch(base + '/api/history')).status, 403);
  const admin = { authorization: 'Bearer test-only-admin-token' };
  assert.equal((await (await fetch(base + '/api/map', { headers: admin })).json()).canEdit, true);
  assert.equal((await fetch(base + '/api/history', { headers: admin })).status, 200);
});

test('GameOnWithoutAdminToken_ServerRefusesToStart', async (t) => {
  const server = launch(t, { BIT4I_INSTANCE: join(tmpdir(), 'bit4i-gate-unused-instance.js') });
  const error = await server.started.then(() => null, e => e);
  assert.ok(error, 'the server must not start');
  assert.notEqual(error.code, 0);
  assert.match(server.stderr(), /BIT4I_ADMIN_TOKEN/);
});

test('PrivateMode_WritesThatAreNotJsonAreRefused', async (t) => {
  // A page on another origin can send a simple (text/plain) POST without a preflight; JSON writes need one.
  const base = await launch(t, PRIVATE).started;
  const forged = await fetch(base + '/api/history/0/restore', {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ author: AUTHOR })
  });
  assert.equal(forged.status, 400);
  const comment = await fetch(base + '/api/comments', {
    method: 'POST', body: JSON.stringify({ author: AUTHOR, text: 'Forged', pos: [0, 0, 0] })
  });
  assert.equal(comment.status, 400);
});
