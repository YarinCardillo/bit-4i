import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { drawOptions, drawsReport, isOverBudget, withBrowserLock } from '../../scripts/draws.mjs';

test('draws uses Playwright Chromium and no lock by default', () => {
  const { launch, lock } = drawOptions({}, 'linux');
  assert.equal(launch.executablePath, undefined);
  assert.equal(lock, undefined);
  assert.ok(launch.args.includes('--use-angle=swiftshader'));
  assert.ok(launch.args.includes('--enable-unsafe-swiftshader'));
});

test('draws uses the supplied executable and lock paths on Metal', () => {
  const env = { BIT4I_CHROMIUM: 'custom browser', BIT4I_BROWSER_LOCK: 'browser.lock' };
  const { launch, lock } = drawOptions(env, 'darwin');
  assert.equal(launch.executablePath, env.BIT4I_CHROMIUM);
  assert.equal(lock, env.BIT4I_BROWSER_LOCK);
  assert.deepEqual(launch.args, ['--use-angle=metal']);
  assert.deepEqual(launch.ignoreDefaultArgs, ['--enable-unsafe-swiftshader']);
});

test('draws skips locking when no path is supplied', async () => {
  assert.equal(await withBrowserLock(undefined, async () => 42), 42);
});

test('draws rejects a held lock and releases its own lock on failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'bit4i-draws-test-'));
  const lock = join(directory, 'browser.lock');
  try {
    await assert.rejects(withBrowserLock(lock, async () => {
      await assert.rejects(withBrowserLock(lock, () => assert.fail('lock was acquired twice')), /already held/);
      throw new Error('measurement failed');
    }), /measurement failed/);
    assert.equal(await withBrowserLock(lock, async () => 42), 42);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('draws fails a peak at exactly the ceiling and passes one below it', () => {
  assert.equal(isOverBudget({ a: 299, b: 250 }), false);
  assert.equal(isOverBudget({ a: 299, b: 300 }), true);
});

test('draws reports the whole-office TV phase as information that never fails the budget', () => {
  const ok = drawsReport({ '12:00': 250 }, { '12:00': 388 });
  assert.equal(ok.isOver, false);
  assert.match(ok.line, /12:00 250 .*whole-office TV, informational, not budgeted: 12:00 388/);
  assert.deepEqual(ok.json.wide, { '12:00': 388 });
  assert.equal(drawsReport({ '12:00': 300 }, { '12:00': 100 }).isOver, true);
});

const { isolatedServerEnv, clockInitScript } = await import('../../scripts/draws-game.mjs');

test('draws:game drops deployment settings and keeps the browser selection', () => {
  const env = isolatedServerEnv({ BIT4I_PUBLIC_URL: 'https://x.test', BIT4I_REQUIRE_INVITE: '1', BIT4I_ADMIN_PORT: '1',
    BIT4I_CHROMIUM: 'browser', BIT4I_BROWSER_LOCK: 'lock', PATH: '/bin' });
  assert.deepEqual(env, { BIT4I_CHROMIUM: 'browser', BIT4I_BROWSER_LOCK: 'lock', PATH: '/bin' });
});

test('draws:game keeps the real clock after the fake frames replace performance.now', async () => {
  const { runInNewContext } = await import('node:vm');
  const sandbox = { performance: { now: () => 7 } };
  sandbox.window = sandbox;
  runInNewContext(clockInitScript(), sandbox);
  assert.equal(sandbox.performance.now(), 0);
  assert.equal(sandbox.__realNow(), 7);
});
