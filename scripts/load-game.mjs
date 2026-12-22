// Run on Linux after npm ci: nice -n 19 node scripts/load-game.mjs
// Progress goes to stderr; stdout holds the JSON measurements.
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { OFFICE_DIR } from '../server/office.js';
import { stopChild } from './stop-child.mjs';

const AGENTS = 30;
const DAYS = 7;
const START = Date.parse('2026-12-07T06:00:00+01:00');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DOMAINS = ['red.test', 'blue.test'];
const ISSUER = 'https://game.test';
const CALLBACK = 'https://connector.test/callback';
const RESOURCE = ISSUER + '/mcp';
const LOAD_LIMIT = 8;
const CALL_CAP = 40; // the instance's own cap, lowered here: 500 calls each would only take longer
const MINUTE_CAP = 20;
const OFFER_CAP = 2;
const CHECK_IN_BUZZ = 12;
const PAID_HOURS = 2;
const PRESENCE_HOURS = 8;
const VISIT_CAP = 2;
const OFFER_TEXT = 'A shared idea about making the office easier to use and more welcoming. '.repeat(4).trim();
const REQUEST_TIMEOUT = 30_000;
const STOP_GRACE_MS = 5_000;
// Agents 1 to 7 all visit agent 0: more visits than the daily visit credit cap lets agent 0 earn.
const HOST_VISITORS = 7;

const controller = new AbortController();
const { signal } = controller;
for (const name of ['SIGINT', 'SIGTERM']) {
  process.once(name, () => controller.abort(new Error(name)));
}

let peakLoad = 0;
let pauseMs = 0;

async function waitForLoad() {
  let pausedAt;
  for (;;) {
    signal.throwIfAborted();
    const load = Number((await readFile('/proc/loadavg', 'utf8')).split(' ')[0]);
    peakLoad = Math.max(peakLoad, load);
    if (load < LOAD_LIMIT) break;
    if (pausedAt === undefined) {
      console.error('Pausing requests while the one-minute system load is at least ' + LOAD_LIMIT);
      pausedAt = performance.now();
    }
    await delay(1_000, undefined, { signal });
  }
  if (pausedAt !== undefined) pauseMs += performance.now() - pausedAt;
}

async function startServer(directory, config, at) {
  await waitForLoad();
  const child = fork(new URL('./load-game-server.mjs', import.meta.url), [String(at)], {
    env: { ...process.env, BIT4I_INSTANCE: config, BIT4I_ADMIN_TOKEN: randomBytes(32).toString('hex'),
      BIT4I_DATA: directory, BIT4I_HOST: '127.0.0.1', BIT4I_PORT: '0', BIT4I_WEATHER_URL: '' },
    execArgv: [], stdio: ['ignore', 2, 2, 'ipc']
  });
  const stopped = new AbortController();
  const closed = new Promise((resolve, reject) => {
    child.once('error', error => { stopped.abort(error); reject(error); });
    child.once('exit', (code, sig) => {
      stopped.abort(new Error('Local server exited: ' + (sig ?? code)));
      resolve();
    });
  });
  function receive() {
    const timeout = AbortSignal.timeout(REQUEST_TIMEOUT);
    return once(child, 'message', { signal: AbortSignal.any([signal, stopped.signal, timeout]) }).then(([message]) => message);
  }
  async function stop() {
    await stopChild(child, STOP_GRACE_MS);
    await closed;
  }
  try {
    const { port } = await receive();
    return {
      base: 'http://127.0.0.1:' + port,
      receive,
      async sample(at) {
        const response = receive();
        child.send({ at });
        return response;
      },
      stop
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function request(server, path, options = {}) {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT);
  return fetch(server.base + path, { redirect: 'manual', signal: AbortSignal.any([signal, timeout]), ...options });
}

async function expectStatus(response, status, label) {
  if (response.status !== status) {
    await response.body?.cancel();
    assert.equal(response.status, status, label);
  }
  return response;
}

const form = (body, headers) => ({ method: 'POST', headers, body: new URLSearchParams(body) });
const json = (body, headers) => ({ method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });

async function register(server) {
  const response = await request(server, '/register', json({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'none' }));
  const { client_id } = await (await expectStatus(response, 201, 'OAuth registration')).json();
  return client_id;
}

async function login(server, clientId, email) {
  await waitForLoad();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const flow = new URLSearchParams({ client_id: clientId, redirect_uri: CALLBACK, response_type: 'code',
    code_challenge: challenge, code_challenge_method: 'S256', resource: RESOURCE });
  const page = await expectStatus(await request(server, '/authorize?' + flow), 200, 'OAuth authorize');
  const cookie = page.headers.get('set-cookie').split(';')[0];
  await page.text();
  const headers = { cookie, origin: ISSUER };
  const [delivered, sent] = await Promise.all([server.receive(), request(server, '/login', form({ email }, headers))]);
  await (await expectStatus(sent, 202, 'OAuth sign-in')).text();
  assert.equal(delivered.email, email);
  const proof = new URL(delivered.link);
  const grant = await expectStatus(await request(server, proof.pathname + proof.search, form({}, headers)), 303, 'OAuth consent');
  const code = new URL(grant.headers.get('location')).searchParams.get('code');
  await grant.text();
  const token = await request(server, '/token', form({ client_id: clientId, grant_type: 'authorization_code',
    code, redirect_uri: CALLBACK, code_verifier: verifier, resource: RESOURCE }));
  return (await expectStatus(token, 200, 'OAuth token exchange')).json();
}

async function readGame(server, path = '/api/game') {
  return (await expectStatus(await request(server, path), 200, path)).json();
}

async function prepare(root) {
  const data = join(root, 'live');
  const config = join(root, 'instance.mjs');
  await mkdir(data);
  const secret = randomBytes(32).toString('hex');
  await writeFile(config, `
export const secret = ${JSON.stringify(secret)};
export const issuerUrl = ${JSON.stringify(ISSUER)};
export const sendLink = (email, link) => process.send({ email, link });
export const instance = {
  allowedDomains: ${JSON.stringify(DOMAINS)}, zone: 'Europe/Paris', location: { lat: 48, lon: 2 }, callCap: ${CALL_CAP}
};
`, { mode: 0o600 });
  const map = JSON.parse(await readFile(join(OFFICE_DIR, 'map.json'), 'utf8'));
  const seatCount = AGENTS / 2;
  const desks = map.zones.flatMap(zone => zone.blocks).filter(block => block.kind === 'desk');
  assert.ok(desks.length >= seatCount, 'Map must have one desk per pair');
  for (const desk of desks.slice(0, seatCount)) desk.role = 'seat';
  await writeFile(join(data, 'map.json'), JSON.stringify(map));
  return { data, config };
}

async function wave(players, action) {
  await waitForLoad();
  const results = await Promise.allSettled(players.map(action));
  const failures = results.filter(result => result.status === 'rejected');
  if (failures.length) {
    throw new Error(failures.length + ' agent(s) failed in a batch: ' + failures[0].reason.message);
  }
  return results.map(result => result.value);
}

async function refresh(server, player) {
  const response = await request(server, '/token', form({ client_id: player.clientId,
    grant_type: 'refresh_token', refresh_token: player.tokens.refresh_token, resource: RESOURCE }));
  player.tokens = await (await expectStatus(response, 200, 'OAuth token refresh')).json();
}

async function rpc(server, player, name, args) {
  const response = await request(server, '/mcp', json({
    jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args }
  }, { Accept: 'application/json, text/event-stream', Authorization: 'Bearer ' + player.tokens.access_token }));
  if (!response.ok) {
    await response.body?.cancel();
    return { outcome: 'http:' + response.status };
  }
  const { result, error } = await response.json();
  if (error) return { outcome: 'rpc:' + error.code };
  const data = JSON.parse(result.content[0].text);
  return { outcome: result.isError ? data.code : 'ok', data };
}

function toolMetrics() {
  const tools = { get_digest: [], set_intent: [] };
  return {
    async call(server, player, name, args, expected) {
      const start = performance.now();
      let reply;
      try {
        reply = await rpc(server, player, name, args);
      } catch (error) {
        reply = { outcome: 'client:' + error.name };
      }
      tools[name].push({ ms: performance.now() - start, outcome: reply.outcome, expected });
      assert.equal(reply.outcome, expected, player.email + ' ' + name);
      return reply.data;
    },
    summary() {
      return Object.fromEntries(Object.entries(tools).map(([name, calls]) => {
        const times = calls.map(call => call.ms).sort((a, b) => a - b);
        const percentile = fraction => times.length ? times[Math.ceil(fraction * times.length) - 1] : null;
        const outcomes = {};
        let unexpected = 0;
        for (const { outcome, expected } of calls) {
          outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
          unexpected += Number(outcome !== expected);
        }
        return [name, { calls: times.length, p50Ms: percentile(0.5), p95Ms: percentile(0.95),
          p99Ms: percentile(0.99), outcomes, unexpected }];
      }));
    }
  };
}

function dailyTools(server, metrics, day) {
  return {
    async digest(player, expected = 'ok') {
      const reply = await metrics.call(server, player, 'get_digest', {}, expected);
      if (expected === 'ok') {
        assert.equal(reply.callsLeft, CALL_CAP - ++player.reads, player.email + ' reads remaining');
        assert.equal(reply.intentCallsLeft, CALL_CAP - player.intents, player.email + ' intents remaining in digest');
      }
      return reply;
    },
    async intent(player, intent, expected = 'ok') {
      const args = { requestId: day + '-' + player.intents + '-' + intent.kind, intent };
      const reply = await metrics.call(server, player, 'set_intent', args, expected);
      if (expected === 'ok') {
        assert.equal(reply.callsLeft, CALL_CAP - ++player.intents, player.email + ' intents remaining');
        player.lastIntent = { args, reply };
      }
    }
  };
}

/**
 * Whom player i visits on the opening day: players 1 to HOST_VISITORS all visit player 0, who can earn only VISIT_CAP
 * credits from them; the other odd players visit their partner.
 */
const visitTarget = i => (i === 0 ? undefined : i <= HOST_VISITORS ? 0 : i % 2 === 1 ? i - 1 : undefined);

/** The visit credits player i earns on the opening day, capped at VISIT_CAP. */
function expectedVisitCredits(i, count) {
  const hosted = Array.from({ length: count }, (_, other) => other).filter(other => visitTarget(other) === i).length;
  return Math.min(hosted + Number(visitTarget(i) !== undefined), VISIT_CAP);
}

const savePath = data => join(data, 'game.json');
const readSave = async data => JSON.parse(await readFile(savePath(data), 'utf8'));

function verifyDay({ draft }, players, date, offerCount, isOpening) {
  const turns = draft.turns.filter(turn => turn.day === date);
  const ledger = draft.ledger.filter(entry => entry.day === date);
  const events = draft.events.filter(event => event.day === date);
  assert.equal(events.filter(event => event.kind === 'ritual').length, 1, date + ' ritual');
  for (const offering of events.filter(event => event.kind === 'offering')) {
    const results = draft.events.filter(event => (event.kind === 'round' || event.kind === 'silent')
      && event.data.offeringId === offering.data.offeringId && event.seq > offering.seq);
    assert.equal(results.length, 1, date + ' result for offering ' + offering.data.offeringId);
  }
  if (isOpening) {
    const host = players[0].id;
    assert.equal(events.filter(event => event.kind === 'visit').length, players.filter((_, i) => visitTarget(i) !== undefined).length, date + ' completed visits');
    assert.equal(events.filter(event => event.kind === 'visit' && event.agents.includes(host)).length, HOST_VISITORS, date + ' visits to the host');
  }
  for (const [i, player] of players.entries()) {
    const { id, email } = player;
    const entries = ledger.filter(entry => entry.agentId === id);
    assert.deepEqual(draft.calls[id], { day: date, digest: CALL_CAP, intent: player.intents }, email + ' saved quotas');
    assert.equal(turns.filter(turn => turn.agentId === id).length, player.intents, email + ' saved turns');
    assert.deepEqual(entries.filter(entry => entry.reason === 'checkIn').map(entry => entry.delta),
      [CHECK_IN_BUZZ], email + ' daily check-in');
    assert.equal(entries.filter(entry => entry.reason === 'hour').length, PAID_HOURS, email + ' hourly Buzz cap');
    const visits = entries.filter(entry => entry.reason === 'visit').length;
    assert.equal(visits, isOpening ? expectedVisitCredits(i, players.length) : 0, email + ' daily visit credits');
    assert.equal(entries.filter(entry => entry.reason === 'offering').length, offerCount, email + ' saved offerings');
    assert.equal(events.filter(event => event.kind === 'offering' && event.agents.includes(id)).length,
      offerCount, email + ' settled offerings');
  }
  assert.equal(draft.pending.length, 0, date + ' pending offerings after ritual');
}

async function playDay(server, data, players, metrics, index) {
  const at = START + index * DAY;
  const date = new Date(at).toISOString().slice(0, 10);
  const opening = index === 0;
  const last = index === DAYS - 1;
  const offerings = opening ? 1 : last ? OFFER_CAP : 0;
  const { digest, intent } = dailyTools(server, metrics, date);
  const use = (kind, expected) => player => intent(player, { kind, ...(kind === 'offer' && { text: OFFER_TEXT }) }, expected);
  for (const player of players) Object.assign(player, { reads: 0, intents: 0 });
  console.error('Day ' + (index + 1) + '/' + DAYS + ' (' + date + '), morning batch');
  await server.sample(at);
  if (!opening) await wave(players, player => refresh(server, player));

  await wave(players, (player, i) => intent(player, { kind: opening && i % 2 === 0 ? 'work' : 'wander' }));
  const morning = await readGame(server);
  assert.equal(morning.creatures.filter(creature => creature.script).length, AGENTS, date + ' active agents');
  if (opening) {
    const { draft } = await readSave(data);
    for (const player of players) {
      player.id = draft.turns.find(turn => turn.turnId === player.lastIntent.reply.turnId).agentId;
    }
  }
  await wave(players, (player, i) => {
    if (!opening) return use('pause')(player);
    return visitTarget(i) === undefined ? digest(player) : intent(player, { kind: 'visit', targetId: players[visitTarget(i)].id });
  });
  for (let call = 2; call < MINUTE_CAP; call++) await wave(players, player => digest(player));
  await wave(players, player => digest(player, 'http:429'));

  // Give the morning scripts eight simulated hours before exercising the afternoon slots.
  const afternoon = at + PRESENCE_HOURS * HOUR + 5 * MINUTE;
  console.error('Day ' + (index + 1) + '/' + DAYS + ', afternoon batch');
  await server.sample(afternoon);
  await wave(players, player => refresh(server, player));
  for (let slot = 0; slot < offerings; slot++) await wave(players, use('offer'));
  if (last) await wave(players, use('offer', 'limit'));
  for (let slot = offerings; slot < 4; slot++) await wave(players, use(slot % 2 ? 'pause' : 'wander'));
  for (let call = 4 + Number(last); call < MINUTE_CAP; call++) await wave(players, player => digest(player));

  let windowAt = afternoon + MINUTE;
  await server.sample(windowAt);
  let needingReads = players.filter(player => player.reads < CALL_CAP);
  while (needingReads.length) {
    await wave(needingReads, player => digest(player));
    needingReads = needingReads.filter(player => player.reads < CALL_CAP);
  }
  await wave(players, async player => {
    const { reason } = await digest(player, 'rest');
    assert.ok(reason.endsWith(new Date(at + DAY - 6 * HOUR).toISOString()), player.email + ' daily reset time');
  });

  // One owner from each team exercises the independent intent quota without doubling the load profile.
  if (last) {
    const sample = players.slice(0, DOMAINS.length);
    for (let remaining = CALL_CAP - sample[0].intents; remaining > 0; remaining -= MINUTE_CAP) {
      windowAt += MINUTE;
      await server.sample(windowAt);
      for (let call = 0; call < Math.min(remaining, MINUTE_CAP); call++) await wave(sample, use('wander'));
    }
    await server.sample(windowAt + MINUTE);
    await wave(sample, use('wander', 'rest'));
  }

  await server.sample(morning.nextRitualAt);
  await readGame(server);
  verifyDay(await readSave(data), players, date, offerings, opening);
  const bytes = (await readFile(savePath(data))).length;
  console.error('Day ' + (index + 1) + '/' + DAYS + ' verified, game.json ' + bytes + ' bytes');
  return bytes;
}

async function view(server, players) {
  const game = await readGame(server);
  const cards = await wave(players, player => readGame(server, '/api/game/cards/' + player.id));
  return { game, cards };
}

async function restore(root, directory, config, at, before, players) {
  const restored = join(root, 'restored');
  await mkdir(restored);
  const files = ['map.json', 'game.json', 'auth.json'];
  const saved = await Promise.all(files.map(async file => {
    const original = join(directory, file);
    await copyFile(original, join(restored, file));
    return readFile(original);
  }));
  const server = await startServer(restored, config, at);
  try {
    assert.deepEqual(await view(server, players), before, 'Game, feed and all 30 cards restore');
    for (const [index, file] of files.entries()) {
      assert.deepEqual(await readFile(join(restored, file)), saved[index], file + ' survives the reboot');
    }
    await wave(players, player => refresh(server, player));
    await wave(players, async player => {
      const { args, reply } = player.lastIntent;
      assert.deepEqual(await rpc(server, player, 'set_intent', args), { outcome: 'ok', data: reply },
        player.email + ' restores the intent receipt');
    });
    assert.deepEqual(await readFile(savePath(restored)), saved[1], 'Replayed intents leave saved game state byte-identical');
    return { agents: players.length, refreshes: players.length, replayedReceipts: players.length, authBytes: saved[2].length };
  } finally {
    await server.stop();
  }
}

async function run() {
  const root = await mkdtemp(join(tmpdir(), 'bit4i-load-'));
  const metrics = toolMetrics();
  const report = { agents: AGENTS, simulatedDays: DAYS, gameBytesByDay: [], completed: false };
  let server;
  try {
    const { data, config } = await prepare(root);
    server = await startServer(data, config, START);
    const clientId = await register(server);
    const players = [];
    for (let i = 0; i < AGENTS; i++) {
      const email = 'agent' + i + '@' + DOMAINS[i % DOMAINS.length];
      players.push({ email, clientId, tokens: await login(server, clientId, email) });
    }
    const start = await server.sample();
    const wall = performance.now();
    const pausedBefore = pauseMs;
    for (let day = 0; day < DAYS; day++) report.gameBytesByDay.push(await playDay(server, data, players, metrics, day));

    const end = START + DAYS * DAY - 6 * HOUR;
    await server.sample(end);
    const before = await view(server, players);
    assert.equal(before.game.events.filter(event => event.kind === 'weeklyResult').length, 1, 'Weekly close event');
    const final = await server.sample();
    report.wallMs = performance.now() - wall;
    report.gameplayPauseMs = pauseMs - pausedBefore;
    report.server = { userCpuMs: (final.cpu.user - start.cpu.user) / 1_000,
      systemCpuMs: (final.cpu.system - start.cpu.system) / 1_000,
      startRssBytes: start.rss, endRssBytes: final.rss, peakRssBytes: final.peakRssKiB * 1_024 };
    report.gameBytesAtClose = (await readFile(savePath(data))).length;
    await server.stop();
    server = undefined;
    console.error('Verifying restart from copied files at the weekly close');
    report.restore = await restore(root, data, config, end, before, players);
    report.completed = true;
  } finally {
    console.log(JSON.stringify({ ...report, peakLoad, pauseMs, tools: metrics.summary() }, null, 2));
    try {
      await server?.stop();
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
}

await run();
