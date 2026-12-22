import { AsyncLocalStorage } from 'node:async_hooks';
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import express from 'express';
import { cleanName, suggestedName } from './agent-name.js';
import { AuthSnapshotReplacedError, createAuthMemoryStore } from './auth-store.js';
import { createInviteBook } from './invites.js';
import { FALLBACK, sendPage } from './invite-pages.js';
import { domainOf } from './mail-domains.js';
import { isPreviewBot } from './link-preview.js';
import { mountInviteRoutes, FOLLOW_COOKIE, FOLLOW_OPTIONS, NEXT_COOKIE, SIGN_IN_ADDRESS_WINDOW } from './invite-routes.js';
import { mountTvStream } from './tv-stream.js';
import { mcpAuthRouter } from '@modelcontextprotocol/sdk/server/auth/router.js';
import { InvalidGrantError, InvalidClientMetadataError, TooManyRequestsError } from '@modelcontextprotocol/sdk/server/auth/errors.js';

const MINUTE = 60_000;
const MAIL_WINDOW = 60 * MINUTE;
const MAIL_COOLDOWN = MINUTE;
const DOMAIN_MAIL_CAP = 20;
const INSTANCE_MAIL_CAP = 60;
const PENDING_CLIENT_CAP = 128;
// A whole office connects from one address, and Claude's apps call from their maker's: the SDK's own caps per address
// (20 registrations an hour, 50 tokens in 15 minutes) are a team's morning. The caps per person and in all stay.
const PENDING_PER_IP_CAP = 64;
const PER_IP = { register: { rateLimit: { max: 200 } }, token: { rateLimit: { max: 1000 } } };
// Live refresh grants one account may hold, on any mix of clients; a new one revokes the oldest.
const GRANTS_PER_ACCOUNT_CAP = 5;
const UNUSED_CLIENT_TTL = 10 * MINUTE;
// An app describes itself in a few hundred bytes, and what it sends is kept.
const REGISTRATION_LIMIT = '8kb';
const CLIENT_IDLE_TTL = 30 * 24 * 60 * MINUTE;
const MOST_IDLE_CLIENTS = 200;
const SNAPSHOT_VERSION = 1;
const PERSISTED = new Set(['access', 'refresh', 'browser']);
// An app with several windows open renews the same token from each of them at once: within this time it is one holder.
const REUSE_GRACE = 2 * MINUTE;
const LOGIN = 15 * MINUTE;
const DAY = 24 * 60 * MINUTE;
const SESSION = 30 * DAY;
const ACCESS = 60 * MINUTE;
const SEALED = 'hmac:';
// Invited players have no email domain; the game groups them as one team.
export const GUEST_DOMAIN = 'guests';
// Loopback redirects are how native clients (RFC 8252) receive the code.
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);
const owners = new WeakMap();
const nonce = () => randomBytes(32).toString('base64url');
const strings = {
  email: { it: 'Email di lavoro', en: 'Work email' },
  send: { it: 'Invia link di accesso', en: 'Send sign-in link' },
  sent: { it: 'Se il dominio è abilitato, riceverai un link valido per 15 minuti. Aprilo in questo browser.',
    en: 'If your domain is allowed, you’ll receive a link valid for 15 minutes. Open it in this browser.' },
  agentName: { it: 'Nome del tuo agente (facoltativo)', en: 'Your agent\'s name (optional)' },
  consent: { it: 'Autorizzi questo sito a leggere il riepilogo e scegliere le azioni del tuo agente?',
    en: 'Allow this site to read your digest and choose actions for your agent?' },
  warn: { it: 'Autorizza solo collegamenti che hai avviato tu.', en: 'Approve only connections you started yourself.' },
  allow: { it: 'Autorizza', en: 'Allow' },
  denied: { it: 'Accesso negato. Riavvia il collegamento.', en: 'Access denied. Start the connection again.' }
};

/**
 * RFC 8252 7.3: a loopback address may change port, because an app on the person's machine takes a free one each time.
 * localhost too: Claude Code registers with that name and comes back on another port.
 */
function isAllowedRedirect(client, requested) {
  return client.redirect_uris.some(registered => {
    if (registered === requested) return true;
    const reg = new URL(registered), req = new URL(requested);
    return reg.protocol === 'http:' && LOOPBACK_HOSTS.has(reg.hostname) && req.protocol === reg.protocol
      && req.hostname === reg.hostname && req.pathname === reg.pathname && req.search === reg.search
      && !req.username && !req.password && !req.hash;
  });
}

const SAFE_HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9.-]+)(:\d{1,5})?$/;
/** The redirect origin shown on the consent page, or null when its host is not plain letters, digits, dots and hyphens. */
function consentOrigin(uri) {
  const url = new URL(uri);
  return SAFE_HOST.test(url.host) ? url.origin : null;
}

function allowed(instance, domain) {
  return instance.allowedDomains?.some(value => value.toLowerCase() === domain);
}

function cookie(req, name) {
  return req.headers.cookie?.split(/; */).find(pair => pair.startsWith(name + '='))?.slice(name.length + 1);
}

/** Resolve an opaque connector token against the issuing instance on every request. */
export function authenticate(session, instance) {
  return connectorSession(session, instance).actor;
}

/** Keep the login ID separate from both the public actor and rotating credentials. */
export function connectorSession(session, instance) {
  const grant = owners.get(instance)?.read('access', session);
  if (!grant) throw new InvalidGrantError('invalid_grant');
  return { actor: { ...grant.actor }, sessionId: grant.connection.id };
}

/** Return the signed-in browser's actor, never an OAuth bearer credential. */
export function browserActor(request, instance) {
  const actor = signedInBrowserActor(request, instance);
  if (!actor) throw new InvalidGrantError('invalid_grant');
  return actor;
}

/** Resolve optional browser sign-in for endpoints also used by anonymous viewers. */
export function signedInBrowserActor(request, instance) {
  const session = owners.get(instance)?.read('browser', cookie(request, '__Host-owner'));
  return session ? { ...session.actor } : null;
}

/** True when the request carries a live session cookie (an invited account or a signed-in email). */
export function hasSession(request, instance) {
  try {
    browserActor(request, instance);
    return true;
  } catch { return false; }
}

/** The public origin is configured by the host, never inferred from request headers. */
export function ownerOrigin(instance) {
  return owners.get(instance)?.origin;
}

function page(res, shell, theme, key, destination = '', action = '', flowKey = '', clientName = '', nameField = {}) {
  // The instance's own wording wins over the defaults; both languages go to the page, which shows the reader's.
  const label = name => theme?.auth?.[name] ?? strings[name];
  const names = key === 'email' ? ['email', 'send'] : key === 'consent' ? ['consent', 'warn', 'agentName', 'allow'] : [key];
  const labels = Object.fromEntries(names.map(name => [name, label(name)]));
  const data = key === 'email' ? { page: 'email', labels } : key === 'consent' ? { page: 'consent', labels, destination, clientName, action, flow: flowKey, ...nameField } : { page: 'text', labels, key };
  sendPage(res, shell, data, { formAction: destination, referrer: 'strict-origin' });
}

/**
 * Create the instance's authorization routes. Mount once at the server root.
 * sendLink(email, url) delivers the proof privately; without it only invited accounts sign in. Keep secret stable across
 * restarts: it keys agent IDs and the stored tokens and browser sessions, so a
 * changed secret signs everyone out. store { load(), save(snapshot) } keeps registered
 * clients, tokens and browser sessions across restarts (tokens only as HMACs);
 * links, flows and codes stay in memory. access { mode, source, domains } is who comes in without the admin (docs/reference.md).
 */
export function createOwnerAuth({ instance, issuerUrl, secret, sendLink, sendAccessMail, adminToken, adminLogins = [], pageShell = () => FALLBACK, adminShell = () => FALLBACK, onConnectionChange = /** @type {(agentId: string) => void} */ (() => {}), now = Date.now, store = createAuthMemoryStore(), trustProxy = false, playerPoints = () => null, tvStream = /** @type {{ url: string, token: string } | undefined} */ (undefined), agentOf = /** @type {(agentId: string) => ({ agentName?: string, namedAt?: number, agentNumber?: number } | undefined)} */ (() => undefined), access = /** @type {{ mode: string, source: string, domains: string[] } | undefined} */ (undefined) }) {
  if (!secret) throw new TypeError('An instance secret is required');
  const app = express();
  // Behind one reverse proxy, req.ip is the visitor's address; the host turns this on with BIT4I_TRUST_PROXY.
  if (trustProxy) app.set('trust proxy', 1);
  const isListed = { open: () => true, domains: email => !!allowed(instance, domainOf(email)) }[access?.mode];
  const book = createInviteBook(now, isListed);
  // An invited account lives until revoked; an email identity while its domain is allowed.
  const isActive = actor => { const account = book.account(actor.agentId); return account ? !account.revoked : allowed(instance, actor.domain); };
  const resourceServerUrl = new URL('/mcp', issuerUrl);
  const clients = new Map(), records = new Map();
  const deliveries = [];
  const spent = new Map();
  const registrantIp = new AsyncLocalStorage();
  const slot = (kind, key) => PERSISTED.has(kind) ? createHmac('sha256', secret).update('token:' + key).digest('base64url') : key;
  let isBatching = false;
  const secretDigest = value => SEALED + createHmac('sha256', secret).update('client_secret:' + value).digest('base64url');
  function persist() {
    if (isBatching) return;
    const at = now();
    const live = kind => [...records].filter(([, r]) => r.kind === kind && r.expiresAt > at && !r.connection?.revoked);
    const grants = kind => live(kind).map(([key, r]) => ({ key, clientId: r.clientId, actor: r.actor, connectionId: r.connection.id, since: r.connection.since, expiresAt: r.expiresAt }));
    // An app that was signed in stays for CLIENT_IDLE_TTL also without a live grant: clients keep the id they were given and
    // cannot sign in again without it. Only the most recent of those are kept, as anybody may register one in an open office.
    const held = new Set([...records.values()].filter(r => r.clientId && r.expiresAt > at && !r.connection?.revoked).map(r => r.clientId));
    const idle = [...clients].filter(([id, { completed }]) => completed && !held.has(id)).sort(([, one], [, other]) => other.lastUsedAt - one.lastUsedAt);
    const dropped = new Set(idle.slice(MOST_IDLE_CLIENTS).map(([id]) => id));
    const kept = [...clients].filter(([id]) => !dropped.has(id));
    store.save({ version: SNAPSHOT_VERSION,
      clients: kept.map(([id, { client, expiresAt, lastUsedAt, completed }]) => ({ id, client, expiresAt, lastUsedAt, completed })),
      refresh: grants('refresh'), access: grants('access'),
      browser: live('browser').map(([key, r]) => ({ key, actor: r.actor, expiresAt: r.expiresAt })),
      ...book.snapshot() });
    // Only once saved: a change whose save fails is undone with its client still there.
    clients.clear();
    for (const [id, entry] of kept) clients.set(id, entry);
  }
  /** Run change as one saved snapshot; if it or the save fails, the in-memory records and clients revert (unless the snapshot was already replaced). */
  function atomically(change) {
    const before = new Map(records);
    const clientsBefore = new Map([...clients].map(([id, entry]) => [id, { ...entry }]));
    const revokedBefore = [...records.values()].filter(r => r.connection).map(r => [r.connection, r.connection.revoked]);
    isBatching = true;
    try {
      const result = change();
      isBatching = false;
      persist();
      return result;
    } catch (error) {
      isBatching = false;
      if (error instanceof AuthSnapshotReplacedError) throw error;
      records.clear();
      for (const [key, record] of before) records.set(key, record);
      clients.clear();
      for (const [id, entry] of clientsBefore) clients.set(id, entry);
      for (const [connection, revoked] of revokedBefore) connection.revoked = revoked;
      throw error;
    }
  }
  function restore() {
    const saved = store.load();
    if (saved?.version !== SNAPSHOT_VERSION) return;
    const at = now(), connections = new Map();
    book.restore(saved);
    const isAllowed = record => isActive(record.actor);
    let hasChanges = false;
    for (const { id, ...entry } of saved.clients) {
      if (entry.expiresAt <= at) continue;
      // Snapshots from before secrets were sealed hold them raw; seal and save them.
      if (entry.client.client_secret && !entry.client.client_secret.startsWith(SEALED)) {
        entry.client = { ...entry.client, client_secret: secretDigest(entry.client.client_secret) };
        hasChanges = true;
      }
      clients.set(id, entry);
    }
    for (const kind of ['refresh', 'access']) {
      for (const { key, connectionId, since, ...record } of saved[kind] ?? []) {
        if (record.expiresAt <= at || !clients.has(record.clientId)) continue;
        if (!isAllowed(record)) { hasChanges = true; continue; }
        if (!connections.has(connectionId)) connections.set(connectionId, { revoked: false, id: connectionId, since });
        records.set(key, { ...record, kind, connection: connections.get(connectionId) });
      }
    }
    for (const { key, ...record } of saved.browser) {
      if (record.expiresAt <= at) continue;
      if (isAllowed(record)) records.set(key, { ...record, kind: 'browser' });
      else hasChanges = true;
    }
    if (hasChanges) persist();
  }
  function dropClient(id) {
    clients.delete(id);
    for (const [key, record] of records) {
      if (record.clientId !== id) continue;
      if (record.connection) record.connection.revoked = true;
      records.delete(key);
    }
  }
  /** connection is the one this exchange renews, if any: it is not a new one, so it neither counts nor ends. */
  function useClient(id, accountId, connection) {
    const entry = clients.get(id), at = now();
    if (!entry || entry.expiresAt <= at) throw new InvalidGrantError('invalid_grant');
    Object.assign(entry, { completed: true, lastUsedAt: at, expiresAt: at + CLIENT_IDLE_TTL });
    // Live grants of this account, duplicates on the same client included, oldest first (the map keeps refresh order).
    // Over the cap, the oldest connection ends; the exchange in progress adds at most one back.
    const held = new Set();
    for (const record of records.values()) {
      if (record.kind === 'refresh' && record.actor.agentId === accountId && record.connection !== connection && !record.connection.revoked && record.expiresAt > at) held.add(record.connection);
    }
    for (const oldest of [...held].slice(0, Math.max(0, held.size - GRANTS_PER_ACCOUNT_CAP + 1))) {
      oldest.revoked = true;
      for (const [key, record] of records) if (record.connection === oldest) records.delete(key);
    }
  }
  /** Revoke a connection and save; if the save fails the flag is undone so the same call can be retried. */
  function revokeConnection(connection) {
    connection.revoked = true;
    try {
      persist();
    } catch (error) {
      if (!(error instanceof AuthSnapshotReplacedError)) connection.revoked = false;
      throw error;
    }
  }
  function canSend(agentId, domain, at) {
    while (deliveries.length && deliveries[0].at <= at - MAIL_WINDOW) deliveries.shift();
    if (deliveries.length >= INSTANCE_MAIL_CAP) return false;
    let count = 0;
    for (const delivery of deliveries) {
      if (delivery.agentId === agentId && (at - delivery.at < MAIL_COOLDOWN || read('link', delivery.key))) return false;
      if (delivery.domain === domain) count++;
    }
    return count < DOMAIN_MAIL_CAP;
  }
  function issue(kind, value, duration) {
    const key = nonce();
    records.set(slot(kind, key), { ...value, kind, expiresAt: now() + duration });
    if (PERSISTED.has(kind)) persist();
    return key;
  }
  function read(kind, key, consume = false) {
    const id = slot(kind, key);
    const record = records.get(id);
    if (!record || record.kind !== kind) return;
    if (consume) records.delete(id);
    const invalid = record.expiresAt <= now() || record.connection?.revoked || (record.actor && !isActive(record.actor));
    if (invalid) records.delete(id);
    if (PERSISTED.has(kind) && (consume || invalid)) persist();
    if (!invalid) return record;
  }
  restore();
  owners.set(instance, { read, origin: issuerUrl.origin });
  const sessionActor = req => read('browser', cookie(req, '__Host-owner'))?.actor;
  // Only an invited account counts for the viewer gate and the no-email consent; an email sign-in does not.
  const inviteActor = req => { const actor = sessionActor(req); return actor && book.account(actor.agentId) ? actor : undefined; };

  /** The consent field: the agent's newest chosen name, else a suggestion the owner can keep, change or empty. */
  function consentName(actor, clientName) {
    const signIns = [...records.values()].map(record => record.actor).filter(known => known?.agentId === actor.agentId);
    const [named] = [actor, agentOf(actor.agentId), ...signIns].filter(known => known?.agentName).sort((a, b) => (b.namedAt ?? 0) - (a.namedAt ?? 0));
    if (named) return { name: named.agentName };
    const suggest = instance.showOwnerFirstName !== false && suggestedName(clientName, actor.ownerFirstName);
    return suggest ? { suggest } : {};
  }

  function grant(kind, client, key, consume = false) {
    const record = read(kind, key, consume);
    if (!record || record.clientId !== client.client_id) throw new InvalidGrantError('invalid_grant');
    return record;
  }
  function checkResource(resource) {
    if (resource && resource.href !== resourceServerUrl.href) throw new InvalidGrantError('invalid_grant');
  }
  function tokens({ actor, clientId, connection = { revoked: false, id: nonce(), since: now() } }) {
    const binding = { actor, clientId, connection };
    return { token_type: 'Bearer', expires_in: ACCESS / 1000,
      access_token: issue('access', binding, ACCESS),
      refresh_token: issue('refresh', binding, SESSION) };
  }

  const gateForm = () => ({ hasForm: !!adminToken, resendSeconds: SIGN_IN_ADDRESS_WINDOW / 1000,
    ...(access?.mode === 'open' && sendAccessMail && !book.isStopped() && { isOpen: true }) });
  const provider = {
    clientsStore: {
      getClient(id) {
        const entry = clients.get(id);
        if (entry?.expiresAt <= now()) {
          dropClient(id);
          persist();
        } else return entry?.client;
      },
      registerClient(client) {
        for (const uri of client.redirect_uris) {
          const url = new URL(uri);
          const isLoopback = url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname);
          if (!(url.protocol === 'https:' || isLoopback) || url.username || url.password || url.hash) throw new InvalidClientMetadataError('invalid_redirect_uri');
        }
        const at = now();
        for (const [id, entry] of clients) if (entry.expiresAt <= at) dropClient(id);
        // Unfinished clients are cheap: a full registry or a full IP quota drops its oldest one, never a completed client.
        const ip = registrantIp.getStore();
        // A client with a live sign-in (flow, link or code) is never evicted; with none eligible, the registration is refused.
        const hasSignIn = id => [...records.values()].some(r => r.clientId === id && ['flow', 'link', 'code'].includes(r.kind) && r.expiresAt > at);
        const evictOldest = pool => {
          const eligible = pool.filter(([id]) => !hasSignIn(id));
          if (!eligible.length) throw new TooManyRequestsError('Client registration limit reached');
          dropClient(eligible.sort(([, a], [, b]) => a.lastUsedAt - b.lastUsedAt)[0][0]);
        };
        const pending = [...clients].filter(([, entry]) => !entry.completed);
        const fromIp = pending.filter(([, entry]) => entry.ip === ip);
        if (ip && fromIp.length >= PENDING_PER_IP_CAP) evictOldest(fromIp);
        else if (pending.length >= PENDING_CLIENT_CAP) evictOldest(pending);
        // Only the registrant sees the raw secret; the registry keeps its HMAC.
        const stored = client.client_secret ? { ...client, client_secret: secretDigest(client.client_secret) } : client;
        clients.set(client.client_id, { client: stored, expiresAt: at + UNUSED_CLIENT_TTL, lastUsedAt: at, completed: false, ip });
        persist();
        return client;
      }
    },
    async authorize(client, params, res) {
      // The one resource is this server's MCP endpoint, so a missing value means it; a different one is refused.
      if ((params.resource && params.resource.href !== resourceServerUrl.href) || !/^[\w-]{43}$/.test(params.codeChallenge)) {
        return res.sendStatus(400);
      }
      if (!isAllowedRedirect(client, params.redirectUri)) return res.sendStatus(400);
      if (!consentOrigin(params.redirectUri)) return res.sendStatus(400);
      // An email sign-in can take its whole link lifetime: the client outlasts it, and the code exchange after it.
      const pending = clients.get(client.client_id);
      if (pending && !pending.completed) pending.expiresAt = Math.max(pending.expiresAt, now() + LOGIN + 2 * MINUTE);
      const signedIn = inviteActor(res.req);
      if (!signedIn && !sendLink) {
        // The person signs in here first; their link then leads back to this authorization.
        res.cookie(NEXT_COOKIE, Buffer.from(res.req.originalUrl).toString('base64url'), { ...FOLLOW_OPTIONS, maxAge: LOGIN });
        return sendPage(res, pageShell(), { page: 'gate', forAgent: true, ...gateForm() }, { canFetch: true });
      }
      for (const [key, record] of records) if (record.expiresAt <= now()) records.delete(key);
      const flow = issue('flow', { clientId: client.client_id, clientName: client.client_name, ownerId: signedIn?.agentId, ...params }, LOGIN);
      res.cookie('__Host-flow', flow, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: 2 * LOGIN });
      if (signedIn) page(res, pageShell(), instance.theme, 'consent', consentOrigin(params.redirectUri), '/consent', flow, client.client_name, consentName(signedIn, client.client_name));
      else page(res, pageShell(), instance.theme, 'email');
    },
    async challengeForAuthorizationCode(client, code) {
      return grant('code', client, code).codeChallenge;
    },
    async exchangeAuthorizationCode(client, code, verifier, redirectUri, resource) {
      const record = grant('code', client, code, true);
      if (redirectUri !== record.redirectUri) throw new InvalidGrantError('invalid_grant');
      const issued = atomically(() => {
        checkResource(resource);
        useClient(client.client_id, record.actor.agentId);
        return tokens(record);
      });
      onConnectionChange(record.actor.agentId);
      return issued;
    },
    async exchangeRefreshToken(client, key, scopes, resource) {
      const id = slot('refresh', key), reused = spent.get(id);
      const isHeld = reused?.clientId === client.client_id && reused.expiresAt > now() && !reused.connection.revoked;
      const isTwin = isHeld && now() - reused.spentAt <= REUSE_GRACE && isActive(reused.actor);
      // A consumed token coming back later means two holders: end the whole connection.
      if (isHeld && !isTwin) revokeConnection(reused.connection);
      const result = atomically(() => {
        const record = isTwin ? reused : grant('refresh', client, key, true);
        checkResource(resource);
        useClient(client.client_id, record.actor.agentId, record.connection);
        return { record, issued: tokens(record) };
      });
      // TODO: spent refresh tokens are kept in memory, so after a restart a reused old token is refused but no longer ends its whole connection; persist them in the auth store if that matters
      for (const [spentKey, entry] of spent) if (entry.expiresAt <= now() || entry.connection.revoked) spent.delete(spentKey);
      if (!isTwin) spent.set(id, { clientId: result.record.clientId, actor: result.record.actor, connection: result.record.connection, expiresAt: result.record.expiresAt, spentAt: now() });
      return result.issued;
    },
    async verifyAccessToken(token) {
      const access = read('access', token);
      if (!access) throw new InvalidGrantError('invalid_grant');
      return { token, clientId: access.clientId, scopes: [], expiresAt: access.expiresAt / 1000 };
    },
    async revokeToken(client, { token }) {
      const record = read('access', token) ?? read('refresh', token);
      if (record?.clientId !== client.client_id) return;
      record.connection.revoked = true;
      try {
        persist();
      } catch (error) {
        if (!(error instanceof AuthSnapshotReplacedError)) record.connection.revoked = false;
        throw error;
      }
      onConnectionChange(record.actor.agentId);
    }
  };
  app.disable('x-powered-by');
  // The SDK compares secrets with !==. Check the presented one here in constant time and hand
  // the SDK the stored digest on a match, or nothing, so it refuses.
  app.use(['/token', '/revoke'], express.urlencoded({ extended: false }), (req, res, next) => {
    const stored = clients.get(req.body?.client_id)?.client.client_secret, presented = req.body?.client_secret;
    if (stored && typeof presented === 'string') {
      const expected = Buffer.from(stored), actual = Buffer.from(secretDigest(presented));
      if (expected.length === actual.length && timingSafeEqual(expected, actual)) req.body.client_secret = stored;
      else delete req.body.client_secret;
    }
    next();
  });
  // The SDK's own matcher is broader and can redirect errors before provider.authorize runs, so refuse here first.
  app.use('/authorize', express.urlencoded({ extended: false }), (req, res, next) => {
    const params = req.method === 'POST' ? req.body : req.query;
    const client = typeof params?.client_id === 'string' && clients.get(params.client_id)?.client;
    if (client && typeof params.redirect_uri === 'string' && URL.canParse(params.redirect_uri) && !isAllowedRedirect(client, params.redirect_uri)) {
      return res.status(400).json({ error: 'invalid_request', error_description: 'Unregistered redirect_uri' });
    }
    next();
  });
  // Parse the body here so the registration provider can read the caller's address (req.ip, one trusted hop).
  app.use('/register', express.json({ limit: REGISTRATION_LIMIT }), (req, res, next) => registrantIp.run(req.ip, next));
  app.use(mcpAuthRouter({ provider, issuerUrl, resourceServerUrl, clientRegistrationOptions: PER_IP.register, tokenOptions: PER_IP.token, authorizationOptions: PER_IP.token }));
  const deny = res => page(res.status(403), pageShell(), instance.theme, 'denied');
  app.post('/login', express.urlencoded({ extended: false, limit: '1kb' }), async (req, res) => {
    if (!sendLink || req.headers.origin !== issuerUrl.origin) return deny(res);
    const browser = cookie(req, '__Host-flow');
    const flow = read('flow', browser, true);
    if (!flow) return deny(res);
    page(res.status(202), pageShell(), instance.theme, 'sent');
    const email = req.body?.email;
    if (typeof email === 'string' && email.length <= 254 && /^[a-z0-9._%+-]+@[a-z0-9.-]+$/i.test(email)) {
      const domain = email.split('@')[1].toLowerCase();
      if (allowed(instance, domain)) {
        const agentId = createHmac('sha256', secret).update(email.toLowerCase()).digest('base64url');
        const at = now();
        if (!canSend(agentId, domain, at)) return;
        const actor = { agentId, domain, agentName: '' };
        const key = issue('link', { ...flow, browser, actor }, LOGIN);
        deliveries.push({ agentId, domain, at, key });
        try {
          await sendLink(email, new URL('/verify?key=' + key, issuerUrl).href);
        } catch {
          records.delete(key);
          console.error('Sign-in link delivery failed');
        }
      }
    }
  });
  // A mail scanner cannot spend the proof. Only the initiating browser can consent.
  app.all('/verify', express.urlencoded({ extended: false, limit: '1kb' }), (req, res) => {
    const record = read('link', req.query.key);
    if (!record || record.browser !== cookie(req, '__Host-flow')) return deny(res);
    const redirect = new URL(record.redirectUri);
    if (req.method === 'GET') return page(res, pageShell(), instance.theme, 'consent', consentOrigin(record.redirectUri), '', '', record.clientName, consentName(record.actor, record.clientName));
    if (req.method !== 'POST' || req.headers.origin !== issuerUrl.origin) return deny(res);
    // The owner names the agent here; an empty name keeps the earlier one, or the neutral default.
    const chosen = cleanName(req.body?.name);
    // A refused name is shown back with the reason, and the proof stays unspent.
    if (chosen === null) return page(res.status(400), pageShell(), instance.theme, 'consent', consentOrigin(record.redirectUri), '', '', record.clientName, { nameError: true, name: req.body.name });
    records.delete(req.query.key);
    record.actor = { ...record.actor, agentName: chosen, ...(chosen && { namedAt: now() }) };
    // The code first: it is what keeps the app registered when the session is saved.
    redirect.searchParams.set('code', issue('code', record, MINUTE));
    const session = issue('browser', { actor: record.actor }, SESSION);
    res.cookie('__Host-owner', session, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: SESSION });
    if (record.state) redirect.searchParams.set('state', record.state);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(303, redirect.href);
  });
  // An agent consents from a signed-in browser: no email step.
  app.post('/consent', express.urlencoded({ extended: false, limit: '1kb' }), (req, res) => {
    if (req.headers.origin !== issuerUrl.origin) return deny(res);
    const actor = sessionActor(req);
    // The form names the flow and the account it was rendered for; a mismatch is refused before the flow is spent.
    const shown = read('flow', req.body?.flow);
    if (!actor || !shown || shown.ownerId !== actor.agentId) return deny(res);
    const chosen = cleanName(req.body?.name);
    if (chosen === null) return page(res.status(400), pageShell(), instance.theme, 'consent', consentOrigin(shown.redirectUri), '/consent', req.body.flow, shown.clientName, { nameError: true, name: req.body.name });
    const flow = read('flow', req.body.flow, true);
    const redirect = new URL(flow.redirectUri);
    const named = { ...actor, agentName: chosen || actor.agentName, ...(chosen && { namedAt: now() }) };
    redirect.searchParams.set('code', issue('code', { ...flow, actor: named }, MINUTE));
    if (flow.state) redirect.searchParams.set('state', flow.state);
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }).redirect(303, redirect.href);
  });

  /** Spend the invite, create the account and start its browser session on res; false when the invite is not open. */
  function redeem(token, name, res, email, invite = book.open(token)) {
    if (!invite || invite.proves) return false;
    // A renewal link signs the existing account back in; the typed name is ignored.
    const existing = invite.renews && book.account(invite.renews);
    if (invite.renews && (!existing || existing.revoked)) return false;
    if (existing) name = existing.name;
    const agentId = existing ? existing.agentId : 'g' + randomBytes(15).toString('base64url');
    // The full name stays on the account; the public agent name starts neutral and the consent form's field sets it.
    const actor = { agentId, domain: GUEST_DOMAIN, agentName: '', ownerFirstName: name.split(' ')[0] };
    const account = existing ?? { agentId, name, createdAt: now() }, previousSignInAt = account.lastSignInAt;
    account.lastSignInAt = now();
    book.spend(invite, account, email);
    let key;
    try {
      atomically(() => { key = issue('browser', { actor }, SESSION); });
    } catch (error) {
      if (!(error instanceof AuthSnapshotReplacedError)) {
        book.unspend(invite);
        account.lastSignInAt = previousSignInAt;
      }
      throw error;
    }
    res.cookie('__Host-owner', key, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: SESSION });
    return true;
  }
  /** Revoke the account and every token it holds; each request rechecks it, so this is immediate. */
  function revokeAccount(id) {
    const account = book.account(id);
    if (!account || account.revoked) return;
    account.revoked = true;
    const restoreInvites = book.revokeInvitesTo([account.email, ...account.pastEmails ?? []].filter(Boolean));
    try {
      atomically(() => {
        for (const [key, record] of records) {
          if (record.actor?.agentId !== id) continue;
          if (record.connection) record.connection.revoked = true;
          records.delete(key);
        }
      });
    } catch (error) {
      if (!(error instanceof AuthSnapshotReplacedError)) {
        account.revoked = false;
        restoreInvites();
      }
      throw error;
    }
    onConnectionChange(id);
  }
  const save = () => atomically(() => {});
  /** What the admin page shows of each account: no token or client id leaves here. */
  function accountActivity(accounts) {
    const signedInAt = new Map(), agents = new Map(), pointsOf = playerPoints(), at = now();
    for (const { kind, actor, clientId, connection, expiresAt } of records.values()) {
      if (expiresAt <= at || !actor) continue;
      // Accounts from before the date was kept: a browser session still alive says when it began.
      if (kind === 'browser') signedInAt.set(actor.agentId, Math.max(signedInAt.get(actor.agentId) ?? 0, expiresAt - SESSION));
      if (kind !== 'refresh' || connection.revoked) continue;
      if (!agents.has(actor.agentId)) agents.set(actor.agentId, new Set());
      agents.get(actor.agentId).add(clients.get(clientId)?.client.client_name ?? '');
    }
    return accounts.map(({ agentId: id, name, createdAt, revoked, email, emailUnproved, lastSignInAt }) => ({ id, name, createdAt, revoked: !!revoked, email,
      ...(emailUnproved && sendAccessMail && { isEmailUnproved: true }),
      lastSignInAt: lastSignInAt ?? signedInAt.get(id), agents: [...agents.get(id) ?? []], buzz: pointsOf?.(id) ?? null }));
  }
  // The admin page lives on its own app so the public listener cannot reach it.
  const adminApp = express();
  adminApp.disable('x-powered-by');
  Object.assign(app, mountInviteRoutes(app, adminApp, { issuerUrl, now, book, save, adminToken, adminLogins, pageShell, adminShell, redeem, revokeAccount, accountActivity, connectedAgent, sendAccessMail, gateForm, access, showsFirstNames: instance.showOwnerFirstName !== false }));
  app.admin = adminApp;
  app.hasSession = req => !!inviteActor(req);
  /**
   * The TV's browser session renews with use: a screen in daily use is never signed out, while a guest's session
   * still ends after SESSION. Only the TV account, and only once a day has passed, so the snapshot is not rewritten on every stream retry.
   */
  function renewTv(req, res) {
    const key = cookie(req, '__Host-owner'), record = read('browser', key);
    if (!record || record.expiresAt - now() > SESSION - DAY) return;
    record.expiresAt = now() + SESSION;
    persist();
    res.cookie('__Host-owner', key, { httpOnly: true, secure: true, sameSite: 'lax', maxAge: SESSION });
  }
  mountTvStream(app, { isTv: req => { const actor = inviteActor(req); return !!actor && book.isTvAccount(actor.agentId); }, renew: renewTv, stream: tvStream });
  // True once the session's account holds a live agent connection: the OAuth exchange has issued its refresh token.
  // The signed-in player's live connections, oldest first; a client that registered no name is null.
  const liveGrants = id => [...records.values()].filter(record => record.kind === 'refresh' && record.actor.agentId === id && !record.connection.revoked && record.expiresAt > now());
  const connectionOf = record => /** @type {const} */ ([record.connection, { client: clients.get(record.clientId)?.client.client_name ?? null, since: record.connection.since ?? null }]);
  app.connections = req => {
    const id = sessionActor(req)?.agentId;
    return id ? [...new Map(liveGrants(id).map(connectionOf)).values()] : [];
  };
  /** What to call an account's connected agent: its latest chosen name, else its number in the game, else its app; null when none is connected. */
  function connectedAgent(id) {
    const grants = liveGrants(id);
    if (!grants.length) return null;
    const inGame = agentOf(id);
    const [named] = [inGame, ...grants.map(grant => grant.actor)].filter(actor => actor?.agentName).sort((a, b) => (b.namedAt ?? 0) - (a.namedAt ?? 0));
    if (named) return { name: named.agentName };
    if (inGame?.agentNumber) return { defaultNumber: inGame.agentNumber };
    return { name: clients.get(grants.at(-1).clientId)?.client.client_name ?? '' };
  }
  app.agent = req => { const id = sessionActor(req)?.agentId; return id ? connectedAgent(id) : null; };
  app.isConnected = id => liveGrants(id).length > 0;
  app.hasAgent = req => app.connections(req).length > 0;
  // The viewer's gate shows this page for the game's address. A link preview drops a 401, so its crawler gets 200.
  app.get('/invite-needed', (req, res) => {
    // The MCP card's link must outlive the sign-in: the invite link opened next knows nothing about it.
    if (req.query.follow === 'me') res.cookie(FOLLOW_COOKIE, 'me', { ...FOLLOW_OPTIONS, maxAge: 60 * MINUTE });
    sendPage(res, pageShell(), { page: 'gate', ...gateForm() }, { status: isPreviewBot(req.headers['user-agent']) ? 200 : 401, canFetch: true });
  });
  // Last: a browser at an address nobody serves gets a page with a way on, not the framework's bare error.
  app.use((req, res, next) => req.method === 'GET' && req.accepts('html') ? sendPage(res, pageShell(), { page: 'message', key: 'pageNotFound' }, { status: 404 }) : next());
  return app;
}
