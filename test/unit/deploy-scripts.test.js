// The deploy helpers are plain bash; these tests run them against a temporary state folder. GNU tar and find only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const deploy = new URL('../../deploy/', import.meta.url).pathname;
const options = { skip: process.platform !== 'linux' && 'needs GNU tar and find' };
const temp = t => {
  const dir = mkdtempSync(join(tmpdir(), 'bit4i-deploy-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const bash = (script, env = {}) => spawnSync('bash', ['-c', script], { encoding: 'utf8', env: { ...process.env, ...env } });
const envValue = (dir, text, key) => {
  writeFileSync(join(dir, 'env'), text);
  return bash(`. ${deploy}lib.sh; env_value ${join(dir, 'env')} ${key}`);
};

/** A state folder in the shape the server writes: map, history snapshot and log at one revision. */
function stateFolder(dir) {
  const data = join(dir, 'data');
  mkdirSync(join(data, 'history'), { recursive: true });
  writeFileSync(join(data, 'map.json'), '{"a":1}\n');
  writeFileSync(join(data, 'history', '000001.json'), '{"a":1}\n');
  writeFileSync(join(data, 'history', 'log.json'), '[{"rev":1}]');
  return data;
}
// The installed service runs /usr/bin/node; a test machine may have Node elsewhere.
const backup = (data, dest, env = {}) => bash(`${deploy}backup.sh`, { BIT4I_DATA: data, BIT4I_BACKUP_DIR: dest, BIT4I_NODE: process.execPath, ...env });

test('Release_WithoutTheOfficeItsPicturesShow_StopsBeforeItBuilds', t => {
  const result = bash(`${deploy}release.sh`, { BIT4I_OFFICE: '', BIT4I_RELEASE_OUT: join(temp(t), 'out') });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /BIT4I_OFFICE/);
});

test('EnvValue_TrimsWhitespaceLikeSystemd', options, t => {
  const dir = temp(t);
  assert.equal(envValue(dir, 'BIT4I_PORT=8080  \n', 'BIT4I_PORT').stdout, '8080');
  assert.equal(envValue(dir, 'BIT4I_PORT=   8080\t\n', 'BIT4I_PORT').stdout, '8080');
  assert.equal(envValue(dir, 'BIT4I_X="a b"  \n', 'BIT4I_X').stdout, 'a b');
  assert.equal(envValue(dir, 'BIT4I_X=1\nBIT4I_X=2\n', 'BIT4I_X').stdout, '2');
});

test('EnvValue_RejectsFormsItCannotReadTheSameWay', options, t => {
  const dir = temp(t);
  for (const line of ['BIT4I_X=a\\ b', 'BIT4I_X="open', 'BIT4I_X=close"', 'BIT4I_X="']) {
    const result = envValue(dir, line + '\n', 'BIT4I_X');
    assert.notEqual(result.status, 0, line);
    assert.match(result.stderr, /BIT4I_X/);
  }
});

test('Backup_DefaultDestinationIsSharedWithTheInstaller', options, () => {
  assert.equal(bash(`. ${deploy}lib.sh; printf %s "$BACKUP_DIR_DEFAULT"`).stdout, '/var/backups/bit4i');
  for (const script of ['backup.sh', 'install.sh']) {
    const text = readFileSync(deploy + script, 'utf8');
    assert.match(text, /\$\{?BACKUP_DIR_DEFAULT\}?/, script);
    assert.ok(!text.includes('/var/backups/bit4i'), script + ' repeats the default');
  }
});

test('Backup_WritesAPrivateArchiveOfACommittedState', options, t => {
  const dir = temp(t), data = stateFolder(dir), dest = join(dir, 'out');
  mkdirSync(dest);
  chmodSync(dest, 0o755);
  const result = backup(data, dest);
  assert.equal(result.status, 0, result.stderr);
  const [archive] = readdirSync(dest);
  assert.match(archive, /^bit4i-.*\.tar\.gz$/);
  assert.equal(statSync(join(dest, archive)).mode & 0o077, 0, 'no group or other access');
});

test('Backup_RefusesADestinationInsideTheStateFolder', options, t => {
  const dir = temp(t), data = stateFolder(dir);
  for (const dest of [join(data, 'backups'), join(data, 'x', '..', 'backups'), data]) {
    const result = backup(data, dest);
    assert.notEqual(result.status, 0, dest);
    assert.match(result.stderr, /inside the state folder/);
  }
  assert.deepEqual(readdirSync(data).sort(), ['history', 'map.json'], 'nothing was created in the state folder');
});

test('Backup_RetriesWhenTarSeesAFileChange', options, t => {
  const dir = temp(t), data = stateFolder(dir), dest = join(dir, 'out'), fake = join(dir, 'bin');
  mkdirSync(fake);
  // The first tar call reports "file changed as we read it" (exit 1) after the state really changed.
  writeFileSync(join(fake, 'tar'), `#!/bin/bash\nif [ ! -e "${dir}/seen" ]; then touch "${dir}/seen"; echo '{"b":2}' > "${data}/comments.json"; exit 1; fi\nexec /usr/bin/tar "$@"\n`);
  chmodSync(join(fake, 'tar'), 0o755);
  const result = backup(data, dest, { PATH: `${fake}:${process.env.PATH}` });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readdirSync(dest).length, 1);
});

test('Backup_FailsOnARealTarError', options, t => {
  const dir = temp(t), data = stateFolder(dir), dest = join(dir, 'out'), fake = join(dir, 'bin');
  mkdirSync(fake);
  writeFileSync(join(fake, 'tar'), '#!/bin/bash\nexit 2\n');
  chmodSync(join(fake, 'tar'), 0o755);
  const result = backup(data, dest, { PATH: `${fake}:${process.env.PATH}` });
  assert.notEqual(result.status, 0);
  assert.deepEqual(readdirSync(dest), [], 'no partial archive is left');
});

test('Backup_WaitsForTheMapToBeAtItsCommittedRevision', options, t => {
  const dir = temp(t), data = stateFolder(dir), dest = join(dir, 'out');
  // Mid-commit: the map is already the next revision while the log still names the previous one.
  writeFileSync(join(data, 'map.json'), '{"a":2}\n');
  const finish = spawnSync('bash', ['-c', `(sleep 1; echo '{"a":2}' > "${data}/history/000002.json"; echo '[{"rev":1},{"rev":2}]' > "${data}/history/log.json") >/dev/null 2>&1 &`]);
  assert.equal(finish.status, 0);
  const result = backup(data, dest);
  assert.equal(result.status, 0, result.stderr);
  const unpack = join(dir, 'unpack');
  mkdirSync(unpack);
  assert.equal(spawnSync('tar', ['-C', unpack, '-xzf', join(dest, readdirSync(dest)[0])]).status, 0);
  assert.equal(readFileSync(join(unpack, 'history', 'log.json'), 'utf8').includes('"rev":2'), true, 'the archive holds the completed commit');
});

test('Backup_WaitsForTheFirstLogWhenASnapshotExistsWithoutOne', options, t => {
  const dir = temp(t), data = stateFolder(dir), dest = join(dir, 'out');
  // The first commit writes the snapshot and the map before it creates the log.
  rmSync(join(data, 'history', 'log.json'));
  const finish = spawnSync('bash', ['-c', `(sleep 1; echo '[{"rev":1}]' > "${data}/history/log.json") >/dev/null 2>&1 &`]);
  assert.equal(finish.status, 0);
  const result = backup(data, dest);
  assert.equal(result.status, 0, result.stderr);
  const unpack = join(dir, 'unpack');
  mkdirSync(unpack);
  assert.equal(spawnSync('tar', ['-C', unpack, '-xzf', join(dest, readdirSync(dest)[0])]).status, 0);
  assert.equal(readFileSync(join(unpack, 'history', 'log.json'), 'utf8').includes('"rev":1'), true);
});

test('Backup_TakesAFreshStateFolderWithNoCommitsYet', options, t => {
  const dir = temp(t), dest = join(dir, 'out'), data = join(dir, 'data');
  mkdirSync(join(data, 'history'), { recursive: true });
  writeFileSync(join(data, 'map.json'), '{}\n');
  assert.equal(backup(data, dest).status, 0);
});

/** Run harden.sh with stub ufw, sshd, systemctl, ip and id that log their arguments. */
function harden(t, { hasTailscale = true, rootLogin = "no" } = {}) {
  const dir = temp(t);
  const bin = join(dir, "bin");
  mkdirSync(bin);
  const log = join(dir, "log");
  const stub = (name, body) => { writeFileSync(join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> ${log}\n${body}\n`); chmodSync(join(bin, name), 0o755); };
  stub("id", "echo 0");
  stub("ip", hasTailscale ? "exit 0" : "exit 1");
  // Like the real sshd -T, the matching line comes first and many follow, so a grep that stops early breaks the pipe.
  stub("sshd", `[ "$1" = -T ] && { echo "permitrootlogin ${rootLogin}"; exec seq 1 1000000; }; exit 0`);
  stub("systemctl", "exit 0");
  stub("ufw", "exit 0");
  const dropin = join(dir, "10-bit4i.conf");
  const result = spawnSync("bash", [`${deploy}harden.sh`], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, BIT4I_SSHD_DROPIN: dropin } });
  const calls = (() => { try { return readFileSync(log, "utf8"); } catch { return ""; } })();
  return { result, calls, dropin };
}

test("Harden_OnATailnetServer_DeniesIncomingButTheTailnetAndForbidsRootLogin", options, t => {
  const { result, calls, dropin } = harden(t);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(dropin, "utf8"), "PermitRootLogin no\n");
  const ufw = calls.split("\n").filter(line => line.startsWith("ufw "));
  assert.deepEqual(ufw, ["ufw default deny incoming", "ufw default allow outgoing", "ufw allow in on tailscale0", "ufw allow 41641/udp", "ufw --force enable", "ufw status verbose"]);
  assert.ok(calls.indexOf("systemctl reload ssh") < calls.indexOf("ufw --force enable"), "sshd is checked and reloaded before the firewall closes");
});

test("Harden_WithoutTheTailscaleInterface_RefusesBeforeTouchingAnything", options, t => {
  const { result, calls } = harden(t, { hasTailscale: false });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /no tailscale0 interface/);
  assert.doesNotMatch(calls, /ufw|sshd|systemctl/);
});

test("Harden_WhenSshdStillAllowsRoot_StopsBeforeTheFirewall", options, t => {
  const { result, calls } = harden(t, { rootLogin: "prohibit-password" });
  assert.notEqual(result.status, 0);
  assert.doesNotMatch(calls, /ufw/);
});
