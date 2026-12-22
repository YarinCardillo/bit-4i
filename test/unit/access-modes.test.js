// Who can do what in each access mode, asked from outside to a real server: a stranger, an invited person, somebody of an
// allowed domain, a removed person and an agent. The mail goes to a file (test/support/fake-resend.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadOffice, OFFICE_DIR } from '../../server/office.js';
import { networkOf } from '../../server/network.js';
import { pageData } from '../support/page-data.js';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PUBLIC = 'https://game.example';
const ADMIN_TOKEN = 'admin-token-for-tests-only';
const CALLBACK = 'http://127.0.0.1:43111/callback';
const START_MS = 15_000;

/** A copy of the bundled office with these fields in its office.json. */
function officeFolder(dir, fields) {
  const office = join(dir, 'office'), file = join(office, 'office.json');
  cpSync(OFFICE_DIR, office, { recursive: true });
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), ...fields }));
  return office;
}

/** Start a server on this folder; `restart(fields, env)` starts it again on the same data. */
async function serve(t, fields, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'bit4i-access-'));
  const mailFile = join(dir, 'mail.jsonl');
  mkdirSync(join(dir, 'dist'));
  for (const page of ['index.html', 'pages.html']) writeFileSync(join(dir, 'dist', page), '<!DOCTYPE html><title>bit-4i</title><head></head><body></body>');
  writeFileSync(mailFile, '');
  let proc;
  const stop = async () => { if (proc.exitCode === null) { proc.kill(); await new Promise(resolve => proc.once('exit', resolve)); } };
  t.after(async () => { await stop(); rmSync(dir, { recursive: true, force: true }); });
  async function start(fields, env) {
    const inherited = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(BIT4I|RESEND|CLOUDFLARE)_/.test(name)));
    proc = spawn(process.execPath, ['--import', join(ROOT, 'test/support/fake-resend.js'), join(ROOT, 'server/server.js')], { stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...inherited, BIT4I_PORT: '0', BIT4I_ADMIN_PORT: '0', BIT4I_DATA: join(dir, 'data'), BIT4I_DIST: join(dir, 'dist'), BIT4I_OFFICE: officeFolder(dir, fields), BIT4I_WEATHER_URL: '',
        BIT4I_PUBLIC_URL: PUBLIC, BIT4I_ADMIN_TOKEN: ADMIN_TOKEN, BIT4I_SECRET: 'test-only-secret', BIT4I_TRUST_PROXY: '1', BIT4I_FAKE_MAIL_FILE: mailFile,
        RESEND_API_KEY: 'fake', BIT4I_MAIL_FROM: 'office@example.test', ...env } });
    let out = '', errors = '';
    proc.stderr.on('data', chunk => { errors += chunk; });
    const { base, admin } = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('the server did not start: ' + errors)), START_MS);
      proc.stdout.on('data', chunk => {
        out += chunk;
        const base = /on (http:\/\/[\d.]+:\d+)/.exec(out)?.[1], admin = /admin page at (http:\/\/[\d.]+:\d+)/.exec(out)?.[1];
        if (base && admin) { clearTimeout(timer); resolve({ base, admin }); }
      });
      proc.once('exit', code => { clearTimeout(timer); reject(new Error(`server exited with ${code}: ${errors}`)); });
    });
    const signIn = await fetch(admin + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: admin }, body: new URLSearchParams({ token: ADMIN_TOKEN }) });
    const cookie = signIn.headers.getSetCookie()[0].split(';')[0];
    Object.assign(h, { base, admin, cookie, errors: () => errors });
  }
  const h = {
    base: '', admin: '', cookie: '', errors: () => '',
    async restart(fields, env = {}) { await stop(); await start(fields, env); },
    get: (path, cookie = '', ip = '198.18.0.1') => fetch(h.base + path, { redirect: 'manual', headers: { cookie, 'x-forwarded-for': ip } }),
    status: async (path, cookie) => { const res = await h.get(path, cookie); await res.body?.cancel(); return res.status; },
    form: (path, fields, cookie = '', ip = '198.18.0.1') => fetch(h.base + path, { method: 'POST', redirect: 'manual', headers: { origin: PUBLIC, cookie, 'x-forwarded-for': ip }, body: new URLSearchParams(fields) }),
    /** The answer leaves before the address is looked up: one more round trip lets the server finish. */
    async ask(email, ip) {
      const answer = await (await h.form('/request-access', { email, lang: 'en' }, '', ip)).text();
      await h.status('/favicon.svg');
      return answer;
    },
    manage: (path, fields = {}) => fetch(h.admin + path, { method: 'POST', redirect: 'manual', headers: { origin: h.admin, cookie: h.cookie }, body: new URLSearchParams(fields) }),
    state: async () => (await fetch(h.admin + '/admin/api/state', { headers: { cookie: h.cookie } })).json(),
    mails: () => readFileSync(mailFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)),
    mailTo: email => h.mails().filter(mail => mail.to[0] === email).map(mail => /\/invito\/[\w-]+/.exec(mail.text)[0]),
    /** Open a link with a name (and an address, for a link copied by hand): the browser's cookie, or undefined when refused. */
    async join(path, name = 'Mara Rossi', email) {
      const res = await h.form(path, { name, ...(email && { email }) });
      return res.status === 303 ? res.headers.getSetCookie().find(cookie => cookie.startsWith('__Host-owner=')).split(';')[0] : undefined;
    },
    invite: async () => new URL((await (await h.manage('/admin/invites')).json()).link).pathname,
    async remove(email) {
      const { accounts } = await h.state();
      await h.manage(`/admin/accounts/${accounts.find(account => account.email === email).id}/revoke`);
    }
  };
  await start(fields, env);
  return h;
}

/** Connect an agent with this browser's session; returns call(method), the HTTP status of an MCP request, or the page shown instead of the consent. */
async function connectAgent(h, cookie) {
  const { client_id } = await (await fetch(h.base + '/register', { method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none', client_name: '<img src=x onerror=alert(1)>' }) })).json();
  const verifier = randomBytes(32).toString('base64url');
  const shown = await h.get('/authorize?' + new URLSearchParams({ client_id, redirect_uri: CALLBACK, response_type: 'code', state: 's',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' }), cookie);
  const html = await shown.text(), data = pageData(html);
  assert.ok(!html.includes('<img src=x'), 'the name an app gives itself is data, never markup');
  if (data.page !== 'consent') return { page: data };
  const back = await h.form('/consent', { flow: data.flow, name: 'Quill' }, cookie);
  const code = new URL(back.headers.get('location')).searchParams.get('code');
  const tokens = await (await fetch(h.base + '/token', { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', client_id, code, code_verifier: verifier, redirect_uri: CALLBACK }) })).json();
  return { call: async method => {
    const res = await fetch(h.base + '/mcp', { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', authorization: 'Bearer ' + tokens.access_token },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: {} }) });
    await res.text();
    return res.status;
  } };
}

const WATCHING = ['/', '/api/map', '/api/game'];
const statuses = (h, cookie) => Promise.all(WATCHING.map(path => h.status(path, cookie)));
const pending = async h => (await h.state()).requests.map(request => request.email);

test('Invite_StrangerWaits_InvitedPersonAndTheirAgentComeIn_RemovedOnesDoNot', async t => {
  const h = await serve(t, { access: 'invite' });
  assert.deepEqual(await statuses(h), [401, 401, 401]);
  await h.ask('stranger@firm.test');
  assert.deepEqual([await pending(h), h.mails()], [['stranger@firm.test'], []]);
  assert.equal((await connectAgent(h)).page.page, 'gate');

  const cookie = await h.join(await h.invite(), 'Mara Rossi', 'mara@firm.test');
  assert.deepEqual(await statuses(h, cookie), [200, 200, 200]);
  const agent = await connectAgent(h, cookie);
  assert.equal(await agent.call('tools/list'), 200);

  await h.remove('mara@firm.test');
  assert.deepEqual(await statuses(h, cookie), [401, 401, 401]);
  assert.equal(await agent.call('tools/list'), 401);
  assert.deepEqual((await h.state()).access, { mode: 'invite', source: 'office.json', domains: [], hasMail: true, isStopped: false });
});

test('GameWithoutAnInstanceModuleAndNoAccessNamed_IsByInvite', async t => {
  const h = await serve(t, {});
  assert.deepEqual(await statuses(h), [401, 401, 401]);
  assert.equal((await h.state()).access.mode, 'invite');
});

test('Domains_AnAddressOfTheListComesInByMail_TheOthersAsk', async t => {
  const h = await serve(t, { access: 'domains', allowedDomains: ['Firm.test'] });
  assert.deepEqual(await statuses(h), [401, 401, 401]);
  await h.ask('Mara@FIRM.test');
  const [link] = h.mailTo('mara@firm.test');
  const cookie = await h.join(link);
  assert.deepEqual(await statuses(h, cookie), [200, 200, 200]);
  const agent = await connectAgent(h, cookie);
  assert.equal(await agent.call('tools/list'), 200);
  assert.equal(await h.join(link), undefined, 'the link works once');

  const others = ['a@other.test', 'a@sub.firm.test', 'a@evilfirm.test', 'a@firm.test.evil.test', 'mara+2@firm.test'];
  for (const email of others) await h.ask(email);
  assert.deepEqual((await pending(h)).sort(), [...others].sort());
  assert.equal(h.mails().length, 1);

  // One approval lets one person in, not their whole company: the list is the file's.
  const { requests } = await h.state();
  await h.manage(`/admin/requests/${requests.find(request => request.email === 'a@other.test').id}/approve`);
  await h.ask('b@other.test');
  assert.deepEqual([h.mailTo('a@other.test').length, h.mailTo('b@other.test').length], [1, 0]);

  await h.remove('mara@firm.test');
  await h.ask('mara@firm.test', '198.18.0.2');
  assert.equal(h.mailTo('mara@firm.test').length, 1, 'a removed person gets no new link');
  assert.deepEqual(await statuses(h, cookie), [401, 401, 401]);
  assert.equal(await agent.call('tools/list'), 401);
});

test('Open_AnybodyWatches_AVerifiedAddressTakesPart_ARemovedPersonOnlyWatches', async t => {
  const h = await serve(t, { access: 'open' });
  assert.deepEqual(await statuses(h), [200, 200, 200]);
  assert.equal((await (await h.get('/api/map')).json()).canEdit, false);
  for (const path of ['/api/comments', '/api/history']) assert.equal(await h.status(path), 403, path);
  assert.equal((await fetch(h.base + '/api/map/ops', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 403);
  assert.equal((await fetch(h.base + '/mcp', { method: 'POST' })).status, 401);
  assert.equal(await h.status('/admin'), 404);
  const stranger = (await connectAgent(h)).page;
  assert.deepEqual([stranger.page, stranger.isOpen], ['gate', true]);

  await h.ask('mara.rossi@firm.test');
  const [link] = h.mailTo('mara.rossi@firm.test');
  assert.equal(await h.join(link, '<b>Mara</b>'), undefined, 'a name is plain characters');
  const cookie = await h.join(link, 'Mara');
  const agent = await connectAgent(h, cookie);
  assert.equal(await agent.call('tools/list'), 200);
  assert.equal((await (await h.get('/api/game', cookie)).json()).you.hasAgent, true);
  for (const path of [...WATCHING, '/api/game/offerings', '/entra']) {
    assert.doesNotMatch(await (await h.get(path)).text(), /firm\.test|mara\.rossi/i, path);
  }

  await h.remove('mara.rossi@firm.test');
  assert.equal(await agent.call('tools/list'), 401);
  assert.equal((await (await h.get('/api/game', cookie)).json()).agentId, undefined);
  await h.ask('mara.rossi@firm.test', '198.18.0.2');
  assert.equal(h.mailTo('mara.rossi@firm.test').length, 1, 'no new link');
});

test('InvitePage_WhereAnybodyWatches_SuggestsNoNameAndSaysWhoSeesIt', async t => {
  const h = await serve(t, { access: 'open' });
  const ask = async email => { await h.ask(email); return h.mailTo(email)[0]; };
  const link = await ask('mara.rossi@firm.test');
  const page = pageData(await (await h.get(link)).text());
  assert.deepEqual([page.name, page.isNamePublic], [undefined, true]);
  const refused = pageData(await (await h.form(link, { name: '<b>' })).text());
  assert.deepEqual([refused.errorKey, refused.isNamePublic], ['nameRefused', true]);

  await h.restart({ access: 'open', showOwnerFirstName: false });
  assert.equal(pageData(await (await h.get(link)).text()).isNamePublic, undefined, 'where first names do not show');
  await h.restart({ access: 'domains', allowedDomains: ['firm.test'] });
  const colleague = pageData(await (await h.get(await ask('luca.bianchi@firm.test'))).text());
  assert.deepEqual([colleague.name, colleague.isNamePublic], ['Luca Bianchi', undefined]);
});

test('Open_StoppingSignUps_WorksAtOnceAndOnlyOnNewPeople', async t => {
  const h = await serve(t, { access: 'open' });
  await h.ask('member@firm.test');
  await h.join(h.mailTo('member@firm.test')[0]);
  await h.ask('late@firm.test');
  assert.equal((await h.manage('/admin/sign-ups', { stopped: '1' })).status, 303);
  assert.equal((await h.state()).access.isStopped, true);
  const [late] = h.mailTo('late@firm.test');
  assert.equal(await h.status(late), 404, 'a link already sent stops too');
  assert.equal(await h.join(late), undefined);
  await h.ask('new@firm.test');
  assert.deepEqual([h.mailTo('new@firm.test'), await pending(h)], [[], ['new@firm.test']]);
  assert.ok(await h.join(await h.invite(), 'Guest', 'guest@firm.test'), 'the admin still invites');

  await h.restart({ access: 'open' });
  assert.equal((await h.state()).access.isStopped, true, 'a restart keeps it');
  await h.ask('member@firm.test');
  assert.equal(h.mailTo('member@firm.test').length, 2, 'who is in still signs in');
  await h.manage('/admin/sign-ups', { stopped: '0' });
  assert.ok(await h.join(late));
});

test('Open_ARefusedOrRemovedPerson_CannotUseALinkSentBefore', async t => {
  const h = await serve(t, { access: 'open' });
  const idOf = async email => (await h.state()).requests.find(request => request.email === email).id;
  await h.ask('luca@firm.test');
  const [luca] = h.mailTo('luca@firm.test');
  await h.manage('/admin/sign-ups', { stopped: '1' });
  await h.ask('luca@firm.test');
  await h.manage(`/admin/requests/${await idOf('luca@firm.test')}/reject`);
  // An approved person who comes in by a copied link instead, and is then removed.
  await h.ask('mara@firm.test');
  await h.manage(`/admin/requests/${await idOf('mara@firm.test')}/approve`);
  await h.manage('/admin/sign-ups', { stopped: '0' });
  assert.equal(await h.status(luca), 404);
  assert.equal(await h.join(luca), undefined, 'a refused person does not come in with an older link');
  const [mara] = h.mailTo('mara@firm.test');
  assert.ok(await h.join(await h.invite(), 'Mara Rossi', 'mara@firm.test'));
  await h.remove('mara@firm.test');
  assert.equal(await h.status(mara), 404);
  assert.equal(await h.join(mara), undefined, 'a removed person does not come back with an older link');
  const { invites } = await h.state();
  assert.deepEqual(invites.filter(invite => invite.email).map(invite => invite.state), ['revoked', 'revoked']);
});

test('SignUps_StopNeedsTheAdminsSessionAndPage', async t => {
  const h = await serve(t, { access: 'open' });
  const post = headers => fetch(h.admin + '/admin/sign-ups', { method: 'POST', redirect: 'manual', headers, body: new URLSearchParams({ stopped: '1' }) });
  assert.equal((await post({ origin: h.admin })).status, 401);
  assert.equal((await post({ origin: 'https://evil.test', cookie: h.cookie })).status, 403);
  assert.equal((await h.form('/admin/sign-ups', { stopped: '1' }, h.cookie)).status, 404);
  assert.equal((await h.state()).access.isStopped, false);
});

test('Open_ClosedAgain_OldLinksAndUnfinishedSignUpsDoNotComeIn', async t => {
  const h = await serve(t, { access: 'open' });
  await h.ask('late@firm.test');
  const [link] = h.mailTo('late@firm.test');
  await h.restart({ access: 'invite' });
  assert.equal(await h.join(link), undefined);
  await h.ask('late@firm.test');
  assert.deepEqual([h.mailTo('late@firm.test').length, await pending(h)], [1, ['late@firm.test']]);
});

test('Open_NewAccounts_AreLimitedByNetworkWithTheSameAnswer', async t => {
  const h = await serve(t, { access: 'open' });
  const answers = new Set();
  // One IPv6 network hands out addresses without end.
  for (let i = 0; i < 25; i++) answers.add(await h.ask(`p${i}@firm.test`, `2001:db8:1:2::${i + 1}`));
  assert.equal(h.mails().length, 20);
  answers.add(await h.ask('other@firm.test', '2001:db8:1:3::1'));
  assert.equal(h.mailTo('other@firm.test').length, 1);
  assert.equal(answers.size, 1);
});

test('Open_ANewcomerOverTheLimit_WaitsForTheAdminInstead', async t => {
  const h = await serve(t, { access: 'open' });
  for (let i = 0; i < 22; i++) await h.ask(`p${i}@firm.test`, `2001:db8:1:2::${i + 1}`);
  await h.ask('p0@firm.test', '2001:db8:1:2::1');
  assert.deepEqual((await pending(h)).sort(), ['p20@firm.test', 'p21@firm.test'], 'who was just mailed does not wait');
  await h.ask('p20@firm.test', '2001:db8:1:3::1');
  assert.equal(h.mailTo('p20@firm.test').length, 1, 'asking again where there is room still works');
  assert.deepEqual(await pending(h), ['p21@firm.test']);
  // The daily cap of stored requests holds for them too.
  for (let i = 0; i < 55; i++) await h.ask(`q${i}@firm.test`, `2001:db8:1:2::1${i}`);
  assert.equal((await pending(h)).length, 49);
});

test('Open_AWatchersCallsAndStreams_AreLimitedByNetwork', async t => {
  const h = await serve(t, { access: 'open' });
  const hang = new AbortController();
  t.after(() => hang.abort());
  const stream = ip => fetch(h.base + '/api/events', { headers: { 'x-forwarded-for': ip }, signal: hang.signal });
  // Held until the end: a response nobody refers to is collected, which closes its stream.
  const open = [];
  for (let i = 0; i < 20; i++) open.push(await stream('198.18.0.1'));
  assert.deepEqual(new Set(open.map(response => response.status)), new Set([200]));
  assert.equal((await stream('198.18.0.1')).status, 429);
  assert.equal((await stream('198.18.0.2')).status, 200);
  const seen = new Set();
  for (let i = 0; i < 26; i++) for (const status of await Promise.all(Array.from({ length: 50 }, () => h.status('/api/comments')))) seen.add(status);
  assert.deepEqual([...seen], [403, 429]);
  assert.equal((await h.get('/api/map', '', '198.18.0.2')).status, 200);
  assert.equal(open.length, 20);
});

test('WithoutAMailSender_DomainsAndOpenSaySoAtTheStartAndPeopleWaitForTheAdmin', async t => {
  const noMail = { RESEND_API_KEY: '', BIT4I_MAIL_FROM: '' };
  const h = await serve(t, { access: 'domains', allowedDomains: ['firm.test'] }, noMail);
  assert.match(h.errors(), /"domains".*mail sender/);
  await h.ask('mara@firm.test');
  assert.deepEqual(await pending(h), ['mara@firm.test']);
  const { requests } = await h.state();
  const { link } = await (await h.manage(`/admin/requests/${requests[0].id}/approve`)).json();
  assert.ok(await h.join(new URL(link).pathname), 'the copied link works');

  await h.restart({ access: 'open' }, noMail);
  assert.match(h.errors(), /"open".*mail sender/);
  assert.deepEqual(await statuses(h), [200, 200, 200]);
  assert.equal((await connectAgent(h)).page.isOpen, undefined, 'the page promises no mail');

  await h.restart({ access: 'invite' }, noMail);
  assert.equal(h.errors(), '');
  assert.ok(await h.join(await h.invite(), 'Guest', 'guest@firm.test'));
});

test('TodaysSettings_WinOverTheFolder', async t => {
  const h = await serve(t, { access: 'open' }, { BIT4I_REQUIRE_INVITE: '1' });
  assert.deepEqual(await statuses(h), [401, 401, 401]);
  await h.ask('stranger@firm.test');
  assert.deepEqual([h.mails(), await pending(h)], [[], ['stranger@firm.test']]);
  assert.deepEqual([(await h.state()).access.mode, (await h.state()).access.source], ['invite', 'BIT4I_REQUIRE_INVITE']);
});

test('InstalledServer_WithItsEnvironmentAndInstanceModule_BehavesAsBefore', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'bit4i-installed-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const instance = join(dir, 'instance.mjs');
  // What deploy/install.sh writes, and the env file it copies.
  writeFileSync(instance, "export const secret = 'installed-secret';\nexport const instance = {};\n");
  const installed = { BIT4I_INSTANCE: instance, BIT4I_SECRET: undefined, BIT4I_REQUIRE_INVITE: '1' };
  const h = await serve(t, {}, installed);
  assert.deepEqual(await statuses(h), [401, 401, 401]);
  const cookie = await h.join(await h.invite(), 'Mara Rossi', 'mara@firm.test');
  const agent = await connectAgent(h, cookie);
  await h.ask('first@company.test');
  const { requests } = await h.state();
  await h.manage(`/admin/requests/${requests[0].id}/approve`);
  await h.ask('colleague@company.test');
  assert.equal(h.mailTo('colleague@company.test').length, 1, 'an approved company stays welcome');
  await h.restart({}, installed);
  assert.deepEqual(await statuses(h, cookie), [200, 200, 200], 'nobody is signed out');
  assert.equal(await agent.call('tools/list'), 200);
  assert.ok(await h.join(h.mailTo('colleague@company.test')[0]), 'a link sent before still works');

  await h.restart({}, { ...installed, BIT4I_REQUIRE_INVITE: undefined });
  assert.deepEqual(await statuses(h), [200, 200, 200], 'without the setting the office is watched freely, as before');
  assert.equal((await h.state()).access, undefined);
});

test('Access_WithoutTheGame_RefusesToStart', async t => {
  await assert.rejects(serve(t, { access: 'invite' }, { BIT4I_SECRET: undefined, BIT4I_ADMIN_PORT: undefined }), /access.*npm start/s);
});

test('LoadOffice_Access_IsOneOfThreeAndDomainsNeedTheirList', t => {
  const dir = mkdtempSync(join(tmpdir(), 'bit4i-access-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const load = fields => loadOffice(officeFolder(dir, fields));
  assert.equal(load({ access: 'open' }).settings.access, 'open');
  assert.throws(() => load({ access: 'public' }), /office\.json: access must be "invite", "domains" or "open"/);
  assert.throws(() => load({ access: 'domains' }), /office\.json: allowedDomains must name at least one domain/);
});

test('NetworkOf_IPv4IsTheAddressAndIPv6ItsFirst64Bits', () => {
  assert.equal(networkOf('192.0.2.7'), '192.0.2.7');
  assert.equal(networkOf('::ffff:192.0.2.7'), '192.0.2.7');
  assert.equal(networkOf('2001:db8:1:2:3:4:5:6'), networkOf('2001:0db8:1:2::9'));
  assert.notEqual(networkOf('2001:db8:1:2::1'), networkOf('2001:db8:1:3::1'));
  assert.equal(networkOf('2001:db8::1'), '2001:db8:0:0');
  assert.equal(networkOf('::1'), '0:0:0:0');
});
