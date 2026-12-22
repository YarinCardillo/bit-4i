// A real server process with the game on and invites required, the way the office machine runs it, for the browser tests.
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ADMIN_TOKEN = 'admin-token-for-e2e-only';
const STARTUP_TIMEOUT_MS = 30_000;
const MAIL_POLL_MS = 50;
const ROOT = new URL('../../', import.meta.url).pathname;

const freePort = () => new Promise((resolve, reject) => {
  const probe = createServer();
  probe.once('error', reject);
  probe.listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
});

/**
 * Start server.js on free ports, with the built dist/ of this checkout. Returns the public and admin addresses,
 * helpers for the admin session and invites, and stop(). The mail Approve sends is captured: mails() lists it.
 */
export async function startGameServer() {
  const dir = await mkdtemp(join(tmpdir(), 'bit4i-e2e-game-'));
  const [port, adminPort] = [await freePort(), await freePort()];
  const base = `http://127.0.0.1:${port}`;
  const admin = `http://127.0.0.1:${adminPort}`;
  const mailFile = join(dir, 'mail.jsonl');
  const instance = join(dir, 'instance.mjs');
  await writeFile(instance, "export const secret = 'e2e-only-instance-secret';\nexport const issuerUrl = 'https://private.invalid';\n");
  await writeFile(mailFile, '');
  const proc = spawn(process.execPath, ['--import', join(ROOT, 'test/support/fake-resend.js'), join(ROOT, 'server/server.js')], {
    stdio: ['ignore', 'pipe', 'inherit'],
    env: { ...process.env, BIT4I_PORT: String(port), BIT4I_ADMIN_PORT: String(adminPort), BIT4I_PUBLIC_URL: base, BIT4I_REQUIRE_INVITE: '1',
      BIT4I_DATA: join(dir, 'data'), BIT4I_INSTANCE: instance, BIT4I_ADMIN_TOKEN: ADMIN_TOKEN, BIT4I_WEATHER_URL: '',
      RESEND_API_KEY: 'fake', BIT4I_MAIL_FROM: 'bit-4i <test@example.test>', BIT4I_FAKE_MAIL_FILE: mailFile } });
  const stop = async () => { proc.kill(); await rm(dir, { recursive: true, force: true }); };
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the server did not start')), STARTUP_TIMEOUT_MS);
    let out = '';
    proc.stdout.on('data', chunk => { out += chunk; if (out.includes('admin page at') && out.includes(' on http')) { clearTimeout(timer); resolve(); } });
    proc.once('exit', code => reject(new Error('server exited with ' + code)));
  }).catch(async error => { await stop(); throw error; });

  const cookieOf = res => res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  async function adminSession() {
    const res = await fetch(admin + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: admin }, body: new URLSearchParams({ token: ADMIN_TOKEN }) });
    return cookieOf(res);
  }
  async function createInviteLink(fields = {}) {
    const res = await fetch(admin + '/admin/invites', { method: 'POST', redirect: 'manual', headers: { origin: admin, cookie: await adminSession() }, body: new URLSearchParams(fields) });
    return base + /\/invito\/[\w-]+/.exec(await res.text())[0];
  }
  const mails = async () => (await readFile(mailFile, 'utf8')).split('\n').filter(Boolean).map(line => JSON.parse(line));
  return { base, admin, adminToken: ADMIN_TOKEN, adminSession, createInviteLink, mails, stop };
}

/** Answer the mail that asks whether an address typed on an invite is theirs; returns once a yes is saved. */
export async function confirmAddress(server) {
  const readLink = async () => /http\S+\/invit\w\/[\w-]+/.exec((await server.mails()).at(-1)?.text)?.[0];
  while (!await readLink()) await new Promise(resolve => setTimeout(resolve, MAIL_POLL_MS));
  const res = await fetch(await readLink(), { method: 'POST', headers: { origin: server.base }, body: new URLSearchParams({ answer: 'yes' }) });
  if (!res.ok) throw new Error('the address was not confirmed: ' + res.status);
}

/** Accept a new player's invite and wait for the agent setup page. */
export async function joinWithInvite(page, link, name, email) {
  await page.goto(link);
  await page.getByLabel('Your name').fill(name);
  // An invite mailed to an approved requester already has the address and does not ask.
  if (email) await page.getByLabel('Work email').fill(email);
  await page.getByRole('button', { name: 'Join' }).click();
  await page.waitForURL(url => url.pathname === '/entra');
}
