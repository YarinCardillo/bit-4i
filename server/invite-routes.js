import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { cleanName } from './agent-name.js';
import { DEFAULT_INVITE_DAYS, MAX_INVITE_DAYS, createLimiter } from './invites.js';
import { AuthSnapshotReplacedError } from './auth-store.js';
import { sendPage } from './invite-pages.js';
import { isPreviewBot } from './link-preview.js';
import { mailLanguage } from './invite-mail.js';
import { mailboxOf } from './mail-domains.js';
import { networkOf } from './network.js';

const MINUTE = 60_000;
const ADMIN_SESSION = 12 * 60 * MINUTE;
const LIMIT_WINDOW = 15 * MINUTE;
const ADMIN_FAILURES = 10;
const REDEEM_ATTEMPTS = 20;
// Failed TV codes, all addresses together. A code has 31^8 (about 8.5e11) values and a few are open at once, so 30 failures
// per 15 minutes (at most 2880 a day) leave a week-long guess below one in 10^7 per open code, while a mistyped code is still forgiven.
// The price: someone failing 30 times locks the TV out for up to 15 minutes, which the admin can wait out.
const TV_CODE_FAILURES = 30;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
// A whole office shares one address.
export const REQUEST_IP_MAX = 30;
export const REQUEST_DAILY_MAX = 50;
export const SIGN_IN_DAILY_MAX = 50;
const SIGN_IN_LINK_DAYS = 15 / (24 * 60);
export const SIGN_IN_ADDRESS_WINDOW = MINUTE;
export const SIGN_IN_ADDRESS_DAILY_MAX = 10;
// Where anybody may join: new people and repeated sign-in mails from one network, and mails to one address that has no account, in a day.
const OPEN_NETWORK_DAILY_MAX = 20;
const OPEN_ADDRESS_DAILY_MAX = 3;
const ADMIN_LINK = 15 * MINUTE;
const PAST_INVITES_FIRST = 10;
const PAST_INVITES_PAGE = 20;
const CURSOR = /^\d{1,15}\.[\w-]{12}$/;
const EMAIL_MAX = 254;
const EMAIL = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/;
const TOKEN = /^[\w-]{16,64}$/;
const ADMIN_COOKIE = '__Host-admin';
const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const TAILSCALE_LOGIN = 'tailscale-user-login';
const TV_ACCOUNT_NAME = 'TV';
/** The address as stored (trimmed, lower case), or '' when it is not a valid one. */
const cleanEmail = value => {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= EMAIL_MAX && EMAIL.test(email) ? email : '';
};
/** Set on the browser that asked for a link: opened there, the link signs in without a press. A mail scanner does not have it. */
const ASKED_COOKIE = 'bit4i-asked';
/** An agent's authorization that waits for its person to sign in first. */
export const NEXT_COOKIE = 'bit4i-next';
const NEXT_PATH = /^\/authorize\?[\x21-\x7e]{1,3000}$/;
const cookieValue = (req, name) => req.headers.cookie?.split(/; */).find(pair => pair.startsWith(name + '='))?.slice(name.length + 1);
/** What the name field starts with: mara.rossi@ is Mara Rossi. */
const nameFromEmail = email => cleanName(email.split('@')[0].split(/[^\p{L}]+/u).filter(Boolean).map(word => word[0].toUpperCase() + word.slice(1)).join(' ')) || '';
const form = express.urlencoded({ extended: false, limit: '1kb' });
const digest = value => createHash('sha256').update(String(value)).digest();

/** Remembers that the visitor came through ?follow=me while they sign in. */
export const FOLLOW_COOKIE = 'bit4i-follow';
export const FOLLOW_OPTIONS = { httpOnly: true, secure: true, sameSite: /** @type {const} */ ('lax'), path: '/' };

/**
 * The invite page on app, and the admin page on adminApp, which the host serves on a separate private listener. redeem(token, name, res, email, invite) spends the invite and starts the
 * account's session on res, or returns false; revokeAccount(id) also ends its tokens; save() stores the book.
 */
export function mountInviteRoutes(app, adminApp, { issuerUrl, now, book, save, adminToken, adminLogins = [], pageShell, adminShell, redeem, revokeAccount, accountActivity, connectedAgent, sendAccessMail, gateForm, access: accessInfo, showsFirstNames = true }) {
  // Save the book, undoing the change in memory when the write failed; a replaced snapshot is already the new state.
  function commit(undo) {
    try {
      save();
    } catch (error) {
      if (!(error instanceof AuthSnapshotReplacedError)) undo();
      throw error;
    }
  }
  const sessions = new Map();
  const cookieOf = req => req.headers.cookie?.split(/; */).find(pair => pair.startsWith(ADMIN_COOKIE + '='))?.slice(ADMIN_COOKIE.length + 1);
  const logins = new Set(adminLogins.map(login => login.trim().toLowerCase()).filter(Boolean));
  // `tailscale serve` strips client copies of this header and sets it for tailnet users; it is only believed from its loopback proxy.
  const isTailscaleAdmin = req => logins.has((req.headers[TAILSCALE_LOGIN] ?? '').toLowerCase()) && LOOPBACK.has(req.socket.remoteAddress);
  const isAdmin = req => isTailscaleAdmin(req) || sessions.get(cookieOf(req)) > now();
  // The admin page is reached on its own address (a private one), so its forms post from that origin, not the public one.
  const isAdminOrigin = req => URL.canParse(req.headers.origin ?? '') && new URL(req.headers.origin).host === req.headers.host;
  /** The one link that signs in to the admin page without the token; a new one replaces the last. */
  let adminLink = { key: '', expiresAt: 0 };
  function createAdminLink() {
    adminLink = { key: randomBytes(32).toString('base64url'), expiresAt: now() + ADMIN_LINK };
    return '/admin/once/' + adminLink.key;
  }
  const access = { isAdmin, isAdminOrigin, createAdminLink };
  if (!adminToken) return access;
  const redeemLimit = createLimiter({ max: REDEEM_ATTEMPTS, windowMs: LIMIT_WINDOW, now });
  // One bucket for everyone: the admin token is the only thing to guess, and a forged address must not reset it.
  const adminLimit = createLimiter({ max: ADMIN_FAILURES, windowMs: LIMIT_WINDOW, now });
  const isSameOrigin = req => req.headers.origin === issuerUrl.origin;
  const show = (res, data, status) => sendPage(res, pageShell(), data, { status, canFetch: data.page === 'gate' });
  const tvCodeLimit = createLimiter({ max: TV_CODE_FAILURES, windowMs: LIMIT_WINDOW, now });
  const invalid = res => show(res, { page: 'message', key: 'invalid' }, 404);
  const isOpenOffice = accessInfo?.mode === 'open';
  // Where anybody watches, a name taken from the address would publish a part of it.
  const nameNote = isOpenOffice && showsFirstNames && { isNamePublic: true };
  const mailNote = sendAccessMail && { hasMail: true };
  /** After the sign-in: back to the agent's authorization that asked for it, to the player's agent, or to where the link leads. */
  function goOn(req, res, destination) {
    const saved = cookieValue(req, NEXT_COOKIE), next = saved ? Buffer.from(saved, 'base64url').toString() : '';
    const isFollowing = destination === '/' && cookieValue(req, FOLLOW_COOKIE) === 'me';
    if (next) res.clearCookie(NEXT_COOKIE, FOLLOW_OPTIONS);
    if (isFollowing) res.clearCookie(FOLLOW_COOKIE, FOLLOW_OPTIONS);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(303, NEXT_PATH.test(next) ? next : isFollowing ? '/?follow=me' : destination);
  }

  // ---- invite ----
  // /invito stays for ever: links already mailed and shared use it.
  app.get(['/invite/:token', '/invito/:token'], (req, res) => {
    const { token } = req.params;
    if (redeemLimit.isBlocked(req.ip)) return show(res, { page: 'message', key: 'invalid' }, 429);
    if (!TOKEN.test(token) || !book.open(token)) {
      redeemLimit.record(req.ip);
      return invalid(res);
    }
    // ?tv=1 is the office screen's one-step setup: a single GET spends a TV invite as «TV» and opens TV mode. Any other invite, a TV invite without ?tv=1, or a link preview's GET, shows the normal form.
    if (req.query.tv !== '1' || !book.open(token).tv || isPreviewBot(req.headers['user-agent'])) {
      const invite = book.open(token);
      if (invite.proves) return show(res, { page: 'address', action: req.path, name: book.account(invite.renews).name, email: invite.proves }, 200);
      // Whoever holds a renewal link can sign the account in, so the page may name it and its agent.
      const isBot = isPreviewBot(req.headers['user-agent']);
      if (invite.signIn && !isBot && cookieValue(req, ASKED_COOKIE) && redeem(token, '', res)) return goOn(req, res, '/');
      const returning = invite.renews && { name: book.account(invite.renews).name.split(' ')[0], agent: connectedAgent(invite.renews) };
      return show(res, { page: 'invite', action: req.path, isRenewal: !!invite.renews, askEmail: !invite.renews && !invite.email, ...mailNote, ...(!invite.renews && nameNote), ...(invite.email && !isOpenOffice && { name: nameFromEmail(invite.email) }), ...returning }, 200);
    }
    if (!redeem(token, TV_ACCOUNT_NAME, res)) return invalid(res);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(303, '/tv');
  });
  app.post(['/invite/:token', '/invito/:token'], form, (req, res) => {
    const { token } = req.params;
    if (!isSameOrigin(req)) return invalid(res);
    if (redeemLimit.isBlocked(req.ip)) return show(res, { page: 'message', key: 'invalid' }, 429);
    const name = cleanName(req.body?.name);
    // A new account lands on the guide that connects its agent; a renewal already has one and goes to the map.
    const invite = TOKEN.test(token) ? book.open(token) : undefined;
    if (invite?.proves) return answerAddress(req, res, book.account(invite.renews));
    const destination = invite?.renews ? '/' : '/join';
    // Every new account has an address to mail its sign-in links to: the invite's own, or the one typed here.
    const askEmail = !!invite && !invite.renews && !invite.email;
    const email = askEmail ? cleanEmail(req.body?.email) : undefined;
    if (invite && !invite.renews) {
      // A typed address is not proof of owning it, so it never takes one away from another account.
      const errorKey = name === null ? 'nameRefused' : !name ? 'inviteNameNeeded' : email === '' ? 'requestInvalid' : email && book.accountByEmail(email) ? 'inviteEmailTaken' : undefined;
      if (errorKey === 'inviteEmailTaken') redeemLimit.record(req.ip);
      if (errorKey) return show(res, { page: 'invite', action: req.path, askEmail, errorKey, ...mailNote, ...nameNote, ...(name === null && { nameError: true }), name: name ?? req.body.name, email: String(req.body?.email ?? '').slice(0, EMAIL_MAX) }, 400);
    }
    if (!invite || !redeem(token, name, res, email)) {
      redeemLimit.record(req.ip);
      return invalid(res);
    }
    goOn(req, res, destination);
    const address = email ?? invite.email, account = address && sendAccessMail && book.accountByEmail(address);
    if (account?.emailUnproved) sendLink(address, mailLanguage(req.body?.lang), account, networkOf(req.ip));
  });
  /** The owner of a typed address says whether the account is theirs. It takes a press: a mail scanner opens links too. */
  function answerAddress(req, res, account) {
    const answer = req.body?.answer;
    if (answer !== 'yes' && answer !== 'no') return invalid(res);
    commit(answer === 'yes' ? book.setEmail(account, account.email) : book.releaseEmail(account));
    show(res, { page: 'message', key: answer === 'yes' ? 'addressConfirmed' : 'addressReleased' }, 200);
  }

  // ---- TV code ----
  // Signed out, /tv asks for the code; a signed-in browser goes on to the picture. Wrong, used, expired, revoked and
  // limited codes all get the same page and line, so the answer tells a guesser nothing.
  const tvCodePage = (res, status, hasError) => show(res, { page: 'tvCode', hasError }, status);
  app.get('/tv', (req, res, next) => app.hasSession(req) ? next() : tvCodePage(res, 200, false));
  app.post('/tv', form, (req, res) => {
    if (!isSameOrigin(req)) return invalid(res);
    if (redeemLimit.isBlocked(req.ip) || tvCodeLimit.isBlocked('all')) return tvCodePage(res, 429, true);
    const invite = typeof req.body?.code === 'string' ? book.openByCode(req.body.code) : undefined;
    if (!invite || !redeem(undefined, TV_ACCOUNT_NAME, res, undefined, invite)) {
      redeemLimit.record(req.ip);
      tvCodeLimit.record('all');
      return tvCodePage(res, 401, true);
    }
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(303, '/tv');
  });

  // ---- access requests ----
  // Every outcome but a malformed address gets the same page, sent before the address is looked up,
  // so neither the answer nor its timing tells a bot or a stranger anything.
  const requestIpLimit = createLimiter({ max: REQUEST_IP_MAX, windowMs: HOUR, now });
  const requestDailyLimit = createLimiter({ max: REQUEST_DAILY_MAX, windowMs: DAY, now });
  // Sign-in mails: limited per hashed address first, so a limited address spends nothing of the daily budget they share.
  const signInWindowLimit = createLimiter({ max: 1, windowMs: SIGN_IN_ADDRESS_WINDOW, now });
  const signInAddressLimit = createLimiter({ max: SIGN_IN_ADDRESS_DAILY_MAX, windowMs: DAY, now });
  const signInDailyLimit = createLimiter({ max: SIGN_IN_DAILY_MAX, windowMs: DAY, now });
  // The first of the day is outside the budgets: nobody else can use it up for the whole office.
  const signInFirstLimit = createLimiter({ max: 1, windowMs: DAY, now });
  const openSignInLimit = createLimiter({ max: OPEN_NETWORK_DAILY_MAX, windowMs: DAY, now });
  // Its own budget: made-up addresses of a welcome company cannot use up the sign-in links of the people already in.
  const welcomeDailyLimit = createLimiter({ max: SIGN_IN_DAILY_MAX, windowMs: DAY, now });
  const openNetworkLimit = createLimiter({ max: OPEN_NETWORK_DAILY_MAX, windowMs: DAY, now });
  const openAddressLimit = createLimiter({ max: OPEN_ADDRESS_DAILY_MAX, windowMs: DAY, now });
  const linkTo = token => new URL('/invite/' + token, issuerUrl).href;
  const received = res => show(res, { page: 'message', key: 'requestReceived' }, 200);
  function storeRequest(email, lang) {
    if (requestDailyLimit.isBlocked('all')) return;
    const id = book.addRequest(email, lang);
    if (id) {
      requestDailyLimit.record('all');
      commit(() => book.removeRequest(id));
    }
  }
  /**
   * Mail a link to an address: a sign-in link to an account, or the question whether that account is theirs while the address
   * is not proved; an invite to somebody welcome without one. The mail is not awaited.
   */
  function sendLink(email, lang, account, network) {
    const isUnproved = !!account?.emailUnproved;
    // Counted apart: whoever has just answered can ask for a sign-in link in the same minute.
    const address = digest((isUnproved ? 'confirm:' : '') + mailboxOf(email)).toString('base64url');
    /** @type {Array<[ReturnType<typeof createLimiter>, string]>} */
    const limits = [[signInWindowLimit, address], [signInAddressLimit, address]];
    if (!account) {
      limits.push([welcomeDailyLimit, 'all']);
      if (isOpenOffice) limits.push([openNetworkLimit, network], [openAddressLimit, address]);
    } else if (!signInFirstLimit.isBlocked(address)) limits.push([signInFirstLimit, address]);
    else {
      limits.push([signInDailyLimit, 'all']);
      if (isOpenOffice) limits.push([openSignInLimit, network]);
    }
    if (limits.some(([limit, key]) => limit.isBlocked(key))) {
      // Somebody just mailed has their link; any other newcomer waits for the admin.
      if (!account && !signInWindowLimit.isBlocked(address)) storeRequest(email, lang);
      return;
    }
    for (const [limit, key] of limits) limit.record(key);
    const made = isUnproved ? book.createSignIn(DEFAULT_INVITE_DAYS, account.agentId, account.email)
      : account ? book.createSignIn(SIGN_IN_LINK_DAYS, account.agentId) : book.createWelcome(email, lang);
    commit(() => made.undo ? made.undo() : book.discard(made.id));
    Promise.resolve(sendAccessMail({ to: email, link: linkTo(made.token), lang, kind: isUnproved ? 'confirm' : account ? 'signIn' : 'welcome' }))
      .catch(error => console.error('Sign-in mail failed', error?.status, error?.resendName));
  }
  app.post('/request-access', form, (req, res) => {
    if (!isSameOrigin(req)) return invalid(res);
    const email = cleanEmail(req.body?.email);
    if (req.body?.website) return received(res);
    if (!email) return show(res, { page: 'gate', ...gateForm(), hasError: true }, 400);
    const isOverIpLimit = requestIpLimit.isBlocked(req.ip);
    requestIpLimit.record(req.ip);
    res.cookie(ASKED_COOKIE, '1', { ...FOLLOW_OPTIONS, maxAge: LIMIT_WINDOW });
    received(res);
    if (isOverIpLimit) return;
    const lang = mailLanguage(req.body?.lang);
    const account = sendAccessMail && book.accountByEmail(email);
    if (account || sendAccessMail && book.isWelcome(email)) return sendLink(email, lang, account, networkOf(req.ip));
    storeRequest(email, lang);
  });

  // ---- admin ----
  // The page is a client page of the app's bundle; the server gives it the empty shell and this JSON API.
  const post = (path, handler) => adminApp.post(path, form, (req, res) => {
    if (!isAdminOrigin(req) || !isAdmin(req)) return res.sendStatus(isAdmin(req) ? 403 : 401);
    handler(req, res);
  });
  adminApp.get('/admin', (req, res) => sendPage(res, adminShell(), undefined, { canFetch: true }));
  const inviteRow = ({ id, state, createdAt, expiresAt, usedBy, forName, email, tv, token, code }) =>
    ({ id, state, createdAt, expiresAt, usedBy, forName, email, tv: !!tv, ...(token && { link: linkTo(token) }), ...(code && { code }) });
  // Signed out, the page learns how to sign in: with the token form, or not at all (a login outside the allowed list).
  adminApp.get('/admin/api/state', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(req)) return res.status(401).json({ signIn: logins.size ? 'login' : 'token' });
    const past = book.pastInvites({ limit: PAST_INVITES_FIRST });
    res.json({ canSignOut: sessions.has(cookieOf(req)), defaultDays: DEFAULT_INVITE_DAYS, maxDays: MAX_INVITE_DAYS,
      requests: book.listRequests().map(({ id, email, createdAt }) => ({ id, email, createdAt })),
      invites: [...book.openInvites(), ...past.invites].map(inviteRow), pastTotal: past.total, pastCursor: past.cursor,
      ...(accessInfo && { access: { ...accessInfo, hasMail: !!sendAccessMail, isStopped: book.isStopped() } }),
      // Those who cannot be mailed a sign-in link come first.
      accounts: accountActivity(book.listAccounts()).sort((a, b) => Number(!!a.email) - Number(!!b.email)) });
  });
  adminApp.get('/admin/api/invites', (req, res) => {
    res.set('Cache-Control', 'no-store');
    if (!isAdmin(req)) return res.sendStatus(401);
    const { cursor } = req.query;
    if (typeof cursor !== 'string' || !CURSOR.test(cursor)) return res.sendStatus(400);
    const past = book.pastInvites({ before: cursor, limit: PAST_INVITES_PAGE });
    res.json({ invites: past.invites.map(inviteRow), total: past.total, cursor: past.cursor });
  });
  function startSession(res) {
    const key = randomBytes(32).toString('base64url');
    sessions.set(key, now() + ADMIN_SESSION);
    res.cookie(ADMIN_COOKIE, key, { httpOnly: true, secure: true, sameSite: 'strict', path: '/', maxAge: ADMIN_SESSION });
  }
  adminApp.post('/admin/login', form, (req, res) => {
    if (logins.size) return res.sendStatus(404);
    if (!isAdminOrigin(req)) return res.sendStatus(403);
    if (adminLimit.isBlocked('admin')) return res.sendStatus(429);
    const presented = req.body?.token;
    if (typeof presented !== 'string' || !timingSafeEqual(digest(presented), digest(adminToken))) {
      adminLimit.record('admin');
      return res.sendStatus(401);
    }
    startSession(res);
    res.redirect(303, '/admin');
  });
  // A spent or late link lands on the page's own sign-in form.
  adminApp.get('/admin/once/:key', (req, res) => {
    if (timingSafeEqual(digest(req.params.key), digest(adminLink.key)) && adminLink.expiresAt > now()) {
      adminLink = { key: '', expiresAt: 0 };
      startSession(res);
    }
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(303, '/admin');
  });
  post('/admin/logout', (req, res) => {
    sessions.delete(cookieOf(req));
    res.clearCookie(ADMIN_COOKIE, { httpOnly: true, secure: true, sameSite: 'strict', path: '/' }).redirect(303, '/admin');
  });
  post('/admin/sign-ups', (req, res) => {
    const before = book.isStopped();
    book.setStopped(req.body?.stopped === '1');
    commit(() => book.setStopped(before));
    res.redirect(303, '/admin');
  });
  post('/admin/invites', (req, res) => {
    const days = req.body?.days ? Number(req.body.days) : DEFAULT_INVITE_DAYS;
    if (!Number.isInteger(days) || days < 1 || days > MAX_INVITE_DAYS) return res.sendStatus(400);
    const { token, id, code } = book.create(days, undefined, req.body?.tv === '1');
    commit(() => book.discard(id));
    res.json({ link: linkTo(token), ...(code && { code }) });
  });
  post('/admin/invites/:id/revoke', (req, res) => {
    if (book.revokeInvite(req.params.id)) commit(() => book.unrevoke(req.params.id));
    res.redirect(303, '/admin');
  });
  // Approve is the "new invite" button for a requester: same default days, and the link goes by mail when it can.
  post('/admin/requests/:id/approve', async (req, res) => {
    const request = book.request(req.params.id);
    if (request?.status !== 'pending') return res.sendStatus(404);
    const { token, id } = book.createApproved(request.email);
    request.status = 'approved';
    commit(() => { book.discard(id); request.status = 'pending'; });
    const link = linkTo(token);
    try {
      if (!sendAccessMail) throw new Error('mail is not set up');
      await sendAccessMail({ to: request.email, link, lang: request.lang });
      book.markMailed(id);
    } catch (error) {
      if (sendAccessMail) console.error('Access mail failed', error?.status, error?.resendName);
      return res.json({ link, isMailed: false });
    }
    save();
    res.redirect(303, '/admin');
  });
  post('/admin/requests/:id/reject', (req, res) => {
    const request = book.request(req.params.id);
    if (request?.status !== 'pending') return res.sendStatus(404);
    request.status = 'rejected';
    const restoreInvites = book.revokeInvitesTo([request.email]);
    commit(() => { restoreInvites(); request.status = 'pending'; });
    res.redirect(303, '/admin');
  });
  post('/admin/accounts/:id/link', (req, res) => {
    const account = book.account(req.params.id);
    if (!account || account.revoked) return res.sendStatus(404);
    const { token, id } = book.create(DEFAULT_INVITE_DAYS, account.agentId);
    commit(() => book.discard(id));
    res.json({ link: linkTo(token) });
  });
  // Accounts made before addresses were kept, or from a hand-copied link, get theirs here.
  post('/admin/accounts/:id/email', (req, res) => {
    const account = book.account(req.params.id);
    if (!account || account.revoked) return res.sendStatus(404);
    const email = cleanEmail(req.body?.email);
    if (!email) return res.sendStatus(400);
    const owner = book.accountByEmail(email);
    if (owner && owner !== account) return res.status(409).json({ error: 'emailTaken' });
    commit(book.setEmail(account, email));
    res.redirect(303, '/admin');
  });
  post('/admin/accounts/:id/revoke', (req, res) => {
    revokeAccount(req.params.id);
    res.redirect(303, '/admin');
  });
  return access;
}
