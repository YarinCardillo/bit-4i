// `npm start` on a fresh copy of the repository, from nothing to an agent that changes the map.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lockDataFolder } from '../../server/data-lock.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const COPIED = ['scripts', 'server', 'src', 'offices', 'package.json', 'index.html', 'admin.html', 'pages.html', 'join.html', 'vite.config.js'];
const START_MS = 15_000;

const freePort = () => new Promise(resolve => {
  const probe = createServer().listen(0, '127.0.0.1', () => { const { port } = /** @type {any} */ (probe.address()); probe.close(() => resolve(port)); });
});

/** A clone with its packages and a build newer than its sources; no my-office, no data. */
async function clone(t, { isBuilt = true, hasPackages = true } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bit4i-start-'));
  for (const name of COPIED) cpSync(join(ROOT, name), join(dir, name), { recursive: true });
  mkdirSync(join(dir, 'public'));
  if (hasPackages) symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'));
  if (isBuilt) {
    mkdirSync(join(dir, 'dist'));
    for (const page of ['index.html', 'admin.html', 'pages.html', 'join.html']) writeFileSync(join(dir, 'dist', page), '<!DOCTYPE html><title>bit-4i</title><head></head><body></body>');
    writeFileSync(join(dir, 'dist/version.json'), '{"id":"test"}');
  }
  const [port, adminPort] = [await freePort(), await freePort()];
  const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(BIT4I|RESEND|CLOUDFLARE)_|^JOURNAL_STREAM$/.test(name)));
  const env = { ...inherited, BIT4I_PORT: String(port), BIT4I_ADMIN_PORT: String(adminPort), BIT4I_WEATHER_URL: '' };
  const command = [process.execPath, [join(dir, 'scripts/start.mjs')]];
  const running = new Set();
  async function end(proc, signal) {
    running.delete(proc);
    if (proc.exitCode !== null) return;
    proc.kill(signal);
    await new Promise(resolve => proc.once('exit', resolve));
  }
  t.after(async () => {
    for (const proc of running) await end(proc);
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, port, adminPort, env, path: name => join(dir, name),
    fail: (extra = {}) => spawnSync(command[0], command[1], { env: { ...env, ...extra }, encoding: 'utf8', timeout: START_MS }),
    async start(extra = {}) {
      const proc = spawn(command[0], command[1], { env: { ...env, ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
      running.add(proc);
      let out = '', errors = '';
      proc.stderr.on('data', chunk => { errors += chunk; });
      await new Promise((resolve, reject) => {
        proc.stdout.on('data', chunk => { out += chunk; if (/claude mcp add.*\n/.test(out)) resolve(); });
        proc.once('exit', code => reject(new Error(`exit ${code}: ${errors}`)));
        setTimeout(() => reject(new Error('no lines: ' + out + errors)), START_MS).unref();
      });
      return { lines: () => out.trimEnd().split('\n'), errors: () => errors,
        adminLink: /http:\S+\/admin\/once\/[\w-]+/.exec(out)?.[0],
        stop: signal => end(proc, signal) };
    } };
}

const mode = path => (statSync(path).mode & 0o777).toString(8);

test('Start_AFreshClone_MakesItsOfficeAndSecretsAndPrintsThreeLines', async t => {
  const c = await clone(t), run = await c.start();
  const office = `http://127.0.0.1:${c.port}/`, lines = run.lines();
  assert.equal(lines.length, 3);
  assert.ok(lines[0].includes(office));
  assert.ok(lines[1].includes(`http://127.0.0.1:${c.adminPort}/admin/once/`));
  assert.ok(lines[2].includes(`claude mcp add --transport http bit4i ${office}mcp`));
  assert.equal(run.errors(), '');

  assert.equal(JSON.parse(readFileSync(c.path('my-office/office.json'), 'utf8')).access, 'invite');
  assert.deepEqual(readdirSync(c.path('my-office')).sort(), readdirSync(c.path('offices/demo')).sort());
  const secrets = ['secret', 'admin-token'].map(name => readFileSync(c.path('data/' + name), 'utf8').trim());
  for (const secret of secrets) { assert.match(secret, /^[0-9a-f]{64}$/); assert.ok(!lines.join().includes(secret)); }
  assert.notEqual(secrets[0], secrets[1]);
  assert.equal(mode(c.path('data')), '700');
  for (const file of ['secret', 'admin-token', 'map.json']) assert.equal(mode(c.path('data/' + file)), '600', file);

  assert.equal((await fetch(office)).status, 401, 'by invite until the file says otherwise');
});

test('Start_AdminLink_SignsInOnceAndOnlyOnTheAdminAddress', async t => {
  const c = await clone(t), { adminLink } = await c.start();
  const admin = `http://127.0.0.1:${c.adminPort}`, key = new URL(adminLink).pathname;
  const open = url => fetch(url, { redirect: 'manual' });
  assert.equal((await open(`http://127.0.0.1:${c.port}${key}`)).status, 404);
  assert.deepEqual((await open(admin + '/admin/once/wrong')).headers.getSetCookie(), []);
  const first = await open(adminLink);
  assert.deepEqual([first.status, first.headers.get('location'), first.headers.get('cache-control')], [303, '/admin', 'no-store']);
  const cookie = first.headers.getSetCookie()[0].split(';')[0];
  assert.equal((await fetch(admin + '/admin/api/state', { headers: { cookie } })).status, 200);
  assert.deepEqual((await open(adminLink)).headers.getSetCookie(), []);
});

test('Start_Again_ChangesNothingThatExistsAndReadsTheEditedFile', async t => {
  const c = await clone(t), first = await c.start();
  await first.stop();
  const file = c.path('my-office/office.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), name: 'Northwind', access: 'open' }));
  const kept = ['my-office/office.json', 'my-office/map.json', 'data/secret', 'data/admin-token', 'data/map.json'];
  const before = kept.map(name => readFileSync(c.path(name), 'utf8'));
  const second = await c.start();
  assert.deepEqual(kept.map(name => readFileSync(c.path(name), 'utf8')), before);
  assert.notEqual(second.adminLink, first.adminLink);
  const { office } = await (await fetch(`http://127.0.0.1:${c.port}/api/map`)).json();
  assert.equal(office.name, 'Northwind');
});

test('Start_AnAgentChangesTheMapAndUndoesIt', async t => {
  const c = await clone(t);
  await c.start();
  const bit4i = (...args) => spawnSync(process.execPath, [c.path('scripts/bit4i.mjs'), ...args], { encoding: 'utf8',
    env: { ...c.env, BIT4I_URL: `http://127.0.0.1:${c.adminPort}`, BIT4I_ADMIN_TOKEN: readFileSync(c.path('data/admin-token'), 'utf8').trim() } });
  const zone = JSON.parse(readFileSync(c.path('my-office/map.json'), 'utf8')).zones[0].name;
  writeFileSync(c.path('ops.json'), JSON.stringify([{ op: 'add', zone, entry: { id: 'new-plant', kind: 'plant', label: 'New plant', pos: [1, 0, 1], rot: 0 } }]));
  assert.match(bit4i('apply', c.path('ops.json')).stdout, /applied 1 ops, rev 1/);
  assert.match(bit4i('blocks', '--near', '1,1').stdout, /new-plant/);
  assert.match(bit4i('restore', '0').stdout, /restored rev 0, now rev 2/);
  assert.doesNotMatch(bit4i('blocks', '--near', '1,1').stdout, /new-plant/);
  assert.match(bit4i('restore').stderr, /usage: restore <rev>/);
});

test('Start_WhatStopsIt_IsASentenceThatSaysWhatToDo', async t => {
  const sentence = ({ status, stderr }, expected) => {
    assert.equal(status, 1);
    assert.match(stderr, expected);
    assert.doesNotMatch(stderr, /\n\s+at /, 'no stack');
  };
  const c = await clone(t);
  const holder = createServer().listen(c.port, '127.0.0.1');
  await new Promise(resolve => holder.once('listening', resolve));
  sentence(c.fail(), new RegExp(`Port ${c.port} is in use.*BIT4I_DATA=\\S+ BIT4I_PORT=`, 's'));
  await new Promise(resolve => holder.close(resolve));

  writeFileSync(c.path('my-office/office.json'), '{ "name": "North" }');
  sentence(c.fail(), /my-office has mistakes:\n\s+office\.json: location must be/);

  writeFileSync(c.path('data/secret'), '');
  sentence(c.fail(), /data\/secret.*backup.*delete/s);

  const manifest = JSON.parse(readFileSync(c.path('package.json'), 'utf8'));
  writeFileSync(c.path('package.json'), JSON.stringify({ ...manifest, engines: { node: '>=99.1' } }));
  sentence(c.fail(), /needs Node 99\.1 or newer.*nodejs\.org/s);

  sentence((await clone(t, { hasPackages: false })).fail(), /npm install/);
});

test('Start_ASecondServerOnTheSameData_IsRefusedUntilTheFirstIsGone', async t => {
  const c = await clone(t), first = await c.start();
  const others = { BIT4I_PORT: String(await freePort()), BIT4I_ADMIN_PORT: String(await freePort()) };
  const { status, stderr } = c.fail(others);
  assert.equal(status, 1);
  assert.match(stderr, /already used by .*process \d+.*BIT4I_DATA=/s);
  assert.doesNotMatch(stderr, /\n\s+at /, 'no stack');
  const second = await c.start({ ...others, BIT4I_DATA: c.path('data-2') });
  await second.stop();

  // A copy of the folder, taken while its server runs, is another office's.
  cpSync(c.path('data'), c.path('data-3'), { recursive: true });
  await (await c.start({ ...others, BIT4I_DATA: c.path('data-3') })).stop();

  await first.stop('SIGKILL');
  await (await c.start()).stop();
});

test('DataLock_OfAProcessThatIsGone_IsTakenOverAlsoWhenItsPidLivesAgain', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bit4i-lock-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const left = [`server.${process.ppid}.another-start.${statSync(dir).ino}.lock`, `server.${process.pid}.another-start.${statSync(dir).ino}.lock`];
  for (const name of left) writeFileSync(join(dir, name), '');
  assert.equal(lockDataFolder(dir), undefined);
  const [own, ...rest] = readdirSync(dir);
  assert.deepEqual(rest, []);
  assert.ok(own.startsWith(`server.${process.pid}.`) && !left.includes(own));
});

test('Start_ABuildOlderThanTheSources_IsMadeAgain', async t => {
  const c = await clone(t);
  // Stands in for Vite: the real build takes seconds and has its own checks.
  rmSync(c.path('node_modules'));
  mkdirSync(c.path('node_modules'));
  for (const name of readdirSync(join(ROOT, 'node_modules'))) if (name !== 'vite') symlinkSync(join(ROOT, 'node_modules', name), c.path('node_modules/' + name));
  mkdirSync(c.path('node_modules/vite/bin'), { recursive: true });
  writeFileSync(c.path('node_modules/vite/bin/vite.js'), "require('fs').writeFileSync('built', 'x'); require('fs').writeFileSync('dist/version.json', '{\"id\":\"new\"}');");
  await (await c.start()).stop();
  assert.equal(existsSync(c.path('built')), false, 'a current build is kept');
  const later = new Date(Date.now() + 60_000);
  utimesSync(c.path('src/main.js'), later, later);
  await (await c.start()).stop();
  assert.equal(existsSync(c.path('built')), true);
});

test('Start_AnErrorPage_ShowsNoPathOfTheMachine', async t => {
  const c = await clone(t);
  await c.start({ NODE_ENV: 'development' });
  const res = await fetch(`http://127.0.0.1:${c.port}/invito/%E0%A4%A`), page = await res.text();
  assert.equal(res.status, 400);
  assert.doesNotMatch(page, /node_modules|\.js|\n\s+at /);
});

test('Start_UnderSystemd_KeepsTheAdminLinkOutOfTheLog', async t => {
  const c = await clone(t), run = await c.start({ JOURNAL_STREAM: '8:1' });
  assert.equal(run.adminLink, undefined);
  assert.match(run.lines()[1], /\/admin .*data\/admin-token/);
});

test('Start_WithAStateFolder_MakesMyOfficeAndDataThereAndNotInTheClone', async t => {
  const c = await clone(t), state = c.path('state');
  mkdirSync(state);
  await (await c.start({ BIT4I_STATE: state })).stop();
  for (const name of ['my-office/office.json', 'data/secret', 'data/admin-token', 'data/map.json']) assert.ok(existsSync(join(state, name)), name);
  assert.equal(existsSync(c.path('data')) || existsSync(c.path('my-office')), false);
});

test('Start_WhenTheLogIsKept_LeavesTheAdminLinkOut', async t => {
  const c = await clone(t), run = await c.start({ BIT4I_LOG_IS_KEPT: '1' });
  assert.equal(run.adminLink, undefined);
  assert.match(run.lines()[1], /\/admin .*data\/admin-token/);
  assert.ok(!run.lines().join().includes(readFileSync(c.path('data/admin-token'), 'utf8').trim()));
});

// A container publishes the admin port to the host's loopback, which only reaches a listener that is not bound to the
// container's own loopback: the address is a setting, and without it nothing but this computer can reach the page.
test('Start_AdminListener_IsOnLoopbackUnlessAnAddressIsGiven', async t => {
  const hasIpv6 = await new Promise(resolve => { const probe = createServer().listen(0, '::1', () => probe.close(() => resolve(true))); probe.once('error', () => resolve(false)); });
  if (!hasIpv6) return t.skip('no IPv6 loopback on this machine');
  const reaches = async c => (await fetch(`http://[::1]:${c.adminPort}/admin`).then(() => true, () => false));
  const standard = await clone(t);
  await standard.start();
  assert.equal(await reaches(standard), false);
  assert.equal((await fetch(`http://127.0.0.1:${standard.adminPort}/admin`)).status, 200);
  const given = await clone(t);
  await given.start({ BIT4I_ADMIN_HOST: '::1' });
  assert.equal(await reaches(given), true);
});
