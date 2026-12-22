// `npm start`: from a clone to a running office with an admin (docs/start.md). It makes only what is missing: the build,
// my-office/ and the two secrets in data/. Every setting of the server (BIT4I_*) given in the environment wins.
// BIT4I_STATE puts my-office/ and data/ in another folder than the clone (the container's volume).
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_OFFICE } from '../server/default-office.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const BUILT_FROM = ['src', 'public', 'index.html', 'admin.html', 'pages.html', 'join.html', 'vite.config.js', 'package.json', 'server/model-version.js'];
const DEFAULT_PORT = 8080;
const FREE_PORT_EXAMPLE = 8090;
const SECOND_DATA_EXAMPLE = '../second-office/data';

function stop(message) {
  console.error(message);
  process.exit(1);
}

function checkNode() {
  const [major, minor] = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).engines.node.match(/\d+/g).map(Number);
  const [ownMajor, ownMinor] = process.versions.node.split('.').map(Number);
  if (ownMajor < major || ownMajor === major && ownMinor < minor) {
    stop(`bit-4i needs Node ${major}.${minor} or newer, and this is Node ${process.versions.node}. Install it from https://nodejs.org, then run npm start again.`);
  }
}

/** When a file, or anything in a folder, last changed. */
function changedAt(path) {
  const stat = statSync(path);
  return stat.isDirectory() ? Math.max(stat.mtimeMs, ...readdirSync(path).map(name => changedAt(join(path, name)))) : stat.mtimeMs;
}

function buildWhenOld() {
  const built = join(ROOT, 'dist/version.json'), vite = join(ROOT, 'node_modules/vite/bin/vite.js');
  if (!existsSync(join(ROOT, 'node_modules/express'))) stop('The packages are not installed. Run npm install, then npm start again.');
  if (existsSync(built) && statSync(built).mtimeMs >= Math.max(...BUILT_FROM.map(path => changedAt(join(ROOT, path))))) return;
  if (!existsSync(vite)) stop('The pages must be built and the build tool is not installed. Run npm install --include=dev, then npm start again.');
  console.error('Building the pages, a few seconds.');
  const { status, stdout, stderr } = spawnSync(process.execPath, [vite, 'build'], { cwd: ROOT, encoding: 'utf8' });
  if (status !== 0) stop(`${stdout}${stderr}\nThe build failed. If the sources are unchanged, run npm install and npm start again.`);
}

function makeOffice(folder) {
  if (existsSync(folder)) return;
  // Copied aside first: an interrupted copy never looks like an office.
  const copy = folder + '.new', file = join(copy, 'office.json');
  rmSync(copy, { recursive: true, force: true });
  cpSync(DEFAULT_OFFICE, copy, { recursive: true });
  const text = readFileSync(file, 'utf8');
  if (!JSON.parse(text).access) writeFileSync(file, text.replace('{', '{\n  "access": "invite",'));
  renameSync(copy, folder);
}

function ownSecret(folder, name) {
  const path = join(folder, name);
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 });
  const secret = readFileSync(path, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/.test(secret)) stop(`${path} is not a secret this command made. Put it back from a backup, or delete it to get a new one${name === 'secret' ? ' (everybody signs in again)' : ''}.`);
  return secret;
}

async function checkPort(port, host) {
  const probe = createServer().listen(Number(port), host);
  try { await once(probe, 'listening'); } catch (error) {
    if (error.code !== 'EADDRINUSE') throw error;
    stop(`Port ${port} is in use, perhaps by an office already started. Stop that program, or start a second office, on other ports and with its own data: BIT4I_DATA=${SECOND_DATA_EXAMPLE} BIT4I_PORT=${FREE_PORT_EXAMPLE} npm start`);
  }
  probe.close();
  await once(probe, 'close');
}

async function start() {
  checkNode();
  buildWhenOld();
  process.umask(0o077);
  const { env } = process;
  // Otherwise Express shows the stack, with this machine's paths, on an error page.
  env.NODE_ENV = 'production';
  const state = env.BIT4I_STATE ?? ROOT;
  env.BIT4I_DATA ??= join(state, 'data');
  mkdirSync(env.BIT4I_DATA, { recursive: true });
  if (!env.BIT4I_OFFICE) makeOffice(env.BIT4I_OFFICE = join(state, 'my-office'));
  env.BIT4I_SECRET ??= ownSecret(env.BIT4I_DATA, 'secret');
  env.BIT4I_ADMIN_TOKEN ??= ownSecret(env.BIT4I_DATA, 'admin-token');
  env.BIT4I_PORT ??= String(DEFAULT_PORT);
  env.BIT4I_ADMIN_PORT ??= String(Number(env.BIT4I_PORT) + 1);
  env.BIT4I_PUBLIC_URL ??= `http://127.0.0.1:${env.BIT4I_PORT}`;
  await checkPort(env.BIT4I_PORT, env.BIT4I_HOST ?? '127.0.0.1');
  await checkPort(env.BIT4I_ADMIN_PORT, env.BIT4I_ADMIN_HOST ?? '127.0.0.1');

  // The server announces its two addresses in its own words; the three lines below say them.
  const { log } = console;
  console.log = () => {};
  const { server, adminServer, createAdminLink } = await import('../server/server.js');
  await Promise.all([server, adminServer].map(each => each.listening || once(each, 'listening')));
  console.log = log;

  const { claudeCodeCommand } = await import('../src/join/content.js');
  const office = env.BIT4I_PUBLIC_URL.replace(/\/+$/, ''), admin = `http://127.0.0.1:${env.BIT4I_ADMIN_PORT}`;
  console.log(`Office  ${office}/`);
  // systemd and a container runtime keep what is printed: no way in goes there.
  if (env.JOURNAL_STREAM || env.BIT4I_LOG_IS_KEPT) console.log(`Admin   ${admin}/admin  (the token is in ${relative(process.cwd(), join(env.BIT4I_DATA, 'admin-token'))})`);
  // Safari drops a Secure cookie on a plain http address, 127.0.0.1 included.
  else console.log(`Admin   ${admin}${createAdminLink()}  (works once, for 15 minutes; not in Safari)`);
  console.log(`Agent   ${claudeCodeCommand(office + '/mcp')}  (any other MCP client: the same address)`);
}

await start().catch(error => {
  // A full disk or a folder that cannot be written says so by itself; anything else is a fault to report whole.
  if (!error.syscall) throw error;
  stop(`bit-4i could not start: ${error.message}`);
});
