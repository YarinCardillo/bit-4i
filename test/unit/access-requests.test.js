// The "Request access" flow: the public form on the invite gate, the admin approve and reject buttons, the mail.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createAuthMemoryStore } from '../../server/auth-store.js';
import { createOwnerAuth, signedInBrowserActor } from '../../server/owner-auth.js';
import { REQUEST_DAILY_MAX, REQUEST_IP_MAX, SIGN_IN_ADDRESS_DAILY_MAX, SIGN_IN_ADDRESS_WINDOW, SIGN_IN_DAILY_MAX } from '../../server/invite-routes.js';
import { isCompanyDomain } from '../../server/mail-domains.js';
import { createResendSender } from '../../server/invite-mail.js';
import { game, start } from './agent-fixture.js';
import { office } from '../support/office.js';
import { pageData } from '../support/page-data.js';
import { setOffice } from '../../src/shared/office.js';

// The mail providers the tests are about, apart so that no address of theirs is written out.
const GMAIL = 'gmail.com', GOOGLEMAIL = 'googlemail.com';

setOffice({ ...office, name: 'bit-4i', language: 'it' });

const ADMIN_TOKEN = 'admin-token-for-tests-only';
const PUBLIC = 'https://game.example';
const HOUR = 3_600_000;

async function harness(t, { sendAccessMail, store = createAuthMemoryStore(), access } = {}) {
  const g = game();
  g.services.instance.allowedDomains = [];
  let at = start;
  const app = createOwnerAuth({ instance: g.services.instance, issuerUrl: new URL(PUBLIC), secret: randomBytes(32),
    store, now: () => at, adminToken: ADMIN_TOKEN, sendAccessMail, trustProxy: true, access });
  const listen = async expressApp => {
    const server = expressApp.listen(0, '127.0.0.1');
    await new Promise(resolve => server.once('listening', resolve));
    t.after(() => server.close());
    return 'http://127.0.0.1:' + server.address().port;
  };
  const base = await listen(app), adminBase = await listen(app.admin);
  const request = (email, { ip = '198.18.0.1', extra = {}, origin = PUBLIC } = {}) => fetch(base + '/request-access', { method: 'POST', redirect: 'manual',
    headers: { origin, 'x-forwarded-for': ip }, body: new URLSearchParams({ email, ...extra }) });
  const adminPost = (path, cookie, fields = {}) => fetch(adminBase + path, { method: 'POST', redirect: 'manual', headers: { origin: adminBase, cookie }, body: new URLSearchParams(fields) });
  async function login() {
    const res = await fetch(adminBase + '/admin/login', { method: 'POST', redirect: 'manual', headers: { origin: adminBase }, body: new URLSearchParams({ token: ADMIN_TOKEN }) });
    return res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  }
  const dashboard = async cookie => (await fetch(adminBase + '/admin/api/state', { headers: { cookie } })).text();
  /** Open an invite or sign-in link as a fresh browser: the response, and the account its session belongs to. */
  let people = 0;
  async function open(link) {
    const res = await fetch(base + new URL(link).pathname, { method: 'POST', redirect: 'manual', headers: { origin: PUBLIC }, body: new URLSearchParams({ name: 'Mara Rossi', email: `p${++people}@example.test` }) });
    const cookie = res.headers.get('set-cookie')?.split(';')[0];
    return { status: res.status, agentId: cookie && signedInBrowserActor({ headers: { cookie } }, g.services.instance)?.agentId };
  }
  return { base, instance: g.services.instance, request, adminPost, login, dashboard, open, tick: ms => { at += ms; } };
}
const idOf = state => JSON.parse(state).requests[0]?.id;
const pending = state => JSON.parse(state).requests.length;

// What the page draws from this answer is checked in the browser, test/e2e/request-access.editor.spec.js.
test('RequestAccess_GatePageWithAnAdmin_AsksForTheForm', async t => {
  const h = await harness(t);
  assert.deepEqual(pageData(await (await fetch(h.base + '/invite-needed')).text()), { page: 'gate', hasForm: true, resendSeconds: 60 });
});

test('UnknownAddress_InABrowser_GetsAPageWithAWayOnNotTheBareFrameworkError', async t => {
  const h = await harness(t);
  const res = await fetch(h.base + '/nope', { headers: { accept: 'text/html' } });
  assert.equal(res.status, 404);
  assert.deepEqual(pageData(await res.text()), { page: 'message', key: 'pageNotFound' });
});

test('RequestAccess_EveryOutcomeGivesTheSameAnswer', async t => {
  const h = await harness(t);
  const answers = [];
  answers.push(await (await h.request('a@b.test')).text());
  answers.push(await (await h.request('A@B.test')).text());
  answers.push(await (await h.request('bot@b.test', { extra: { website: 'http://spam' } })).text());
  for (let i = 0; i < REQUEST_IP_MAX; i++) answers.push(await (await h.request(`x${i}@b.test`)).text());
  assert.equal(pageData(answers[0]).key, 'requestReceived');
  assert.equal(new Set(answers).size, 1);
});

test('RequestAccess_DuplicateIsStoredOnceCaseInsensitive', async t => {
  const h = await harness(t);
  await h.request('Mara@Firm.test', { ip: '198.18.0.1' });
  await h.request('mara@firm.TEST', { ip: '198.18.0.2' });
  assert.equal((await h.dashboard(await h.login())).match(/mara@firm\.test/g).length, 1);
});

test('RequestAccess_HoneypotStoresNothing', async t => {
  const h = await harness(t);
  await h.request('bot@b.test', { extra: { website: 'x' } });
  assert.doesNotMatch(await h.dashboard(await h.login()), /bot@b\.test/);
});

test('RequestAccess_InvalidEmailIsRefusedAndNotStored', async t => {
  const h = await harness(t);
  for (const bad of ['', 'nope', 'a@b', 'a b@c.test', 'a@@c.test', 'x'.repeat(250) + '@c.test']) {
    assert.equal((await h.request(bad)).status, 400, bad.slice(0, 20));
  }
  assert.equal(pending(await h.dashboard(await h.login())), 0);
});

test('RequestAccess_WrongOriginIsRefused', async t => {
  const h = await harness(t);
  assert.equal((await h.request('a@b.test', { origin: 'https://evil.test' })).status, 404);
  assert.doesNotMatch(await h.dashboard(await h.login()), /a@b\.test/);
});

test('RequestAccess_PerIpCapStopsStoringButAnswersTheSame', async t => {
  const h = await harness(t);
  for (let i = 0; i <= REQUEST_IP_MAX; i++) assert.equal((await h.request(`u${i}@b.test`)).status, 200);
  const cookie = await h.login();
  assert.equal(pending(await h.dashboard(cookie)), REQUEST_IP_MAX);
  assert.equal((await h.request('other@b.test', { ip: '198.18.0.9' })).status, 200);
  assert.match(await h.dashboard(cookie), /other@b\.test/);
  h.tick(25 * HOUR);
  await h.request('later@b.test');
  assert.match(await h.dashboard(await h.login()), /later@b\.test/);
});

test('RequestAccess_GlobalDailyCapStopsStoring', async t => {
  const h = await harness(t);
  for (let i = 0; i < REQUEST_DAILY_MAX + 3; i++) {
    assert.equal((await h.request(`g${i}@b.test`, { ip: `10.1.${i >> 8}.${i & 255}` })).status, 200);
  }
  assert.equal(pending(await h.dashboard(await h.login())), REQUEST_DAILY_MAX);
});

test('RequestAccess_ApproveCreatesAnInviteAndSendsTheLink', async t => {
  const sent = [];
  const h = await harness(t, { sendAccessMail: async mail => { sent.push(mail); } });
  await h.request('mara@firm.test');
  const cookie = await h.login();
  const id = idOf(await h.dashboard(cookie));
  assert.equal((await h.adminPost(`/admin/requests/${id}/approve`, cookie)).status, 303);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, 'mara@firm.test');
  assert.match(sent[0].link, /^https:\/\/game\.example\/invito\/[\w-]{43}$/);
  const html = await h.dashboard(cookie);
  assert.ok(!html.includes(sent[0].link), 'the link goes by mail, not on the page');
  assert.equal(pending(html), 0);
  assert.match(html, /expiresAt/, 'an invite exists');
  assert.equal((await h.adminPost(`/admin/requests/${id}/approve`, cookie)).status, 404);
  assert.equal(sent.length, 1);
});

const refused = Object.assign(new Error('Resend answered 403'), { status: 403, resendName: 'validation_error' });
for (const [name, sendAccessMail] of [['WithoutAKey', undefined], ['WhenTheSendFails', async () => { throw refused; }]]) {
  test(`RequestAccess_Approve${name}_ShowsTheLinkToCopy`, async t => {
    const h = await harness(t, { sendAccessMail });
    const logged = [];
    t.mock.method(console, 'error', (...args) => logged.push(args.join(' ')));
    await h.request('mara@firm.test');
    const cookie = await h.login();
    const res = await h.adminPost(`/admin/requests/${idOf(await h.dashboard(cookie))}/approve`, cookie);
    assert.equal(res.status, 200);
    const answer = await res.json();
    assert.match(answer.link, /^https:\/\/game\.example\/invito\/[\w-]{43}$/);
    assert.equal(answer.isMailed, false, 'the page is told to show the link');
    assert.doesNotMatch(JSON.stringify({ ...answer, link: undefined }), /403|validation_error/, 'the refusal is not shown');
    assert.equal(pending(await h.dashboard(cookie)), 0, 'the request is approved');
    assert.match(await h.dashboard(cookie), /expires/, 'the invite exists');
    if (sendAccessMail) assert.deepEqual(logged, ['Access mail failed 403 validation_error']);
  });
}

test('RequestAccess_RejectSendsNothingAndClosesTheRequest', async t => {
  const sent = [];
  const h = await harness(t, { sendAccessMail: async mail => { sent.push(mail); } });
  await h.request('mara@firm.test');
  const cookie = await h.login();
  const id = idOf(await h.dashboard(cookie));
  assert.equal((await h.adminPost(`/admin/requests/${id}/reject`, cookie)).status, 303);
  assert.equal(sent.length, 0);
  assert.doesNotMatch(await h.dashboard(cookie), /mara@firm\.test/);
  assert.equal((await h.request('mara@firm.test')).status, 200);
  assert.doesNotMatch(await h.dashboard(cookie), /mara@firm\.test/, 'a rejected address is not stored again');
});

test('RequestAccess_AdminButtonsNeedASession', async t => {
  const h = await harness(t);
  assert.equal((await h.adminPost('/admin/requests/abc/approve', '')).status, 401);
  assert.equal((await h.adminPost('/admin/requests/abc/reject', '')).status, 401);
});

test('RequestAccess_SurvivesARestart', async t => {
  const store = createAuthMemoryStore();
  await (await harness(t, { store })).request('mara@firm.test');
  const second = await harness(t, { store });
  assert.match(await second.dashboard(await second.login()), /mara@firm\.test/);
});

test('ResendSender_PostsTheLinkAndNeedsKeyAndSender', async () => {
  const calls = [];
  const fakeFetch = async (url, init) => { calls.push({ url, init }); return { ok: true }; };
  assert.equal(createResendSender({ RESEND_API_KEY: 'k' }, fakeFetch), undefined);
  assert.equal(createResendSender({ BIT4I_MAIL_FROM: 'a@b.test' }, fakeFetch), undefined);
  const env = { RESEND_API_KEY: 'k', BIT4I_MAIL_FROM: 'a@b.test' };
  const send = createResendSender(env, fakeFetch);
  await send({ to: 'x@y.test', link: 'https://g/invito/T' });
  assert.equal(calls[0].url, 'https://api.resend.com/emails');
  assert.equal(calls[0].init.headers.authorization, 'Bearer k');
  const body = JSON.parse(calls[0].init.body);
  assert.deepEqual([body.from, body.to], ['a@b.test', ['x@y.test']]);
  assert.match(body.text, /approvata/);
  assert.ok(body.text.includes('https://g/invito/T'));
  const refusing = createResendSender({ ...env, BIT4I_MAIL_FROM: 'bit-4i <a@b.test>' }, async (url, init) => {
    assert.equal(JSON.parse(init.body).from, 'bit-4i <a@b.test>');
    return { ok: false, status: 403, json: async () => ({ name: 'validation_error', message: 'secret echo' }) };
  });
  await assert.rejects(refusing({ to: 'x@y.test', link: 'l' }), { status: 403, resendName: 'validation_error', message: 'Resend answered 403' });
});

test('OneLink_ApprovedMailPointsToTheAgentSteps', async () => {
  const bodies = [];
  const send = createResendSender({ RESEND_API_KEY: 'k', BIT4I_MAIL_FROM: 'a@b.test' }, async (url, init) => { bodies.push(JSON.parse(init.body).text); return { ok: true }; });
  await send({ to: 'x@y.test', link: 'https://g/invito/T' });
  assert.match(bodies[0], /Dopo l.accesso trovi i passaggi per collegare il tuo agente/);
});

/** A harness with one account that joined through an approved request, and the mails sent so far. */
async function withAccount(t, { sendAccessMail = () => Promise.resolve() } = {}) {
  const sent = [];
  const h = await harness(t, { sendAccessMail: mail => { sent.push(mail); return sendAccessMail(mail); } });
  await h.request('mara@firm.test');
  const cookie = await h.login();
  await h.adminPost(`/admin/requests/${idOf(await h.dashboard(cookie), 'approve')}/approve`, cookie);
  const { agentId } = await h.open(sent[0].link);
  return { h, sent, agentId, cookie };
}

test('SignInLink_ExistingAccount_GetsAMailWhoseLinkOpensItsSession', async t => {
  const { h, sent, agentId } = await withAccount(t);
  assert.equal((await h.request('Mara@Firm.test', { ip: '198.18.0.2' })).status, 200);
  assert.equal(sent.length, 2);
  assert.deepEqual([sent[1].to, sent[1].kind], ['mara@firm.test', 'signIn']);
  assert.deepEqual(await h.open(sent[1].link), { status: 303, agentId });
});

test('SignInLink_UsedTwiceOrAfter15Minutes_IsRefused', async t => {
  const { h, sent } = await withAccount(t);
  await h.request('mara@firm.test');
  await h.open(sent[1].link);
  assert.equal((await h.open(sent[1].link)).status, 404);
  h.tick(15 * 60_000);
  await h.request('mara@firm.test');
  h.tick(15 * 60_000);
  assert.deepEqual(await h.open(sent[2].link), { status: 404, agentId: undefined });
});

test('SignInLink_AnswerIsTheSameAsForAnUnknownAddressAndDoesNotWaitForTheMail', async t => {
  // The sign-in mail never settles.
  const { h, sent, cookie } = await withAccount(t, { sendAccessMail: mail => mail.kind === 'signIn' ? new Promise(() => {}) : Promise.resolve() });
  const known = await h.request('mara@firm.test', { ip: '198.18.0.2' });
  const unknown = await h.request('nobody@other.test', { ip: '198.18.0.3' });
  assert.equal(known.status, unknown.status);
  assert.equal(await known.text(), await unknown.text());
  assert.equal(sent.length, 2, 'no mail to the unknown address');
  const html = await h.dashboard(cookie);
  assert.equal(pending(html), 1, 'only the unknown address is a request');
  assert.match(html, /nobody@other\.test/);
});

test('SignInLink_PerIpCapCoversTheMails', async t => {
  const { h, sent } = await withAccount(t);
  for (let i = 0; i < REQUEST_IP_MAX; i++) await h.request(`x${i}@b.test`, { ip: '198.18.0.7' });
  await h.request('mara@firm.test', { ip: '198.18.0.7' });
  assert.equal(sent.length, 1);
});

test('SignInLink_FailedMail_IsLoggedWithoutAddressOrLink', async t => {
  let isFailing = false;
  const sent = [];
  const h = await harness(t, { sendAccessMail: async mail => { if (isFailing) throw refused; sent.push(mail); } });
  const logged = [];
  t.mock.method(console, 'error', (...args) => logged.push(args.join(' ')));
  await h.request('mara@firm.test');
  const cookie = await h.login();
  await h.adminPost(`/admin/requests/${idOf(await h.dashboard(cookie), 'approve')}/approve`, cookie);
  await h.open(sent[0].link);
  isFailing = true;
  assert.equal((await h.request('mara@firm.test')).status, 200);
  assert.deepEqual(logged, ['Sign-in mail failed 403 validation_error']);
});

test('SignInLink_AccountWithoutAnEmail_GetsOneFromTheAdmin', async t => {
  const sent = [];
  const h = await harness(t, { sendAccessMail: async mail => { sent.push(mail); } });
  const cookie = await h.login();
  const link = (await (await h.adminPost('/admin/invites', cookie, { tv: '1' })).json()).link;
  const res = await fetch(h.base + new URL(link).pathname + '?tv=1', { redirect: 'manual' });
  const agentId = signedInBrowserActor({ headers: { cookie: res.headers.get('set-cookie').split(';')[0] } }, h.instance).agentId;
  assert.equal((await h.adminPost(`/admin/accounts/${agentId}/email`, cookie, { email: 'nope' })).status, 400);
  assert.equal((await h.adminPost(`/admin/accounts/${agentId}/email`, cookie, { email: ' Owner@Firm.test ' })).status, 303);
  assert.equal(JSON.parse(await h.dashboard(cookie)).accounts[0].email, 'owner@firm.test');
  await h.request('owner@firm.test');
  assert.deepEqual(await h.open(sent[0].link), { status: 303, agentId });
});

const ipOf = i => `198.19.${i >> 8}.${i & 255}`;

test('SignInLink_PerAddress_OneMailAMinuteAndTenADayWithTheSameAnswer', async t => {
  const { h, sent } = await withAccount(t);
  const answers = [];
  let ip = 0;
  const ask = async (email = 'mara@firm.test') => answers.push(await (await h.request(email, { ip: ipOf(ip++) })).text());
  await ask();
  await ask();
  assert.equal(sent.length, 2, 'the second within a minute sends nothing');
  for (let i = 0; i < SIGN_IN_ADDRESS_DAILY_MAX; i++) { h.tick(SIGN_IN_ADDRESS_WINDOW); await ask(); }
  assert.equal(sent.length, 1 + SIGN_IN_ADDRESS_DAILY_MAX, 'ten sign-in mails a day');
  await ask('nobody@other.test');
  assert.equal(new Set(answers).size, 1);
  h.tick(24 * HOUR);
  await ask();
  assert.equal(sent.length, 2 + SIGN_IN_ADDRESS_DAILY_MAX);
});

test('OpenAccess_AnAddressWithoutAnAccount_IsMailedAtMostThreeTimesADay', async t => {
  const sent = [];
  const h = await harness(t, { access: { mode: 'open', source: 'office.json', domains: [] }, sendAccessMail: async mail => { sent.push(mail); } });
  for (let i = 0; i < 6; i++) { await h.request('mara@firm.test', { ip: ipOf(i) }); h.tick(SIGN_IN_ADDRESS_WINDOW); }
  assert.equal(sent.length, 3);
  assert.equal((await h.open(sent[2].link)).status, 303);
  await h.request('mara@firm.test');
  assert.deepEqual([sent.length, sent[3].kind], [4, 'signIn'], 'who is in still signs in');
});

const OPEN = { mode: 'open', source: 'office.json', domains: [] };
/** An open office with these people in, and the sign-in mails sent since. */
async function openOffice(t, people) {
  const sent = [];
  const h = await harness(t, { access: OPEN, sendAccessMail: async mail => { sent.push(mail); } });
  for (const [i, email] of people.entries()) {
    await h.request(email, { ip: `10.9.0.${i}` });
    await h.open(sent.at(-1).link);
  }
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  return { h, signIns: () => sent.filter(mail => mail.kind === 'signIn').map(mail => mail.to) };
}

test('SignInLink_TheSharedBudgetIsSpent_EveryAccountStillGetsItsFirstMailOfTheDay', async t => {
  const strangers = Array.from({ length: 7 }, (_, i) => `s${i}@evil.test`);
  const { h, signIns } = await openOffice(t, [...strangers, 'mara@firm.test']);
  for (let round = 0; round < 10; round++) {
    for (const [i, email] of strangers.entries()) await h.request(email, { ip: `10.${round}.${i}.1` });
    h.tick(SIGN_IN_ADDRESS_WINDOW);
  }
  assert.equal(signIns().length, strangers.length + SIGN_IN_DAILY_MAX);
  await h.request('mara@firm.test');
  assert.equal(signIns().at(-1), 'mara@firm.test');
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  await h.request('mara@firm.test');
  assert.equal(signIns().filter(email => email === 'mara@firm.test').length, 1, 'the second is in the shared budget');
});

test('OpenAccess_RepeatedSignInMails_AreLimitedByNetwork', async t => {
  const strangers = ['a@evil.test', 'b@evil.test', 'c@evil.test'];
  const { h, signIns } = await openOffice(t, [...strangers, 'mara@firm.test']);
  for (let round = 0; round < 10; round++) {
    for (const [i, email] of strangers.entries()) await h.request(email, { ip: `2001:db8:1:2::${round + 1}${i}` });
    h.tick(SIGN_IN_ADDRESS_WINDOW);
  }
  assert.equal(signIns().length, strangers.length + 20);
  await h.request('mara@firm.test', { ip: '2001:db8:1:2::99' });
  assert.equal(signIns().at(-1), 'mara@firm.test', 'a first mail is not held back by the neighbours');
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  await h.request('mara@firm.test', { ip: '2001:db8:1:3::1' });
  assert.equal(signIns().length, strangers.length + 22, 'another network has its own');
});

test('OpenAccess_ADomainThatIsNotAscii_WaitsForTheAdmin', async t => {
  const { h, signIns } = await openOffice(t, []);
  for (const email of ['mara@f\u0131rm.test', 'mara@\u0444irm.test']) await h.request(email);
  assert.equal(pending(await h.dashboard(await h.login())), 2);
  assert.equal(signIns().length, 0);
});

test('OpenAccess_OneGmailMailboxWrittenManyWays_IsOnePerson', async t => {
  const sent = [];
  const h = await harness(t, { access: OPEN, sendAccessMail: async mail => { sent.push(mail); } });
  const ways = [`mara.rossi@${GMAIL}`, `mararossi@${GMAIL}`, `m.a.r.a.rossi@${GOOGLEMAIL}`, `maraross.i@${GMAIL}`, `mara.rossi@${GOOGLEMAIL}`];
  for (const [i, email] of ways.entries()) { await h.request(email, { ip: ipOf(i) }); h.tick(SIGN_IN_ADDRESS_WINDOW); }
  assert.deepEqual(sent.map(mail => mail.to), ways.slice(0, 3), 'one limit, and the mail goes to what was typed');
  assert.equal((await h.open(sent[0].link)).status, 404, 'a new link replaces the old one');
  const { agentId } = await h.open(sent[2].link);
  const cookie = await h.login();
  assert.equal(JSON.parse(await h.dashboard(cookie)).accounts[0].email, ways[2], 'shown as it was typed');

  await h.request(`mara.rossi@${GMAIL}`);
  assert.deepEqual([sent[3].to, sent[3].kind], [`mara.rossi@${GMAIL}`, 'signIn']);
  assert.deepEqual(await h.open(sent[3].link), { status: 303, agentId });
  const { link } = await (await h.adminPost('/admin/invites', cookie)).json();
  const second = await fetch(h.base + new URL(link).pathname, { method: 'POST', redirect: 'manual', headers: { origin: PUBLIC }, body: new URLSearchParams({ name: 'Mara', email: ways[1] }) });
  assert.equal(pageData(await second.text()).errorKey, 'inviteEmailTaken');

  await h.adminPost(`/admin/accounts/${agentId}/revoke`, cookie);
  h.tick(25 * HOUR);
  await h.request(`mararossi@${GMAIL}`);
  assert.equal(sent.length, 4, 'a removed person does not come back with other dots');
  await h.request('mara.rossi@firm.test');
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  await h.request('mararossi@firm.test');
  assert.deepEqual(sent.slice(4).map(mail => mail.to), ['mara.rossi@firm.test', 'mararossi@firm.test'], 'elsewhere a dot makes another mailbox');
});

test('TwoAccountsOfOneMailboxFromBefore_EachStillSignsInWithItsOwnAddress', async t => {
  const account = (agentId, email) => ({ agentId, name: 'Mara', createdAt: start, email });
  const store = createAuthMemoryStore(), sent = [];
  store.save({ version: 1, clients: [], refresh: [], access: [], browser: [], accounts: [account('g1', `mara.rossi@${GMAIL}`), account('g2', `mararossi@${GMAIL}`)] });
  const h = await harness(t, { store, sendAccessMail: async mail => { sent.push(mail); } });
  for (const [email, agentId] of [[`mara.rossi@${GMAIL}`, 'g1'], [`mararossi@${GMAIL}`, 'g2']]) {
    await h.request(email);
    assert.deepEqual(await h.open(sent.at(-1).link), { status: 303, agentId });
    h.tick(SIGN_IN_ADDRESS_WINDOW);
  }
});

test('SignInLink_DailyBudget_IsNotSharedWithAccessRequests', async t => {
  const { h, sent } = await withAccount(t);
  for (let i = 0; i < REQUEST_DAILY_MAX; i++) await h.request(`g${i}@b.test`, { ip: ipOf(i) });
  await h.request('mara@firm.test', { ip: '198.18.0.2' });
  assert.equal(sent.length, 2);
});

test('SignInLink_LimitedAddress_SpendsNoneOfTheSharedDailyBudget', async t => {
  const { h, sent, cookie } = await withAccount(t);
  const link = (await (await h.adminPost('/admin/invites', cookie)).json()).link;
  const other = await h.open(link);
  await h.adminPost(`/admin/accounts/${other.agentId}/email`, cookie, { email: 'owner@firm.test' });
  for (let i = 0; i < SIGN_IN_DAILY_MAX + 5; i++) await h.request('mara@firm.test', { ip: ipOf(i) });
  await h.request('owner@firm.test', { ip: '198.18.0.2' });
  assert.deepEqual(sent.filter(mail => mail.kind !== 'confirm').map(mail => mail.to), ['mara@firm.test', 'mara@firm.test', 'owner@firm.test']);
});

test('SignInLink_LeavesNoInviteInTheAdminListOrOnceUsedInTheStore', async t => {
  const store = createAuthMemoryStore(), sent = [];
  const h = await harness(t, { store, sendAccessMail: async mail => { sent.push(mail); } });
  await h.request('mara@firm.test');
  const cookie = await h.login();
  await h.adminPost(`/admin/requests/${idOf(await h.dashboard(cookie), 'approve')}/approve`, cookie);
  await h.open(sent[0].link);
  const listed = async () => JSON.parse(await h.dashboard(cookie)).invites.length;
  const before = await listed(), stored = store.load().invites.length;
  await h.request('mara@firm.test');
  assert.equal(await listed(), before);
  await h.open(sent[1].link);
  assert.equal(store.load().invites.length, stored);
});

test('SignInEmail_OfAnotherActiveAccount_IsRefusedUntilItIsRevoked', async t => {
  const { h, agentId, cookie } = await withAccount(t);
  const link = (await (await h.adminPost('/admin/invites', cookie)).json()).link;
  const other = await h.open(link);
  const give = () => h.adminPost(`/admin/accounts/${other.agentId}/email`, cookie, { email: 'Mara@firm.test' });
  const refused = await give();
  assert.equal(refused.status, 409);
  assert.deepEqual(await refused.json(), { error: 'emailTaken' });
  assert.equal(JSON.parse(await h.dashboard(cookie)).accounts.filter(account => account.email === 'mara@firm.test').length, 1);
  assert.equal((await h.adminPost(`/admin/accounts/${agentId}/email`, cookie, { email: 'mara@firm.test' })).status, 303, 'its own address');
  await h.adminPost(`/admin/accounts/${agentId}/revoke`, cookie);
  assert.equal((await give()).status, 303);
});

test('SignInForm_AccountFromAnInviteLink_MailsItsAddressAndAnUnknownOneGetsNothing', async t => {
  const calls = [];
  const fakeFetch = async (url, init) => { calls.push({ url, body: JSON.parse(init.body) }); return { ok: true }; };
  const h = await harness(t, { sendAccessMail: createResendSender({ RESEND_API_KEY: 'k', BIT4I_MAIL_FROM: 'a@b.test' }, fakeFetch) });
  const { link } = await (await h.adminPost('/admin/invites', await h.login())).json();
  await fetch(h.base + new URL(link).pathname, { method: 'POST', redirect: 'manual', headers: { origin: PUBLIC },
    body: new URLSearchParams({ name: 'Mara Rossi', email: 'mara@firm.test' }) });
  const unknown = await h.request('nobody@firm.test', { ip: '198.18.0.3' });
  assert.equal(pageData(await unknown.text()).key, 'requestReceived');
  assert.equal(calls.length, 1, 'an unknown address gets no mail');
  assert.match(calls[0].body.text, /Questo account è tuo\?/, 'the typed one is asked to confirm');
  await fetch(new URL(new URL(/https:\S+/.exec(calls[0].body.text)[0]).pathname, h.base), { method: 'POST', headers: { origin: PUBLIC }, body: new URLSearchParams({ answer: 'yes' }) });
  assert.equal(pageData(await (await h.request('mara@firm.test')).text()).key, 'requestReceived');
  assert.deepEqual(calls.map(call => [call.url, call.body.to]), Array(2).fill(['https://api.resend.com/emails', ['mara@firm.test']]));
  assert.match(calls[1].body.text, /Ecco il link per entrare/);
});

const MAIL_EXPECTED = {
  it: {
    button: 'Entra in bit-4i', fallback: 'Se il pulsante non funziona, copia questo link:', ignore: 'l\'hai chiesto tu, ignora questa email',
    signIn: { subject: 'Il tuo link per entrare in bit-4i', line: 'Ecco il link per entrare', expiry: 'Il link vale 15 minuti e funziona una volta sola' },
    approved: { subject: 'La tua richiesta per bit-4i è approvata', line: 'La tua richiesta è approvata', expiry: 'Il link vale 7 giorni e funziona una volta sola' }
  },
  en: {
    button: 'Sign in to bit-4i', fallback: 'If the button does not work, copy this link:', ignore: 'If you did not ask for it, ignore this email',
    signIn: { subject: 'Your bit-4i sign-in link', line: 'Here is your sign-in link', expiry: 'The link is valid for 15 minutes and works once' },
    approved: { subject: 'Your bit-4i request is approved', line: 'Your request is approved', expiry: 'The link is valid for 7 days and works once' }
  }
};

/** The body the sender posts to Resend for one mail. */
async function mailBody(mail) {
  let body;
  const send = createResendSender({ RESEND_API_KEY: 'k', BIT4I_MAIL_FROM: 'a@b.test' }, async (url, init) => { body = JSON.parse(init.body); return { ok: true }; });
  await send(mail);
  return body;
}

for (const kind of ['signIn', 'approved']) {
  for (const lang of ['it', 'en']) {
    test(`ResendSender_${kind}_AskedIn_${lang}_SendsThatLanguagesMailWithTheLink`, async () => {
      const { button, fallback, ignore, [kind]: expected } = MAIL_EXPECTED[lang];
      const link = 'https://g/invito/T?a=1&b="<x>';
      const escaped = 'https://g/invito/T?a=1&amp;b=&quot;&lt;x&gt;';
      const body = await mailBody({ to: 'x@y.test', link, lang, kind });
      assert.equal(body.subject, expected.subject);
      assert.ok(body.html.includes(`<html lang="${lang}">`));
      assert.ok(body.html.includes(expected.line));
      assert.ok(body.text.startsWith(expected.line));
      assert.ok(body.text.includes(`${button}:`));
      assert.ok(body.text.includes(link));
      assert.ok(body.text.includes(expected.expiry));
      assert.ok(body.text.includes(ignore));
      const hrefs = [...body.html.matchAll(/href="([^"]*)"/g)].map(m => m[1]);
      assert.deepEqual(hrefs, [escaped, escaped], 'the button and the fallback');
      assert.ok(body.html.includes(`>${escaped}</a>`), 'the fallback shows the link to copy');
      assert.ok(body.html.includes(`>${button}</a>`));
      assert.ok(body.html.includes(expected.expiry));
      assert.ok(body.html.includes(fallback));
      assert.ok(body.html.includes(ignore));
      assert.match(body.html, /<meta name="color-scheme" content="light dark">/);
      assert.match(body.html, /alt="bit-4i"/);
      assert.doesNotMatch(body.html + body.text, /[—·]|italic/);
    });
  }
  test(`ResendSender_${kind}_MissingOrUnknownLanguage_SendsTheItalianMail`, async () => {
    for (const lang of [undefined, 'fr', 'EN', 'toString']) {
      const body = await mailBody({ to: 'x@y.test', link: 'l', lang, kind });
      assert.equal(body.subject, MAIL_EXPECTED.it[kind].subject);
      assert.ok(body.html.includes('<html lang="it">'));
    }
  });
}

for (const [asked, stored] of [['en', 'en'], ['it', 'it'], ['fr', 'it'], [undefined, 'it']]) {
  test(`RequestAccess_AskedIn_${asked}_StoresAndMailsTheApprovalIn_${stored}`, async t => {
    const sent = [], store = createAuthMemoryStore();
    const h = await harness(t, { store, sendAccessMail: async mail => { sent.push(mail); } });
    await h.request('mara@firm.test', { extra: asked ? { lang: asked } : {} });
    assert.equal(store.load().requests[0].lang, stored);
    const cookie = await h.login();
    await h.adminPost(`/admin/requests/${idOf(await h.dashboard(cookie))}/approve`, cookie);
    assert.equal(sent[0].lang, stored);
  });
}

test('SignInLink_IsMailedInTheLanguageOfTheAskingPage', async t => {
  const { h, sent } = await withAccount(t);
  await h.request('mara@firm.test', { extra: { lang: 'en' } });
  h.tick(15 * 60_000);
  await h.request('mara@firm.test', { extra: { lang: 'de' } });
  assert.deepEqual(sent.slice(1).map(mail => mail.lang), ['en', 'it']);
});

test('ApprovedCompany_AColleagueWhoAsks_GetsTheirLinkWithoutTheAdmin', async t => {
  const { h, sent, cookie } = await withAccount(t);
  await h.request('Luca.Bianchi@Firm.test', { ip: '198.18.0.4' });
  assert.deepEqual([sent[1].to, sent[1].kind], ['luca.bianchi@firm.test', 'welcome']);
  assert.equal(pageData(await (await fetch(h.base + new URL(sent[1].link).pathname)).text()).name, 'Luca Bianchi', 'the name field is filled in');
  assert.equal(pending(await h.dashboard(cookie)), 0, 'nothing waits for the admin');
  assert.ok(!(await h.dashboard(cookie)).includes(new URL(sent[1].link).pathname), 'the link is the recipient\'s alone');
  assert.equal((await h.open(sent[1].link)).status, 303);
});

test('ApprovedCompany_AskedAgainBeforeOpening_TheNewLinkReplacesTheOld', async t => {
  const { h, sent } = await withAccount(t);
  await h.request('luca@firm.test');
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  await h.request('luca@firm.test');
  assert.equal((await h.open(sent[1].link)).status, 404);
  assert.equal((await h.open(sent[2].link)).status, 303);
});

test('ApprovedCompany_OtherDomainsAndSubdomains_StillWaitForTheAdmin', async t => {
  const { h, sent, cookie } = await withAccount(t);
  for (const email of ['a@firm.test.example', 'b@sub.firm.test', 'c@notfirm.test']) await h.request(email, { ip: '198.18.0.4' });
  assert.equal(sent.length, 1);
  assert.equal(pending(await h.dashboard(cookie)), 3);
});

test('ApprovedPublicMailAddress_OpensTheDoorToNobodyElse', async t => {
  const sent = [];
  const h = await harness(t, { sendAccessMail: async mail => { sent.push(mail); } });
  await h.request(`mara@${GMAIL}`);
  const cookie = await h.login();
  await h.adminPost(`/admin/requests/${idOf(await h.dashboard(cookie))}/approve`, cookie);
  await h.request(`stranger@${GMAIL}`);
  assert.equal(sent.length, 1);
  assert.equal(pending(await h.dashboard(cookie)), 1);
});

test('CompanyDomain_RelaysAndMailProviders_AreNobodysCompany', () => {
  for (const domain of ['privaterelay.appleid.com', 'mozmail.com', 'duck.com', 'simplelogin.com', 'aleeas.com', 'passmail.net', 'foxmail.com', 'sina.com', 'bk.ru', 'ukr.net', 'abv.bg', 'seznam.cz', 'wp.pl', 'o2.pl',
    'uol.com.br', 'bol.com.br', 'rediffmail.com', 'daum.net', 'hanmail.net', 'docomo.ne.jp', 'cox.net', 'sbcglobal.net', 'rogers.com', 'bigpond.com', 'riseup.net']) assert.equal(isCompanyDomain(domain), false, domain);
  for (const domain of ['northwind.example', 'firm.test']) assert.equal(isCompanyDomain(domain), true, domain);
});

test('ApprovedCompany_RejectedOrRevokedPeople_AreNotLetBackIn', async t => {
  const { h, sent, agentId, cookie } = await withAccount(t);
  await h.request('luca@firm.test');
  const luca = await h.open(sent[1].link);
  await h.adminPost(`/admin/accounts/${luca.agentId}/revoke`, cookie);
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  await h.request('luca@firm.test');
  assert.equal(sent.length, 2, 'a revoked person gets no link');
  await h.adminPost(`/admin/accounts/${agentId}/revoke`, cookie);
  await h.request('anna@firm.test');
  assert.equal(sent.length, 2, 'a company whose approved people are all revoked is closed');
  await h.adminPost(`/admin/requests/${idOf(await h.dashboard(cookie))}/reject`, cookie);
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  await h.request('anna@firm.test');
  assert.equal(sent.length, 2, 'nor does a rejected one');
});

test('ApprovedCompany_ColleaguesWhoCameInByThemselves_DoNotKeepItOpen', async t => {
  const { h, sent, agentId, cookie } = await withAccount(t);
  await h.request('made-up@firm.test');
  await h.adminPost(`/admin/accounts/${agentId}/revoke`, cookie);
  await h.request('anna@firm.test');
  assert.equal(sent.length, 2);
  assert.equal(pending(await h.dashboard(cookie)), 1, 'the admin decides again');
});

test('ApprovedCompany_PeopleSentAway_StayOutUnderATagAnOldAddressOrARevokedInvite', async t => {
  const { h, sent, cookie } = await withAccount(t);
  await h.request('luca@firm.test');
  const luca = await h.open(sent[1].link);
  await h.adminPost(`/admin/accounts/${luca.agentId}/email`, cookie, { email: 'luca.bianchi@firm.test' });
  await h.adminPost(`/admin/accounts/${luca.agentId}/revoke`, cookie);
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  for (const email of ['luca@firm.test', 'luca.bianchi@firm.test', 'luca+x@firm.test']) await h.request(email);
  assert.equal(sent.length, 2);
  assert.equal(pending(await h.dashboard(cookie)), 2, 'the unknown addresses wait for the admin');
  await h.request('anna@firm.test');
  const { id } = JSON.parse(await h.dashboard(cookie)).invites.find(invite => invite.email === 'anna@firm.test');
  await h.adminPost(`/admin/invites/${id}/revoke`, cookie);
  h.tick(SIGN_IN_ADDRESS_WINDOW);
  await h.request('anna@firm.test');
  assert.equal(sent.length, 3, 'a revoked invite is not sent again');
});

test('ApprovedCompany_AFloodOfMadeUpAddresses_LeavesTheSignInMails', async t => {
  const { h, sent } = await withAccount(t);
  for (let i = 0; i < SIGN_IN_DAILY_MAX + 5; i++) await h.request(`a${i}@firm.test`, { ip: `10.0.1.${i % 9}` });
  assert.equal(sent.length, 1 + SIGN_IN_DAILY_MAX);
  await h.request('mara@firm.test', { ip: '198.18.2.1' });
  assert.equal(sent.at(-1).kind, 'signIn');
});

test('ApprovedAddress_WhoseLinkExpired_GetsAFreshOne', async t => {
  const sent = [];
  const h = await harness(t, { sendAccessMail: async mail => { sent.push(mail); } });
  await h.request(`mara@${GMAIL}`);
  const cookie = await h.login();
  await h.adminPost(`/admin/requests/${idOf(await h.dashboard(cookie))}/approve`, cookie);
  h.tick(8 * 24 * HOUR);
  assert.equal((await h.open(sent[0].link)).status, 404);
  await h.request(`mara@${GMAIL}`);
  assert.equal((await h.open(sent[1].link)).status, 303);
});

test('SignInLink_OpenedInTheBrowserThatAsked_SignsInWithoutAPress', async t => {
  const { h, sent } = await withAccount(t);
  const asked = (await h.request('mara@firm.test')).headers.getSetCookie().find(cookie => cookie.startsWith('bit4i-asked=')).split(';')[0];
  const path = h.base + new URL(sent[1].link).pathname;
  assert.equal((await fetch(path, { redirect: 'manual' })).status, 200, 'a mail scanner has no such cookie and spends nothing');
  const res = await fetch(path, { redirect: 'manual', headers: { cookie: asked } });
  assert.deepEqual([res.status, res.headers.get('location')], [303, '/']);
  assert.ok(res.headers.getSetCookie().some(cookie => cookie.startsWith('__Host-owner=')));
});

// ---- an address nobody has proved yet ----
/** An office whose admin copies links by hand, with mail unless isMailOff, and what it has mailed. */
async function handOffice(t, { isMailOff = false, send = () => Promise.resolve(), ...options } = {}) {
  const sent = [];
  const h = await harness(t, { ...options, ...(!isMailOff && { sendAccessMail: mail => { sent.push(mail); return send(mail); } }) });
  const cookie = await h.login();
  const post = (link, body) => fetch(h.base + new URL(link).pathname, { method: 'POST', redirect: 'manual', headers: { origin: PUBLIC }, body: new URLSearchParams(body) });
  const join = async (link, fields) => {
    const res = await post(link, { name: 'Mara Rossi', ...fields });
    assert.equal(res.status, 303);
    return signedInBrowserActor({ headers: { cookie: res.headers.get('set-cookie').split(';')[0] } }, h.instance).agentId;
  };
  const byHand = async (email, name = 'Mara Rossi') => join((await (await h.adminPost('/admin/invites', cookie)).json()).link, { name, email });
  const answer = async (link, value) => { const res = await post(link, { answer: value }); return { status: res.status, cookie: res.headers.get('set-cookie'), ...pageData(await res.text()) }; };
  const accounts = async () => JSON.parse(await h.dashboard(cookie)).accounts;
  const ask = async email => { h.tick(SIGN_IN_ADDRESS_WINDOW); await h.request(email); return sent.at(-1); };
  return { ...h, sent, cookie, join, byHand, answer, accounts, ask };
}
const CLAIMED = 'owner@firm.test';

test('TypedAddress_WithMail_IsAskedToConfirmAndNoLinkIntoTheAccountGoesThereBefore', async t => {
  const h = await handOffice(t);
  await h.byHand(CLAIMED, 'Somebody Else');
  assert.deepEqual(h.sent.map(mail => [mail.to, mail.kind]), [[CLAIMED, 'confirm']]);
  await h.ask(CLAIMED);
  assert.deepEqual(h.sent.map(mail => mail.kind), ['confirm', 'confirm'], 'asking for a link brings the question again');
  for (const { link } of h.sent) {
    const res = await fetch(h.base + new URL(link).pathname, { headers: { cookie: 'bit4i-asked=1' }, redirect: 'manual' });
    assert.equal(res.headers.get('set-cookie'), null, 'opening it signs nobody in');
    assert.deepEqual(pageData(await res.text()), { page: 'address', action: new URL(link).pathname, name: 'Somebody Else', email: CLAIMED });
    assert.equal((await h.open(link)).agentId, undefined, 'nor does the form of an invite');
  }
  assert.equal((await h.accounts())[0].isEmailUnproved, true, 'a scanner that opens it proves nothing, and the admin sees it');
});

test('TypedAddress_ConfirmedByItsOwner_GetsSignInLinksIntoTheSameAccountAtOnce', async t => {
  const h = await handOffice(t);
  const agentId = await h.byHand(CLAIMED);
  // On a second device: ask, confirm, ask again within the minute.
  const { link } = await h.ask(CLAIMED);
  assert.deepEqual(await h.answer(link, 'yes'), { status: 200, cookie: null, page: 'message', key: 'addressConfirmed' });
  await h.request(CLAIMED);
  assert.equal(h.sent.at(-1).kind, 'signIn');
  assert.deepEqual(await h.open(h.sent.at(-1).link), { status: 303, agentId });
  const [account] = await h.accounts();
  assert.deepEqual([account.email, account.isEmailUnproved], [CLAIMED, undefined]);
  for (const mail of h.sent.slice(0, 2)) assert.equal((await h.answer(mail.link, 'no')).key, 'invalid', 'an answer is final');
});

test('TypedAddress_RefusedByItsOwner_IsFreeForTheirOwnAccount', async t => {
  const h = await handOffice(t);
  const other = await h.byHand(CLAIMED, 'Somebody Else');
  const { link } = await h.ask(CLAIMED);
  assert.equal((await h.answer(link, 'no')).key, 'addressReleased');
  await h.request(CLAIMED);
  assert.equal(h.sent.at(-1).kind, 'confirm', 'nothing more is mailed: the admin decides');
  const state = JSON.parse(await h.dashboard(h.cookie));
  assert.deepEqual(state.requests.map(request => request.email), [CLAIMED]);
  await h.adminPost(`/admin/requests/${state.requests[0].id}/approve`, h.cookie);
  const own = await h.join(h.sent.at(-1).link, { name: 'Nadia Conti' });
  assert.notEqual(own, other);
  assert.deepEqual((await h.accounts()).map(({ name, email, isEmailUnproved, revoked }) => [name, email, isEmailUnproved, revoked]),
    [['Somebody Else', undefined, undefined, false], ['Nadia Conti', CLAIMED, undefined, false]]);
});

test('TypedAddress_OfSomebodyWhoMayComeInAlone_GetsTheirOwnInviteAfterTheRefusal', async t => {
  const h = await handOffice(t, { access: OPEN });
  const other = await h.byHand(CLAIMED, 'Somebody Else');
  await h.answer(h.sent[0].link, 'no');
  await h.request(CLAIMED);
  assert.equal(h.sent.at(-1).kind, 'welcome');
  assert.notEqual(await h.join(h.sent.at(-1).link), other);
});

test('ApprovedAddress_WhoseLinkWasCopiedByHand_IsNotProved', async t => {
  t.mock.method(console, 'error', () => {});
  let isFailing = true;
  const h = await handOffice(t, { send: async () => { if (isFailing) throw refused; } });
  await h.request(CLAIMED);
  const { link } = await (await h.adminPost(`/admin/requests/${idOf(await h.dashboard(h.cookie))}/approve`, h.cookie)).json();
  isFailing = false;
  await h.join(link);
  assert.equal((await h.accounts())[0].isEmailUnproved, true);
  assert.deepEqual([h.sent.at(-1).to, h.sent.at(-1).kind], [CLAIMED, 'confirm']);
  assert.equal((await h.ask(CLAIMED)).kind, 'confirm');
});

test('ApprovedAddress_WhoseLinkWasMailed_IsProvedAlsoAfterARestart', async t => {
  const store = createAuthMemoryStore();
  const first = await handOffice(t, { store });
  await first.request(CLAIMED);
  await first.adminPost(`/admin/requests/${idOf(await first.dashboard(first.cookie))}/approve`, first.cookie);
  const h = await handOffice(t, { store });
  const agentId = await h.join(first.sent[0].link);
  assert.deepEqual(h.sent, [], 'nothing to confirm');
  assert.deepEqual(await h.open((await h.ask(CLAIMED)).link), { status: 303, agentId });
});

test('TypedAddress_WithoutMail_ChangesNothingAndIsAskedOnceMailIsSetUp', async t => {
  const store = createAuthMemoryStore();
  const before = await handOffice(t, { store, isMailOff: true });
  const agentId = await before.byHand(CLAIMED);
  assert.equal((await before.accounts())[0].isEmailUnproved, undefined, 'no mail, nothing to confirm');
  await before.request(CLAIMED);
  assert.equal(pending(await before.dashboard(before.cookie)), 0);
  const h = await handOffice(t, { store });
  const mail = await h.ask(CLAIMED);
  assert.equal(mail.kind, 'confirm');
  await h.answer(mail.link, 'yes');
  assert.deepEqual(await h.open((await h.ask(CLAIMED)).link), { status: 303, agentId });
});

test('TypedAddress_OfAnAccountFromBefore_IsMailedItsSignInLinkAsToday', async t => {
  const store = createAuthMemoryStore();
  store.save({ version: 1, clients: [], refresh: [], access: [], browser: [], invites: [], requests: [], accounts: [{ agentId: 'gOld', name: 'Mara Rossi', createdAt: start, email: CLAIMED }] });
  const h = await handOffice(t, { store });
  assert.deepEqual(await h.open((await h.ask(CLAIMED)).link), { status: 303, agentId: 'gOld' });
});

test('TypedAddress_WithARefusedRequestFromBefore_IsStillAskedAndSignsIn', async t => {
  const h = await handOffice(t);
  await h.request(CLAIMED);
  await h.adminPost(`/admin/requests/${idOf(await h.dashboard(h.cookie))}/reject`, h.cookie);
  const agentId = await h.byHand(CLAIMED);
  await h.answer((await h.ask(CLAIMED)).link, 'yes');
  assert.deepEqual(await h.open((await h.ask(CLAIMED)).link), { status: 303, agentId });
});

test('ConfirmLink_AfterTheAdminSetsTheAddressOrRemovesTheAccount_IsDead', async t => {
  const h = await handOffice(t);
  const agentId = await h.byHand(CLAIMED), [{ link }] = h.sent;
  await h.adminPost(`/admin/accounts/${agentId}/email`, h.cookie, { email: CLAIMED });
  assert.equal((await h.accounts())[0].isEmailUnproved, undefined, 'the admin vouches for it');
  assert.equal((await h.answer(link, 'no')).status, 404);
  assert.equal((await h.ask(CLAIMED)).kind, 'signIn');
  const removed = await h.byHand('second@firm.test', 'Second Person'), last = h.sent.at(-1).link;
  await h.adminPost(`/admin/accounts/${removed}/revoke`, h.cookie);
  assert.equal((await h.answer(last, 'yes')).status, 404);
});

test('ConfirmLink_WhenTheSaveFails_CanBeAnsweredAgain', async t => {
  const inner = createAuthMemoryStore();
  let isFull = false;
  const h = await handOffice(t, { store: { load: inner.load, save(next) { if (isFull) throw new Error('disk full'); inner.save(next); } } });
  await h.byHand(CLAIMED);
  t.mock.method(console, 'error', () => {});
  for (const value of ['yes', 'no']) {
    isFull = true;
    const res = await fetch(h.base + new URL(h.sent[0].link).pathname, { method: 'POST', headers: { origin: PUBLIC }, body: new URLSearchParams({ answer: value }) });
    assert.equal(res.status, 500);
    isFull = false;
    const [account] = await h.accounts();
    assert.deepEqual([account.email, account.isEmailUnproved], [CLAIMED, true]);
  }
  assert.equal((await h.answer(h.sent[0].link, 'maybe')).status, 404, 'only yes and no are answers');
  assert.equal((await h.answer(h.sent[0].link, 'yes')).key, 'addressConfirmed');
});

test('ApprovedLinkCopiedByHand_ForAnAddressProvedMeanwhile_DoesNotTakeIt', async t => {
  t.mock.method(console, 'error', () => {});
  const h = await handOffice(t, { send: async mail => { if (!mail.kind) throw refused; } });
  await h.request(CLAIMED);
  const { link } = await (await h.adminPost(`/admin/requests/${idOf(await h.dashboard(h.cookie))}/approve`, h.cookie)).json();
  const owner = await h.byHand(CLAIMED, 'Nadia Conti');
  await h.answer(h.sent.at(-1).link, 'yes');
  await h.join(link, { name: 'Somebody Else' });
  assert.deepEqual((await h.accounts()).map(({ name, email }) => [name, email]), [['Somebody Else', undefined], ['Nadia Conti', CLAIMED]]);
  assert.deepEqual(await h.open((await h.ask(CLAIMED)).link), { status: 303, agentId: owner });
});

for (const mode of ['invite', 'open', 'domains']) {
  test(`RemovedAccount_ThatHeldAnUnprovedAddress_LeavesItsOwnerARequestTheAdminSees_${mode}`, async t => {
    const h = await handOffice(t, mode === 'invite' ? {} : { access: { mode } });
    if (mode === 'domains') h.instance.allowedDomains = ['firm.test'];
    const requests = async () => JSON.parse(await h.dashboard(h.cookie)).requests;
    if (mode === 'invite') {
      await h.request(CLAIMED);
      await h.adminPost(`/admin/requests/${(await requests())[0].id}/approve`, h.cookie);
    } else assert.equal((await h.ask(CLAIMED)).kind, 'welcome');
    const [{ link: earlier }] = h.sent;
    const other = await h.byHand(CLAIMED, 'Somebody Else');
    await h.adminPost(`/admin/accounts/${other}/revoke`, h.cookie);
    // The removed person may be the owner of the address, so nothing lets them in before the admin has decided.
    assert.equal((await h.open(earlier)).status, 404, 'a link mailed before is over');
    const mails = h.sent.length;
    for (let i = 0; i < 2; i++) await h.ask(CLAIMED);
    assert.equal(h.sent.length, mails, 'nobody comes back by themselves');
    const asked = await requests();
    assert.deepEqual(asked.map(request => request.email), [CLAIMED], 'the admin sees one request');
    await h.adminPost(`/admin/requests/${asked[0].id}/approve`, h.cookie);
    assert.notEqual(await h.join(h.sent.at(-1).link, { name: 'Nadia Conti' }), other);
    assert.equal((await h.ask(CLAIMED)).kind, 'signIn');
  });
}

test('RemovedAccount_WhoseUnprovedAddressTheAdminHadReplaced_LeavesItsOwnerARequestToo', async t => {
  const store = createAuthMemoryStore();
  const before = await handOffice(t, { store });
  await before.request(CLAIMED);
  await before.adminPost(`/admin/requests/${idOf(await before.dashboard(before.cookie))}/approve`, before.cookie);
  const other = await before.byHand(CLAIMED, 'Somebody Else');
  await before.adminPost(`/admin/accounts/${other}/email`, before.cookie, { email: 'else@firm.test' });
  await before.adminPost(`/admin/accounts/${other}/revoke`, before.cookie);
  const h = await handOffice(t, { store });
  await h.ask(CLAIMED);
  assert.deepEqual(JSON.parse(await h.dashboard(h.cookie)).requests.map(request => request.email), [CLAIMED]);
  assert.equal(h.sent.length, 0);
});

test('RemovedAccount_ThatHeldAnUnprovedAddress_ARefusedOwnerStaysRefused', async t => {
  const h = await handOffice(t);
  const other = await h.byHand(CLAIMED, 'Somebody Else');
  await h.adminPost(`/admin/accounts/${other}/revoke`, h.cookie);
  await h.ask(CLAIMED);
  await h.adminPost(`/admin/requests/${idOf(await h.dashboard(h.cookie))}/reject`, h.cookie);
  await h.ask(CLAIMED);
  assert.equal(pending(await h.dashboard(h.cookie)), 0);
});

for (const mode of ['open', 'domains']) {
  test(`RemovedPerson_WhoHadProvedTheirAddress_DoesNotComeBackByThemselves_${mode}`, async t => {
    const h = await handOffice(t, { access: { mode } });
    if (mode === 'domains') h.instance.allowedDomains = ['firm.test'];
    const agentId = await h.byHand(CLAIMED);
    await h.answer(h.sent[0].link, 'yes');
    await h.adminPost(`/admin/accounts/${agentId}/revoke`, h.cookie);
    await h.ask(CLAIMED);
    assert.equal(h.sent.length, 1);
    assert.equal(pending(await h.dashboard(h.cookie)), 1, 'the admin decides');
  });
}
