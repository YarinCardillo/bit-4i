import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';

const PAGE = '<!DOCTYPE html><title>bit-4i</title>';
const INSTANCE = `
export const secret = 'test-only-instance-secret';
export const issuerUrl = 'https://game.test';
export const sendLink = async () => {};
export const instance = { allowedDomains: ['example.test'] };
`;

async function startServer(t, { trustProxy, auth = false, isPageUnreadable = false, log } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'bit4i-startup-'));
  const previous = process.env;
  let server;
  t.after(async () => {
    process.env = previous;
    if (server?.listening) await new Promise(resolve => server.close(resolve));
    await rm(dir, { recursive: true });
  });
  // A directory in the page's place makes reading it fail with something other than a missing file.
  if (isPageUnreadable) await mkdir(join(dir, 'index.html'));
  else await writeFile(join(dir, 'index.html'), PAGE);
  if (log) {
    await mkdir(join(dir, 'data', 'history'), { recursive: true });
    await writeFile(join(dir, 'data', 'history', 'log.json'), JSON.stringify(log));
  }
  process.env = { ...previous, BIT4I_ADMIN_TOKEN: 'test-only-admin-token', BIT4I_HOST: '127.0.0.1',
    BIT4I_PORT: '0', BIT4I_DATA: join(dir, 'data'), BIT4I_DIST: dir, BIT4I_WEATHER_URL: '' };
  delete process.env.BIT4I_INSTANCE;
  delete process.env.BIT4I_TRUST_PROXY;
  if (auth) {
    process.env.BIT4I_INSTANCE = join(dir, 'instance.mjs');
    await writeFile(process.env.BIT4I_INSTANCE, INSTANCE);
  }
  if (trustProxy) process.env.BIT4I_TRUST_PROXY = trustProxy;
  const entry = new URL('../../server/server.js', import.meta.url);
  entry.searchParams.set('test', dir);
  ({ server } = await import(entry.href));
  if (!server.listening) await once(server, 'listening');
  return 'http://127.0.0.1:' + server.address().port;
}

const authRequests = [
  ['/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }],
  ['/token', { method: 'POST', body: new URLSearchParams() }],
  ['/authorize', {}]
];

async function remaining(base, path, options, address) {
  const headers = new Headers(options.headers);
  if (address) headers.set('x-forwarded-for', address);
  const response = await fetch(base + path, { ...options, headers });
  await response.text();
  const count = response.headers.get('ratelimit-remaining');
  assert.ok(count, path + ' should have a rate limiter');
  return Number(count);
}

for (const trustProxy of [undefined, '1']) {
  const key = trustProxy ? 'ForwardedAddress' : 'SocketAddress';
  test(`OAuthRateLimits_WithTrustProxy${trustProxy ? 'On' : 'Off'}_Use${key}`, { timeout: 10_000 }, async t => {
    const base = await startServer(t, { trustProxy, auth: true });
    for (const [path, options] of authRequests) {
      const request = address => remaining(base, path, options, address);
      const first = await request(trustProxy ? '192.0.2.1' : undefined);
      assert.equal(await request('192.0.2.1'), first - 1, path);
      assert.equal(await request('192.0.2.2'), trustProxy ? first : first - 2, path);
    }
  });
}

test('OAuthRateLimits_WithTrustProxyOn_CountTheLastForwardedAddressWhateverComesFirst', { timeout: 10_000 }, async t => {
  const base = await startServer(t, { trustProxy: '1', auth: true });
  for (const [path, options] of authRequests) {
    const first = await remaining(base, path, options, '1.2.3.4, 192.0.2.1');
    assert.equal(await remaining(base, path, options, '5.6.7.8, 192.0.2.1'), first - 1, path);
    assert.equal(await remaining(base, path, options, '1.2.3.4, 192.0.2.2'), first, path);
  }
});

test('MapOps_FromAnEditorOpenSinceAnOlderVersion_AreTakenUnderTheIdOfItsHistory', { timeout: 10_000 }, async t => {
  const base = await startServer(t, { log: [{ rev: 1, author: 'older-id', at: '2026-01-01T00:00:00.000Z', count: 1 }] });
  const { map } = await (await fetch(base + '/api/map')).json(), { id } = map.zones[1].blocks[0];
  const edit = author => fetch(base + '/api/map/ops', { method: 'POST', headers: { authorization: 'Bearer test-only-admin-token', 'content-type': 'application/json' },
    body: JSON.stringify({ author, ops: [{ op: 'update', id, set: { pos: [3, 0, 3] } }] }) });
  assert.equal((await edit('older-id')).status, 200);
  assert.equal((await edit('nobody')).status, 400);
});

test('PageGzip_IsComputedOnceAtStartupAndReusedAcrossRequests', { timeout: 10_000 }, async t => {
  const compress = t.mock.method(zlib, 'gzipSync');
  syncBuiltinESMExports();
  t.after(() => {
    compress.mock.restore();
    syncBuiltinESMExports();
  });

  const base = await startServer(t);
  const startupCalls = compress.mock.callCount();
  for (const [path, encoding] of [['/', 'gzip'], ['/index.html', 'gzip'], ['/', 'identity']]) {
    const response = await fetch(base + path, { headers: { 'accept-encoding': encoding } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-encoding'), encoding === 'gzip' ? 'gzip' : null);
    assert.equal(response.headers.get('vary'), 'accept-encoding');
    assert.equal(await response.text(), PAGE);
  }
  assert.equal(compress.mock.callCount(), 1, 'compress exactly once across all requests');
  assert.equal(startupCalls, 1, 'compress before serving requests');
});

test('MapGzip_IsMadeOnceForEveryRequestUntilTheMapChanges', { timeout: 10_000 }, async t => {
  const compress = t.mock.method(zlib, 'deflateRawSync');
  syncBuiltinESMExports();
  t.after(() => {
    compress.mock.restore();
    syncBuiltinESMExports();
  });
  const base = await startServer(t);
  for (let i = 0; i < 3; i++) assert.ok((await (await fetch(base + '/api/map')).json()).map.zones);
  const LARGE = 50_000;
  assert.equal(compress.mock.calls.filter(({ arguments: [text] }) => text.length > LARGE).length, 1);
});

test('UnreadablePage_LeavesApiRoutesUpAndFailsOnlyThePage', { timeout: 10_000 }, async t => {
  const base = await startServer(t, { isPageUnreadable: true });
  assert.equal((await fetch(base + '/api/map')).status, 200);
  assert.equal((await fetch(base + '/')).status, 500);
});
