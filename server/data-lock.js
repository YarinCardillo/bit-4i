import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const LOCK = /^server\.(\d+)\..*\.lock$/;

/** What tells a process from a later one with the same pid: when it started. Null when none lives, '' where nothing tells. */
function startOf(pid) {
  try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return null; }
  try {
    if (process.platform === 'linux') {
      // After the name, which may hold spaces and brackets: the state, then the start in ticks since this boot 19 fields on.
      const fields = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1).split(' ');
      return fields[0] === 'Z' ? null : `${readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim()}-${fields[19]}`;
    }
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', env: { ...process.env, LC_ALL: 'C', TZ: 'UTC' }, stdio: ['ignore', 'pipe', 'ignore'] })
      .trim().replace(/\W+/g, '-');
  } catch { return ''; }
}

/**
 * Claims the data folder for this process: a file named after its pid and its start, which nothing has to remove, since a dead
 * process holds nothing. Returns the pid of a living server that has the folder, or undefined once it is ours.
 * Each writes its own file first and looks at the others after, so two that start together never both go on.
 * shortcut: two containers do not see each other's processes; compare a heartbeat in the file if an office ever runs that way.
 */
export function lockDataFolder(folder) {
  mkdirSync(folder, { recursive: true });
  // The folder's own number: a copy of it, taken while its server runs, is free.
  const nameOf = (pid, start) => `server.${pid}.${start}.${statSync(folder).ino}.lock`;
  const own = nameOf(process.pid, startOf(process.pid));
  writeFileSync(join(folder, own), '', { mode: 0o600 });
  for (const name of readdirSync(folder)) {
    const pid = Number(LOCK.exec(name)?.[1]);
    if (!pid || name === own) continue;
    const start = startOf(pid);
    if (start !== null && name === nameOf(pid, start)) {
      rmSync(join(folder, own));
      return pid;
    }
    rmSync(join(folder, name), { force: true });
  }
}
