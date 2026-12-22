// bit-4i server: serves the built editor and keeps the map and the comments.
// Binds to loopback; whatever publishes it decides who can reach it.
//
//   GET  /api/map                         { rev, map, office, build }   build: the version the server started with; office: the office folder but its map (server/office.js)
//   POST /api/map/ops                     { author, ops } -> { rev }   (see src/shared/map-ops.js)
//                                         ops: add, update, remove, setTour { trail?, stops? } (the tour lists)
//   GET  /api/history                     [{ rev, author, at, count }] newest first
//   POST /api/history/:rev/restore        { author } -> { rev }        (the map as it was after rev)
//   Comment writes accept { author } for people or { role: 'assistant', author?: model }.
//   GET  /api/comments                    [comment]
//   POST /api/comments                    { author, text, pos, entryId? } -> comment
//   POST /api/comments/:id/replies        { author, text } -> comment
//   PATCH /api/comments/:id               { author, status?, text?, pos? } -> comment
//   DELETE /api/comments/:id              -> 204
//   GET  /api/events                      server-sent events: map, comments or game
//   GET  /api/game?after=0                public game state and recent events
//   GET  /api/game/offerings?before=&limit=  offerings newest first with their outcome, public
//   GET  /api/game/cards/:agentId         one public card
//   POST /api/game/tv-stats               { fps, p95Ms, workMs?, workP95Ms?, the parts of that work, evenGapPct?, gpuMs?, sentAt?, width, height, pixelRatio } from a signed-in TV screen -> 204, one log line
//   GET  /entra, /join                    the page that explains how to connect an agent
//   GET  /tv, /tv/stream                  the TV account's live picture of TV mode (server/tv-stream.js)
//   POST /mcp                             authenticated agent transport
import { createServer } from 'node:http';
import { movedLocation } from './old-address.js';
import { copyFile, readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { constants, crc32, deflateRawSync, gzipSync } from 'node:zlib';
import { commentName } from '../src/shared/comment-author.js';
import { AUTHOR } from '../src/editor/api.js';
import { applyOps, MapOpError } from '../src/shared/map-ops.js';
import { createWeather, officeLocation } from './weather.js';
import { aggregatePerf, appendSummary, summaryError } from './perf.js';
import { acceptTvStats } from './tv-stats.js';
import { formatMap } from '../src/shared/format-map.js';
import { openGame } from './game-runtime.js';
import { sendJoinPage } from './join-page.js';
import { PUBLIC_FILES, previewLanguage, withLinkTags } from './link-preview.js';
import { loadShell } from './invite-pages.js';
import { createApiLimits } from './api-limits.js';
import { createLimiter } from './invites.js';
import { clientIp, networkOf } from './network.js';
import { lockDataFolder } from './data-lock.js';
import { rosterEntry } from './agent-name.js';
import { modelVersion } from './model-version.js';
import { nameAdded, nameModels, namingOps, unknownBlocks } from './map-models.js';
import { loadOffice, OFFICE_DIR, OfficeError } from './office.js';
import { setOffice } from '../src/shared/office.js';
import { isModel, waitingCreature } from '../src/shared/agent-look.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.BIT4I_PORT ?? 8080);
const HOST = process.env.BIT4I_HOST ?? '127.0.0.1';
const DATA_DIR = process.env.BIT4I_DATA ?? join(ROOT, 'data');
const DIST = process.env.BIT4I_DIST ?? join(ROOT, 'dist');
const joinShell = loadShell(DIST, 'join.html');
const ORGANIC_MODEL = /^\/models\/(?:organico|creature|office)\/[a-z0-9_-]+\.glb$/;
const BUILD_ASSET = /^\/assets\/[\w-]+-[\w-]{8}\.(js|css|woff2?)$/;
// TV mode's prerendered office (scripts/render-tv-office.mjs): the manifest, and pictures named by its id in the query.
const TV_OFFICE_FILE = /^\/tv-office\/(manifest\.json|[0-9]+[wo]?\/[0-9]+-[0-9]+-[0-9]+-(?:colour|unlit|normals|depth)\.png)$/;
const IMMUTABLE = 'public, max-age=31536000, immutable';
// What needs a session is kept by the browser alone: a cache in between would hand it to anybody.
const PRIVATE_IMMUTABLE = 'private, max-age=31536000, immutable';
const ASSET_TYPES = {
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
  woff: 'font/woff',
  woff2: 'font/woff2'
};
const SEED_MAP = join(OFFICE_DIR, 'map.json');
// The version this process started with: in a release it goes on for a moment over the files of the next one.
const VERSION_FILE = join(DIST, 'version.json');
const BUILD = existsSync(VERSION_FILE) ? JSON.parse(readFileSync(VERSION_FILE, 'utf8')).id : undefined;
const LEGACY_ASSISTANT = 'claude';
const BODY_LIMIT = 2 * 1024 * 1024;
const PERF_BODY_LIMIT = 2048;
const TEXT_MAX = 4000;
const ADMIN_TOKEN = process.env.BIT4I_ADMIN_TOKEN;
// Set only on a host nobody outside the private network can reach: there the editor writes without a token.
const IS_PRIVATE = process.env.BIT4I_PRIVATE === '1';
// The game opens the host to agents, so it never runs with map writes open to everyone.
const HAS_GAME = Boolean(process.env.BIT4I_INSTANCE || process.env.BIT4I_SECRET);
if (HAS_GAME && !ADMIN_TOKEN) {
  console.error('BIT4I_ADMIN_TOKEN is required when BIT4I_INSTANCE or BIT4I_SECRET turns the game on: without it anyone could edit the map.');
  process.exit(1);
}

function readOfficeFolder() {
  try { return loadOffice(); } catch (error) {
    if (!(error instanceof OfficeError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}
const { office, settings: officeSettings } = readOfficeFolder();
const { brandFiles, modelFiles } = officeSettings;
setOffice(office);

// With this on, only a visitor with an invite session (or the administrator token) sees the game.
const IS_INVITE_FORCED = process.env.BIT4I_REQUIRE_INVITE === '1';
// Who may come in: the environment, else the folder. A game with an instance module and neither is watched by anybody, as its settings always meant.
const ACCESS = IS_INVITE_FORCED ? 'invite' : officeSettings.access ?? (HAS_GAME && !process.env.BIT4I_INSTANCE ? 'invite' : undefined);
const REQUIRE_INVITE = ACCESS === 'invite' || ACCESS === 'domains';
if (ACCESS && !(HAS_GAME && process.env.BIT4I_PUBLIC_URL)) {
  console.error(IS_INVITE_FORCED ? 'BIT4I_REQUIRE_INVITE needs the game (BIT4I_SECRET or BIT4I_INSTANCE) and BIT4I_PUBLIC_URL: without them nobody could get an invite.'
    : 'The access setting of office.json needs the game: start with npm start, or set BIT4I_SECRET and BIT4I_PUBLIC_URL.');
  process.exit(1);
}
const IS_TRUSTING_PROXY = process.env.BIT4I_TRUST_PROXY === '1';

const OFFERINGS_PAGE = 20;
const OFFERINGS_PAGE_MAX = 50;
// The event stream's heartbeat also rechecks the session; the environment value is only for tests.
const EVENT_PING_MS = Number(process.env.BIT4I_EVENT_PING_MS) || 25_000;
const TOKEN_ATTEMPTS = 10;
const TOKEN_WINDOW_MS = 15 * 60_000;
// One bucket for wrong tokens: the token is the only thing to guess, so a forged address must not reset it.
const tokenLimit = createLimiter({ max: TOKEN_ATTEMPTS, windowMs: TOKEN_WINDOW_MS, now: Date.now });
const digestOf = value => createHash('sha256').update(value).digest();

/** True when the request carries the administrator token as a bearer; wrong guesses are counted and limited. */
function hasAdminToken(req) {
  const header = req.headers.authorization;
  if (!header) return false;
  if (tokenLimit.isBlocked('token')) throw new HttpError(429, 'too many attempts');
  if (timingSafeEqual(digestOf(header), digestOf('Bearer ' + ADMIN_TOKEN))) return true;
  tokenLimit.record('token');
  return false;
}

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

// ---- storage: atomic JSON files ----
const paths = {
  perf: join(DATA_DIR, 'perf.jsonl'),
  map: join(DATA_DIR, 'map.json'),
  comments: join(DATA_DIR, 'comments.json'),
  history: join(DATA_DIR, 'history'),
  log: join(DATA_DIR, 'history', 'log.json')
};

const snapshotOf = rev => join(paths.history, `${String(rev).padStart(6, '0')}.json`);

async function writeAtomic(path, text) {
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, text);
  await rename(tmp, path);
}

// Accounts, game and map live in memory and are written whole: a second server on the same folder would undo the first one's changes.
const holder = lockDataFolder(DATA_DIR);
if (holder) {
  console.error(`${DATA_DIR} is already used by an office that is running (process ${holder}). Stop that one, or give this one its own folder: BIT4I_DATA=<another folder>`);
  process.exit(1);
}

/** A map from the disk as this version draws it. */
function readable(map) {
  const unknown = unknownBlocks(map);
  if (unknown.length) console.warn(`Left out of the map, of a kind this version does not know: ${unknown.map(({ id, kind }) => `${id} (${kind})`).join(', ')}. The history keeps the map with them.`);
  return nameModels(map);
}

async function loadState() {
  await mkdir(paths.history, { recursive: true });
  if (!existsSync(paths.map)) await writeAtomic(paths.map, await readFile(SEED_MAP, 'utf8'));
  const map = JSON.parse(await readFile(paths.map, 'utf8')), named = namingOps(map).length;
  readable(map);
  const comments = existsSync(paths.comments) ? JSON.parse(await readFile(paths.comments, 'utf8')) : [];
  // Older threads have no roles. Only interpret the legacy id on those records.
  for (const comment of comments) {
    for (const message of [comment, ...comment.replies]) {
      if (message.role) continue;
      message.role = message.author === LEGACY_ASSISTANT ? 'assistant' : 'human';
      if (message.role === 'assistant') message.author = 'assistant';
    }
    if (comment.resolvedBy && !comment.resolvedByRole) {
      comment.resolvedByRole = comment.resolvedBy === LEGACY_ASSISTANT ? 'assistant' : 'human';
      if (comment.resolvedByRole === 'assistant') comment.resolvedBy = 'assistant';
    }
  }
  const log = existsSync(paths.log) ? JSON.parse(await readFile(paths.log, 'utf8')) : [];
  return { map, comments, log, named, rev: log.length ? log[log.length - 1].rev : 0 };
}

const state = await loadState();
// The ids in the history too: an editor page left open since an older version still sends its own.
const AUTHORS = new Set([AUTHOR, 'claude', ...state.log.map(({ author }) => author).filter(Boolean)]);
const location = officeLocation(process.env);
// MET Norway's public forecast; BIT4I_WEATHER_URL overrides it, and an empty value turns fetching off.
const MET_COMPACT_URL = 'https://api.met.no/weatherapi/locationforecast/2.0/compact';
const getWeather = createWeather({
  cacheFile: join(DATA_DIR, 'weather.json'), location,
  endpoint: process.env.BIT4I_WEATHER_URL ?? MET_COMPACT_URL, contact: process.env.BIT4I_WEATHER_CONTACT
});

// Writes run one at a time so a crash never leaves map, snapshot and log out of step.
let queue = Promise.resolve();
const serialized = (fn) => (queue = queue.then(fn, fn));

async function commitMap(author, count) {
  const rev = state.rev + 1;
  const text = formatMap(state.map), before = snapshotOf(state.rev);
  // The map before its first change, so that change can be undone too, or one whose snapshot is gone.
  if (!existsSync(before)) await copyFile(paths.map, before);
  await writeAtomic(snapshotOf(rev), text);
  await writeAtomic(paths.map, text);
  state.log.push({ rev, author, at: new Date().toISOString(), count });
  await writeAtomic(paths.log, JSON.stringify(state.log));
  state.rev = rev;
  broadcast({ type: 'map', rev, author });
  game?.mapChanged().catch(error => console.error('Moving the agents failed', error.name));
  return rev;
}

const saveComments = async (author) => {
  await writeAtomic(paths.comments, JSON.stringify(state.comments, null, 2) + '\n');
  broadcast({ type: 'comments', author });
};

const limits = createApiLimits();

// ---- events ----
const listeners = new Set();
/** @param {object} event @param {Iterable<import('node:http').ServerResponse>} recipients */
function broadcast(event, recipients = listeners) {
  const line = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of recipients) res.write(line);
}

const game = await openGame({
  directory: DATA_DIR, location, getMap: () => state.map, office, settings: officeSettings,
  access: ACCESS && { mode: ACCESS, source: IS_INVITE_FORCED ? 'BIT4I_REQUIRE_INVITE' : 'office.json' },
  notify: seq => broadcast({ type: 'game', seq }), dist: DIST,
  // The player's own open pages read the game again, so «Connect your agent» follows the connection without a reload.
  onConnectionChange: agentId => broadcast({ type: 'game' }, [...playerStreams].filter(([, stream]) => stream.id === agentId).map(([res]) => res))
});

// Preview tags carry only the configured public origin, never one read from a request.
const LINK_ORIGIN = game?.publicOrigin ?? (process.env.BIT4I_PUBLIC_URL && new URL(process.env.BIT4I_PUBLIC_URL).origin);

// Reuse the viewer's event stream as its connection, with one roster entry per signed-in player.
const playerStreams = new Map();
function readPlayers(creatures) {
  const players = new Map();
  for (const { request } of playerStreams.values()) {
    const player = game.readPlayer(request);
    if (player) players.set(player.agentId, rosterEntry(player, creatures));
  }
  return [...players.values()];
}

function trackPlayer(request, response, player) {
  const hasPlayer = () => [...playerStreams.values()].some(stream => stream.id === player.agentId);
  if (!hasPlayer()) broadcast({ type: 'game' }, playerStreams.keys());
  playerStreams.set(response, { id: player.agentId, request });
  return () => {
    if (playerStreams.delete(response) && !hasPlayer()) broadcast({ type: 'game' }, playerStreams.keys());
  };
}

// ---- input checks ----
function authorOf(body) {
  if (!AUTHORS.has(body?.author)) throw new HttpError(400, `author must be one of ${[...AUTHORS].join(', ')}`);
  return body.author;
}
function commentAuthor(body) {
  const { role = 'human', author } = body ?? {};
  if (role !== 'human' && role !== 'assistant') throw new HttpError(400, 'role must be human or assistant');
  if (role === 'assistant' && author === undefined) return { role, author: 'assistant' };
  const name = commentName(author);
  if (!name) throw new HttpError(400, 'author must be 1 to 40 letters, digits, spaces, apostrophes, dots, hyphens or underscores');
  return { role, author: name };
}
function textOf(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > TEXT_MAX) throw new HttpError(400, `text must be 1 to ${TEXT_MAX} characters`);
  return value.trim();
}
function posOf(value) {
  if (!Array.isArray(value) || value.length !== 3 || !value.every((n) => Number.isFinite(n) && Math.abs(n) < 200)) throw new HttpError(400, 'pos must be three numbers');
  return value;
}
function commentOf(id) {
  const comment = state.comments.find((c) => c.id === id);
  if (!comment) throw new HttpError(404, `no comment ${id}`);
  return comment;
}

// ---- routes ----
/** @type {Array<[string, RegExp, (body: any, params: string[]) => any]>} */
const routes = [
  ['GET', /^\/api\/perf$/, () => serialized(() => aggregatePerf(paths.perf))],
  ['POST', /^\/api\/perf$/, (body) => {
    const error = summaryError(body);
    if (error) throw new HttpError(400, error);
    return serialized(async () => { await appendSummary(paths.perf, body, writeAtomic); return null; });
  }],
  ['GET', /^\/api\/weather$/, getWeather],
  ['POST', /^\/api\/map\/ops$/, (body) => serialized(async () => {
    const author = authorOf(body);
    const ops = nameAdded(body.ops);
    applyOps(state.map, ops);
    return { rev: await commitMap(author, ops.length) };
  })],
  ['GET', /^\/api\/history$/, () => [...state.log].reverse()],
  ['POST', /^\/api\/history\/(\d+)\/restore$/, (body, [rev]) => serialized(async () => {
    const author = authorOf(body);
    const file = snapshotOf(rev);
    if (!existsSync(file)) throw new HttpError(404, `no snapshot for rev ${rev}`);
    state.map = readable(JSON.parse(await readFile(file, 'utf8')));
    return { rev: await commitMap(author, 0) };
  })],
  ['GET', /^\/api\/comments$/, () => state.comments],
  ['POST', /^\/api\/comments$/, (body) => serialized(async () => {
    const comment = {
      ...commentAuthor(body), id: randomUUID().slice(0, 8),
      pos: posOf(body.pos), entryId: typeof body.entryId === 'string' ? body.entryId : null,
      text: textOf(body.text), status: 'open', createdAt: new Date().toISOString(), replies: []
    };
    state.comments.push(comment);
    await saveComments(comment.author);
    return comment;
  })],
  ['POST', /^\/api\/comments\/([\w-]+)\/replies$/, (body, [id]) => serialized(async () => {
    const comment = commentOf(id);
    const reply = { ...commentAuthor(body), text: textOf(body.text), createdAt: new Date().toISOString() };
    comment.replies.push(reply);
    await saveComments(reply.author);
    return comment;
  })],
  ['PATCH', /^\/api\/comments\/([\w-]+)$/, (body, [id]) => serialized(async () => {
    const comment = commentOf(id);
    const { role, author } = commentAuthor(body);
    if ('status' in body) {
      if (!['open', 'resolved'].includes(body.status)) throw new HttpError(400, 'status must be open or resolved');
      comment.status = body.status;
      comment.resolvedBy = body.status === 'resolved' ? author : undefined;
      comment.resolvedByRole = body.status === 'resolved' ? role : undefined;
    }
    if ('text' in body) comment.text = textOf(body.text);
    if ('pos' in body) comment.pos = posOf(body.pos);
    await saveComments(author);
    return comment;
  })],
  ['DELETE', /^\/api\/comments\/([\w-]+)$/, (body, [id]) => serialized(async () => {
    commentOf(id);
    state.comments = state.comments.filter((c) => c.id !== id);
    await saveComments();
    return null;
  })]
];

async function readBody(req, isPerf) {
  // A JSON body needs a CORS preflight, so a page on another origin cannot forge a write (DELETE needs one anyway).
  if (req.method !== 'DELETE' && req.headers['content-type']?.split(';')[0].trim().toLowerCase() !== 'application/json') {
    throw new HttpError(400, 'expected application/json');
  }
  const limit = isPerf ? PERF_BODY_LIMIT : BODY_LIMIT;
  let size = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw new HttpError(isPerf ? 400 : 413, 'body too large');
    }
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw new HttpError(400, 'body must be JSON'); }
}

const GZIP_MIN_BYTES = 1024; // a smaller answer fits one packet as it is
const GZIP_HEADER = Buffer.from([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff]);
let sharedMap = null;
const takesGzip = req => /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');

const writeJson = (res, status, body, isGzip) => res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
  vary: 'accept-encoding', ...(isGzip && { 'content-encoding': 'gzip' }) }).end(body);

// Compressed when large. A secret (a token, a sign-in link) must never go through here: the size of a compressed answer can give it away.
function send(res, status, value) {
  if (value === null) { res.writeHead(204).end(); return; }
  const text = Buffer.from(JSON.stringify(value));
  const isGzip = text.length > GZIP_MIN_BYTES && takesGzip(res.req);
  writeJson(res, status, isGzip ? gzipSync(text) : text, isGzip);
}

/**
 * Sends the map with the reader's own part. The map and the office are nearly all of it and the same for everybody: their text and
 * their compressed bytes are kept until the map changes, and the own part is added to the same gzip stream.
 */
function sendMap(res, own) {
  if (sharedMap?.rev !== state.rev) {
    const text = Buffer.from(JSON.stringify({ rev: state.rev, map: state.map, office, location }).slice(0, -1) + ',');
    sharedMap = { rev: state.rev, text, crc: crc32(text), packed: null };
  }
  const { text, crc } = sharedMap, rest = Buffer.from(JSON.stringify(own).slice(1));
  if (!takesGzip(res.req)) return writeJson(res, 200, Buffer.concat([text, rest]), false);
  sharedMap.packed ??= deflateRawSync(text, { finishFlush: constants.Z_SYNC_FLUSH }); // whole bytes, and room for more
  const trailer = Buffer.alloc(8);
  trailer.writeUInt32LE(crc32(rest, crc), 0);
  trailer.writeUInt32LE(text.length + rest.length, 4);
  writeJson(res, 200, Buffer.concat([GZIP_HEADER, sharedMap.packed, deflateRawSync(rest), trailer]), true);
}

// Compressed once per content: a republished build is read again on the next request, an unchanged one is not compressed again.
const gzipCache = new Map();
function gzipOnce(file, body) {
  const hit = gzipCache.get(file);
  if (hit?.body.equals(body)) return hit.gzip;
  const gzip = gzipSync(body);
  gzipCache.set(file, { body, gzip });
  return gzip;
}

async function readBuildFile(file, root = DIST) {
  return readFile(join(root, file)).catch(error => {
    if (error.code === 'ENOENT') throw new HttpError(404, 'not found');
    throw error;
  });
}

async function serveBuildFile(req, res, file, type, cacheControl, root = DIST) {
  const body = await readBuildFile(file, root);
  const compressible = type.startsWith('text/') || type.startsWith('application/json') || type === 'image/svg+xml';
  const isGzip = compressible && takesGzip(req);
  res.writeHead(200, {
    'content-type': type,
    'cache-control': cacheControl,
    ...(compressible ? { vary: 'accept-encoding' } : {}),
    ...(isGzip ? { 'content-encoding': 'gzip' } : {})
  }).end(isGzip ? gzipOnce(file, body) : body);
}

// The map's page carries the preview tags, in the reader's language.
async function serveMapPage(req, res, isEditor) {
  const acceptLanguage = req.headers['accept-language'];
  const html = (await readBuildFile('index.html')).toString('utf8');
  const body = Buffer.from(withLinkTags(html, { origin: LINK_ORIGIN, path: '/', acceptLanguage }));
  const isGzip = takesGzip(req);
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-cache',
    vary: 'accept-encoding',
    // An admin signed in by a header, not a cookie, would be signed in inside another site's frame too.
    ...(isEditor ? { 'content-security-policy': "frame-ancestors 'none'" } : {}),
    ...(isGzip ? { 'content-encoding': 'gzip' } : {})
  }).end(isGzip ? gzipOnce('index.html ' + previewLanguage(acceptLanguage), body) : body);
}

// Warm the page's compressed copy before the first request; a missing build is answered per request.
await readBuildFile('index.html').then(body => {
  gzipOnce('index.html ' + previewLanguage(), Buffer.from(withLinkTags(body.toString('utf8'), { origin: LINK_ORIGIN, path: '/' })));
}, () => {});

/** The game as the request's player sees it, with their own part when they are signed in. */
function readSnapshot(req, after, now) {
  const player = game.readPlayer(req);
  const snapshot = game.readGame(after, now, player?.domain, player?.agentId);
  return player ? { ...snapshot, players: readPlayers(snapshot.creatures), you: { ...snapshot.you,
    hasAgent: game.owner.hasAgent(req), agent: game.owner.agent(req), agentId: player.agentId, ownerFirstName: player.ownerFirstName, connections: game.owner.connections(req) } } : snapshot;
}

async function handle(req, res, isAdminListener) {
  const url = new URL(req.url, 'http://localhost');
  Object.assign(res, { publicOrigin: LINK_ORIGIN });
  // The office's own pictures win over the engine's at the same address; they and its models are the only files of its folder ever served.
  const own = Object.hasOwn(brandFiles, url.pathname) ? brandFiles[url.pathname] : undefined;
  if (req.method === 'GET' && own) {
    res.setHeader('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return serveBuildFile(req, res, basename(own.path), own.type, 'public, max-age=3600', dirname(own.path));
  }
  if (req.method === 'GET' && Object.hasOwn(PUBLIC_FILES, url.pathname)) {
    return serveBuildFile(req, res, url.pathname, PUBLIC_FILES[url.pathname], 'public, max-age=3600');
  }
  if (url.pathname === '/mcp') {
    if (!game) throw new HttpError(401, 'unauthorized');
    return game.mcp(req, res);
  }
  if (req.method === 'GET' && (url.pathname === '/entra' || url.pathname === '/join')) {
    // A signed-in player's page follows their agent; a stranger's only explains how to connect one.
    const you = game?.readPlayer(req) && { agent: game.owner.agent(req) };
    return sendJoinPage(req, res, joinShell(), you);
  }
  // With an administrator token only requests carrying it write; without one, only a host declared private does.
  // When the game is on, the public port never takes the token: the admin listener does. Authors are only attribution.
  // On the admin listener the /admin login cookie works too; the public port never reads it.
  const isPage = url.pathname === '/' || url.pathname === '/index.html';
  const hasToken = !ADMIN_TOKEN ? false : (game && !isAdminListener) ? false : hasAdminToken(req);
  const hasSession = isAdminListener && !hasToken && game.owner.isAdmin(req);
  const canEdit = !ADMIN_TOKEN ? IS_PRIVATE : hasToken || hasSession;
  // The admin page loads its script and styles before anyone is signed in; they are the same public build files the main port serves.
  const isPublicAsset = isAdminListener && req.method === 'GET' && (BUILD_ASSET.test(url.pathname) || Object.hasOwn(PUBLIC_FILES, url.pathname) || Object.hasOwn(brandFiles, url.pathname));
  if (isAdminListener && !canEdit && !isPublicAsset) {
    if (isPage && req.method === 'GET') return res.writeHead(303, { location: '/admin' }).end();
    throw new HttpError(401, 'administrator token required');
  }
  // A cookie rides along on any cross-site request, so a browser write must come from the admin address itself.
  if (hasSession && req.method !== 'GET' && !game.owner.isAdminOrigin(req)) throw new HttpError(403, 'origin not allowed');
  if (REQUIRE_INVITE && !canEdit && !game.owner.hasSession(req) && (isPage || url.pathname.startsWith('/api/') || ORGANIC_MODEL.test(url.pathname) || TV_OFFICE_FILE.test(url.pathname))) {
    if (isPage) {
      req.url = '/invite-needed' + url.search;
      return game.owner(req, res);
    }
    throw new HttpError(401, 'invite required');
  }
  const player = game?.readPlayer(req);
  const sessionId = canEdit ? undefined : player?.agentId;
  const watcher = ACCESS === 'open' && !canEdit && !player ? networkOf(clientIp(req, IS_TRUSTING_PROXY)) : undefined;
  if (url.pathname.startsWith('/api/')) {
    const isGameRead = url.pathname.startsWith('/api/game'), isPerfWrite = url.pathname === '/api/perf' && req.method === 'POST';
    if (!limits.spend('api', sessionId) || (isGameRead && !limits.spend('game', sessionId)) || (isPerfWrite && !limits.spend('perf', sessionId ?? watcher)) || !limits.spend('watch', watcher)) {
      throw new HttpError(429, 'too many requests');
    }
  }
  if (req.method === 'GET' && url.pathname === '/api/map') {
    return sendMap(res, { build: BUILD, canEdit, game: game && { ...game.viewer, creature: waitingCreature(readSnapshot(req, Infinity, game.now())) }, ...(isAdminListener && { adminLink: true }) });
  }
  if (!canEdit && (/^\/api\/(comments|history)(\/|$)/.test(url.pathname) || url.pathname === '/api/map/ops')) {
    throw new HttpError(403, 'administrator required');
  }
  if (game && req.method === 'GET' && url.pathname.startsWith('/api/game')) {
    const now = game.now();
    await game.sync(now);
    res.setHeader('X-Game-Time', now);
    res.setHeader('X-Game-Scale', game.scale);
    if (url.pathname === '/api/game') {
      const after = Number(url.searchParams.get('after') ?? 0);
      if (!Number.isSafeInteger(after) || after < 0) throw new HttpError(400, 'invalid cursor');
      return send(res, 200, readSnapshot(req, after, now));
    }
    if (url.pathname === '/api/game/offerings') {
      const before = url.searchParams.has('before') ? Number(url.searchParams.get('before')) : undefined;
      const limit = Number(url.searchParams.get('limit') ?? OFFERINGS_PAGE);
      if ((before !== undefined && (!Number.isSafeInteger(before) || before < 0)) || !Number.isSafeInteger(limit) || limit < 1 || limit > OFFERINGS_PAGE_MAX) {
        throw new HttpError(400, 'invalid page');
      }
      return send(res, 200, game.readOfferings(before, limit));
    }
    const card = /^\/api\/game\/cards\/([\w-]+)$/.exec(url.pathname);
    const result = card && game.readCard(card[1], now);
    if (!result) throw new HttpError(404, 'not found');
    return send(res, 200, result);
  }
  if (url.pathname === '/api/events') {
    const release = limits.openStream(canEdit ? 'administrator' : sessionId, watcher);
    if (!release) throw new HttpError(429, 'too many event streams');
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify({ type: 'hello', rev: state.rev })}\n\n`);
    listeners.add(res);
    const untrack = player && trackPlayer(req, res, player);
    const keepAlive = setInterval(() => {
      try {
        if ((player && !game.readPlayer(req)) || (hasSession && !game.owner.isAdmin(req))) res.end();
        else res.write(': ping\n\n');
      } catch (error) {
        // An expired session is removed with a snapshot write that can fail; that must close this stream, not the process.
        console.error('event stream heartbeat failed:', error.message);
        res.end();
      }
    }, EVENT_PING_MS);
    res.on('close', () => { clearInterval(keepAlive); listeners.delete(res); untrack?.(); release(); });
    return;
  }
  if (req.method === 'POST' && url.pathname === '/api/game/tv-stats') {
    const refusal = acceptTvStats(player, player && await readBody(req, true), console.log);
    if (refusal) throw new HttpError(refusal.status, refusal.error);
    return send(res, 204, null);
  }
  if (req.method === 'POST' && url.pathname === '/api/game/model') {
    if (!player) throw new HttpError(401, 'sign in required');
    const choice = await readBody(req);
    if (!isModel(choice)) throw new HttpError(400, 'unknown family or species');
    return send(res, 200, await game.chooseModel(player.agentId, choice));
  }
  if (url.pathname.startsWith('/api/')) {
    const route = routes.find(([method, re]) => method === req.method && re.test(url.pathname));
    if (!route) throw new HttpError(404, 'no such endpoint');
    const body = req.method === 'GET' ? {} : await readBody(req, url.pathname === '/api/perf');
    const result = await route[2](body, url.pathname.match(route[1]).slice(1));
    send(res, 200, result);
    return;
  }
  if (req.method === 'GET') {
    if (url.pathname === '/version.json') {
      return serveBuildFile(req, res, 'version.json', 'application/json; charset=utf-8', 'no-store');
    }
    // A deploy may leave preview-status.json in the built folder; 404 when absent.
    if (url.pathname === '/preview-status.json') {
      return serveBuildFile(req, res, 'preview-status.json', 'application/json; charset=utf-8', 'no-cache');
    }
    const tvOffice = TV_OFFICE_FILE.exec(url.pathname);
    if (tvOffice) {
      const isManifest = tvOffice[1] === 'manifest.json';
      return serveBuildFile(req, res, url.pathname, isManifest ? 'application/json; charset=utf-8' : 'image/png', isManifest ? 'no-cache' : PRIVATE_IMMUTABLE);
    }
    const asset = BUILD_ASSET.exec(url.pathname);
    if (asset) {
      return serveBuildFile(req, res, url.pathname, ASSET_TYPES[asset[1]], IMMUTABLE);
    }
  }
  // The build copies the optional models from public/models into dist; the office's own stay in its folder.
  if (req.method === 'GET' && ORGANIC_MODEL.test(url.pathname)) {
    const model = await readFile(modelFiles[url.pathname] ?? join(DIST, url.pathname)).catch(() => { throw new HttpError(404, 'not found'); });
    // Only the name that matches this content may be kept: after a deploy an old name must not pin the new file.
    const isVersioned = url.searchParams.get('v') === modelVersion(model);
    res.writeHead(200, { 'content-type': 'model/gltf-binary', 'cache-control': isVersioned ? PRIVATE_IMMUTABLE : 'no-cache' }).end(model);
    return;
  }
  if (req.method !== 'GET' || !isPage) {
    if (game?.owner) return game.owner(req, res);
    throw new HttpError(404, 'not found');
  }
  return serveMapPage(req, res, isAdminListener);
}

// Old links and connectors on the previous address land on the new one; the admin listener is never moved.
const moved = movedLocation(process.env.BIT4I_LEGACY_URL, process.env.BIT4I_PUBLIC_URL);
const respond = isAdminListener => (req, res) => {
  const location = !isAdminListener && moved(req);
  if (location) return res.writeHead(308, { location }).end();
  handle(req, res, isAdminListener).catch((error) => {
    const status = error instanceof HttpError ? error.status : error instanceof MapOpError ? 400 : 500;
    if (status === 500) console.error(error);
    send(res, status, { error: status === 500 ? 'internal error' : error.message });
  });
};
export const server = createServer(respond(false));
// The admin page and the token-guarded map API are served only here, on loopback; whatever exposes it (a private network)
// decides who reaches it. BIT4I_ADMIN_HOST changes the address for a container, whose published port reaches only what
// is not bound to its own loopback.
const ADMIN_PORT = process.env.BIT4I_ADMIN_PORT;
const ADMIN_HOST = process.env.BIT4I_ADMIN_HOST ?? '127.0.0.1';
/** @type {import('node:http').Server | undefined} */
export let adminServer;
/** The path of a link that signs in to the admin page once (scripts/start.mjs prints it). */
export const createAdminLink = () => game.owner.createAdminLink();
if (ADMIN_PORT !== undefined) {
  if (!game?.owner || !process.env.BIT4I_PUBLIC_URL) {
    console.error('BIT4I_ADMIN_PORT needs BIT4I_PUBLIC_URL and the game (BIT4I_INSTANCE or BIT4I_SECRET).');
    process.exit(1);
  }
  // The admin pages, the map page with its built assets and models, and /api/*; everything else (/mcp, OAuth) stays on the public port.
  const isMapPath = path => path.startsWith('/api/') || path === '/' || path === '/index.html' || path === '/version.json' || BUILD_ASSET.test(path) || ORGANIC_MODEL.test(path) || Object.hasOwn(PUBLIC_FILES, path);
  adminServer = createServer((req, res) => {
    // A target Node accepts but URL cannot parse must not throw out of the listener: both listeners share this process.
    if (!URL.canParse(req.url, 'http://localhost')) return send(res, 400, { error: 'invalid request target' });
    return isMapPath(new URL(req.url, 'http://localhost').pathname) ? respond(true)(req, res) : game.owner.admin(req, res);
  }).listen(Number(ADMIN_PORT), ADMIN_HOST, function () {
    console.log(`admin page at http://${ADMIN_HOST}:${/** @type {import('node:net').AddressInfo} */ (this.address()).port}`);
  });
}
// The furniture named at the start is an edit like the others: saved, in the history, and seen by the pages already open.
if (state.named) await serialized(() => commitMap('server', state.named));

server.listen(PORT, HOST, () => {
  console.log(`bit-4i on http://${HOST}:${/** @type {import('node:net').AddressInfo} */ (server.address()).port}, data in ${DATA_DIR}, rev ${state.rev}`);
});
