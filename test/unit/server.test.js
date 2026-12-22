// The server through its HTTP interface: map edits, history, comments, events, persistence.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { cpSync, readFileSync, mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { request } from 'node:http';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { AUTHOR } from '../../src/editor/api.js';
import { TITLE, URL_TOKEN, RULES, pasteParagraphs } from '../../src/join/content.js';
import { pageData } from '../support/page-data.js';
import { modelVersion } from '../../server/model-version.js';
import { loadOffice, OFFICE_DIR } from '../../server/office.js';

const adminToken = crypto.randomUUID();
const SERVER = new URL('../../server/server.js', import.meta.url).pathname;
const dir = mkdtempSync(join(tmpdir(), 'bit4i-'));
const DATA = join(dir, 'data');
const DIST = join(dir, 'dist');
mkdirSync(DIST);
writeFileSync(join(DIST, 'index.html'), '<!DOCTYPE html><title>bit-4i</title>');
writeFileSync(join(DIST, 'version.json'), JSON.stringify({ id: 'example-build' }));
mkdirSync(join(DIST, 'assets'));
writeFileSync(join(DIST, 'assets', 'index-Ab12c_D3.js'), 'export {};');
writeFileSync(join(DIST, 'assets', 'index-Ab12c_D3.css'), 'body {}');
writeFileSync(join(DIST, 'assets', 'geist-latin-400-normal-Ab12c_D3.woff2'), 'font fixture');

let proc;
let base;

async function start(env = {}) {
  proc = spawn(process.execPath, [SERVER], { env: { ...process.env, BIT4I_ADMIN_TOKEN: adminToken, BIT4I_PORT: '0', BIT4I_DATA: DATA, BIT4I_DIST: DIST, ...env }, stdio: ['ignore', 'pipe', 'inherit'] });
  base = await new Promise((resolve, reject) => {
    proc.stdout.on('data', (chunk) => {
      const match = /on (http:\/\/[\d.]+:\d+)/.exec(String(chunk));
      if (match) resolve(match[1]);
    });
    proc.on('exit', (code) => reject(new Error(`server exited with ${code}`)));
  });
}
async function stop() {
  proc.kill();
  await new Promise((resolve) => proc.on('close', resolve));
}

async function call(method, path, body) {
  const res = await fetch(base + path, { method, headers: { authorization: 'Bearer ' + adminToken, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

before(() => start());
after(async () => {
  await stop();
  rmSync(dir, { recursive: true, force: true });
});

test('first start copies the repo map into the configured data directory', () => {
  const seed = readFileSync(join(OFFICE_DIR, 'map.json'), 'utf8');
  assert.equal(readFileSync(join(DATA, 'map.json'), 'utf8'), seed);
});

test('GetMap_AnyReader_HoldsTheOfficeFolderBesideTheLiveMap', async () => {
  const { body } = await call('GET', '/api/map');
  assert.deepEqual(body.office, loadOffice().office);
  assert.equal(body.rev, 0);
  assert.ok(body.map.zones && body.location, 'an open page of the previous version finds what it reads');
});

test('serves the editor page and the seed map at rev 0', async () => {
  const page = await fetch(base + '/');
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('content-encoding'), 'gzip'); // fetch asks for gzip and unpacks it
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  assert.match(await page.text(), /<title>bit-4i<\/title>/);
  const { body } = await call('GET', '/api/map');
  assert.equal(body.rev, 0);
  assert.deepEqual(body.map, loadOffice().map);
});

test('serves the current build manifest without caching it', async () => {
  const first = await fetch(base + '/version.json');
  assert.equal(first.status, 200);
  assert.equal(first.headers.get('cache-control'), 'no-store');
  assert.match(first.headers.get('content-type'), /^application\/json\b/);
  assert.deepEqual(await first.json(), { id: 'example-build' });

  writeFileSync(join(DIST, 'version.json'), JSON.stringify({ id: 'new-build' }));
  assert.equal((await call('GET', '/api/map')).body.build, 'example-build', 'the version the process started with, not the one on disk');
  const next = await fetch(base + '/version.json');
  assert.deepEqual(await next.json(), { id: 'new-build' });
});

test('serves only hashed build assets with the correct MIME types and immutable caching', async () => {
  for (const [file, type, body] of [
    ['index-Ab12c_D3.js', 'text/javascript', 'export {};'],
    ['index-Ab12c_D3.css', 'text/css', 'body {}'],
    ['geist-latin-400-normal-Ab12c_D3.woff2', 'font/woff2', 'font fixture']
  ]) {
    const response = await fetch(base + '/assets/' + file);
    assert.equal(response.status, 200, file);
    assert.equal(response.headers.get('content-type').split(';')[0], type);
    assert.match(response.headers.get('cache-control'), /\bimmutable\b/);
    assert.equal(await response.text(), body);
  }
  for (const file of ['missing-Ab12c_D3.js', 'index.js', 'nested/index-Ab12c_D3.js', '%2e%2e%2fversion.json']) {
    assert.equal((await fetch(base + '/assets/' + file)).status, 404, file);
  }
});

test('a model requested under its content hash is cached for good, and a changed model gets a new name', async () => {
  mkdirSync(join(DIST, 'models', 'organico'), { recursive: true });
  const file = join(DIST, 'models', 'organico', 'desk.glb');
  const ask = async query => (await fetch(`${base}/models/organico/desk.glb${query}`)).headers.get('cache-control');
  writeFileSync(file, 'first desk');
  const first = modelVersion(readFileSync(file));
  assert.equal(await ask(`?v=${first}`), 'private, max-age=31536000, immutable', 'kept by the browser, never by a cache in between: a visitor needs a session for it');
  assert.equal(await ask(''), 'no-cache');
  writeFileSync(file, 'second desk');
  assert.notEqual(modelVersion(readFileSync(file)), first);
  assert.equal(await ask(`?v=${first}`), 'no-cache', 'an old name never pins new content');
});

test('serves preview-status.json from the built folder when present, 404 otherwise', async () => {
  assert.equal((await fetch(base + '/preview-status.json')).status, 404);
  writeFileSync(join(DIST, 'preview-status.json'), '{"commits":[]}');
  const res = await fetch(base + '/preview-status.json');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /application\/json/);
  assert.deepEqual(await res.json(), { commits: [] });
  rmSync(join(DIST, 'preview-status.json'));
});

test('serves the TV office pictures from the built folder, only the names the renderer writes', async () => {
  mkdirSync(join(DIST, 'tv-office', '12w'), { recursive: true });
  writeFileSync(join(DIST, 'tv-office', 'manifest.json'), '{"id":"a"}');
  writeFileSync(join(DIST, 'tv-office', '12w', '16-0-1-colour.png'), 'png fixture');
  writeFileSync(join(DIST, 'tv-office', 'secret.txt'), 'not served');
  const manifest = await fetch(base + '/tv-office/manifest.json');
  assert.equal(manifest.headers.get('cache-control'), 'no-cache');
  assert.deepEqual(await manifest.json(), { id: 'a' });
  const picture = await fetch(base + '/tv-office/12w/16-0-1-colour.png?v=a');
  assert.equal(picture.headers.get('content-type'), 'image/png');
  assert.equal(picture.headers.get('cache-control'), 'private, max-age=31536000, immutable');
  assert.equal(await picture.text(), 'png fixture');
  // Without the letter since the pictures have an unlit version; a page opened before the update still asks the old names.
  mkdirSync(join(DIST, 'tv-office', '12'));
  for (const kind of ['colour', 'unlit', 'normals', 'depth']) {
    writeFileSync(join(DIST, 'tv-office', '12', `16-0-1-${kind}.png`), kind);
    assert.equal(await (await fetch(`${base}/tv-office/12/16-0-1-${kind}.png?v=a`)).text(), kind);
  }
  for (const path of ['/tv-office/secret.txt', '/tv-office/12w/16-other.png', '/tv-office/12w/16-colour.png', '/tv-office/12x/16-0-1-colour.png']) {
    assert.notEqual((await fetch(base + path)).status, 200, path);
  }
  rmSync(join(DIST, 'tv-office'), { recursive: true });
});

test('an edit is saved, announced, logged and can be restored from history', async () => {
  const events = [];
  const controller = new AbortController();
  const stream = await fetch(base + '/api/events', { signal: controller.signal });
  const reader = stream.body.getReader();
  const reading = (async () => {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      for (const line of new TextDecoder().decode(value).split('\n')) if (line.startsWith('data: ')) events.push(JSON.parse(line.slice(6)));
    }
  })().catch(() => {});

  const { body: before } = await call('GET', '/api/map');
  const target = before.map.zones[1].blocks[0];
  const saved = await call('POST', '/api/map/ops', { author: 'claude', ops: [{ op: 'update', id: target.id, set: { pos: [3, 0, 3] } }] });
  assert.deepEqual(saved, { status: 200, body: { rev: 1 } });
  const { body: afterEdit } = await call('GET', '/api/map');
  assert.deepEqual(afterEdit.map.zones[1].blocks[0].pos, [3, 0, 3]);

  const { body: history } = await call('GET', '/api/history');
  assert.equal(history[0].rev, 1);
  assert.equal(history[0].author, 'claude');

  await call('POST', '/api/map/ops', { author: AUTHOR, ops: [{ op: 'remove', id: target.id }] });
  const restored = await call('POST', '/api/history/1/restore', { author: AUTHOR });
  assert.equal(restored.body.rev, 3);
  const { body: now } = await call('GET', '/api/map');
  assert.deepEqual(now.map.zones[1].blocks[0].pos, [3, 0, 3]);

  await new Promise((r) => setTimeout(r, 100));
  controller.abort();
  await reading;
  assert.deepEqual(events.filter((e) => e.type === 'map').map((e) => [e.rev, e.author]), [[1, 'claude'], [2, AUTHOR], [3, AUTHOR]]);
});

test('an invalid edit is refused and changes nothing', async () => {
  const { body: before } = await call('GET', '/api/map');
  const refused = await call('POST', '/api/map/ops', { author: AUTHOR, ops: [{ op: 'remove', id: 'no-such-block' }] });
  assert.equal(refused.status, 400);
  assert.match(refused.body.error, /no block/);
  const noAuthor = await call('POST', '/api/map/ops', { ops: [] });
  assert.equal(noAuthor.status, 400);
  const { body: after } = await call('GET', '/api/map');
  assert.equal(after.rev, before.rev);
  assert.deepEqual(after.map, before.map);
});

test('comments: create, reply, resolve, delete; bad input refused', async () => {
  const created = await call('POST', '/api/comments', { author: 'Team 2', text: ' Metti una pianta qui ', pos: [1.5, 0, -2] });
  assert.equal(created.status, 200);
  assert.equal(created.body.text, 'Metti una pianta qui');
  assert.equal(created.body.status, 'open');
  const { id } = created.body;

  const replied = await call('POST', `/api/comments/${id}/replies`, { role: 'assistant', text: 'Fatto: pianta alta aggiunta' });
  assert.equal(replied.body.replies[0].role, 'assistant');
  assert.equal(replied.body.replies[0].author, 'assistant');
  const resolved = await call('PATCH', `/api/comments/${id}`, { role: 'assistant', status: 'resolved' });
  assert.equal(resolved.body.status, 'resolved');
  assert.equal(resolved.body.resolvedBy, 'assistant');

  assert.equal((await call('POST', '/api/comments', { author: 'Team 2', text: '', pos: [0, 0, 0] })).status, 400);
  assert.equal((await call('POST', '/api/comments', { author: 'Team 2', text: 'x', pos: [0, 0] })).status, 400);
  assert.equal((await call('PATCH', '/api/comments/nope', { author: 'Team 2', status: 'resolved' })).status, 404);

  assert.equal((await call('DELETE', `/api/comments/${id}`)).status, 204);
  assert.deepEqual((await call('GET', '/api/comments')).body, []);
});

test('comments trim human names, validate all writes and keep roles separate from names', async () => {
  const draft = { text: 'Check', pos: [1, 0, 0] };
  const path = '/api/comments';
  const created = await call('POST', path, { ...draft, author: '  Équipe 2._-  ' });
  assert.equal(created.body.author, 'Équipe 2._-');
  assert.equal(created.body.role, 'human');
  const thread = `${path}/${created.body.id}`;
  for (const author of [null, 2, '', '  ', 'a'.repeat(41), 'a/b', 'a\nb', '<tag>']) {
    const result = await call('POST', path, { ...draft, author });
    assert.equal(result.status, 400);
    assert.match(result.body.error, /author.*40/);
  }
  assert.equal((await call('POST', path, { ...draft, role: 'other', author: 'X' })).status, 400);
  assert.equal((await call('POST', thread + '/replies', { text: 'Test' })).status, 400);
  assert.equal((await call('PATCH', thread, { author: '!', status: 'resolved' })).status, 400);
  for (const author of ['X', 'a'.repeat(40), 'assistant']) {
    const reply = await call('POST', thread + '/replies', { author, text: 'Test' });
    assert.equal(reply.body.replies.at(-1).role, 'human');
    assert.equal(reply.body.replies.at(-1).author, author);
  }
  const reply = await call('POST', thread + '/replies', { role: 'assistant', author: 'Model-1', text: 'Test' });
  assert.equal(reply.body.replies.length, 4);
  assert.equal(reply.body.replies.at(-1).role, 'assistant');
  assert.equal(reply.body.replies.at(-1).author, 'Model-1');
  assert.equal(reply.body.status, 'open');
  await call('DELETE', thread);
});

test('map, history and comments survive a restart', async () => {
  const { body: before } = await call('GET', '/api/map');
  await call('POST', '/api/comments', { author: 'Team 2', text: 'Manca un phone booth', pos: [4, 0, 4] });
  await stop();
  await start();
  const { body: after } = await call('GET', '/api/map');
  assert.equal(after.rev, before.rev);
  assert.deepEqual(after.map, before.map);
  assert.equal((await call('GET', '/api/comments')).body[0].text, 'Manca un phone booth');
  assert.equal((await call('GET', '/api/history')).body.length, before.rev);
});

test('Map_FromBeforeBlocksNamedTheirModel_IsServedWithTheModels', async t => {
  const kept = readFileSync(join(DATA, 'map.json'), 'utf8'), bare = JSON.parse(kept);
  const models = map => map.zones.flatMap(zone => zone.blocks).filter(block => block.model).length;
  const expected = models(bare), office = mkdtempSync(join(tmpdir(), 'bit4i-old-office-'));
  t.after(() => rmSync(office, { recursive: true, force: true }));
  cpSync(OFFICE_DIR, office, { recursive: true });
  const rules = bare.zones.flatMap(zone => zone.blocks).filter(block => block.model).map(({ id, kind, model }) => ({ kind, id: `^${id}$`, set: { model } }));
  writeFileSync(join(office, 'models.json'), JSON.stringify({ rules }));
  for (const block of bare.zones.flatMap(zone => zone.blocks)) delete block.model;
  await stop();
  writeFileSync(join(DATA, 'map.json'), JSON.stringify(bare));
  await start({ BIT4I_OFFICE: office });
  assert.ok(expected > 100);
  const { map } = (await call('GET', '/api/map')).body;
  assert.equal(models(map), expected);
  await stop();
  writeFileSync(join(DATA, 'map.json'), kept);
  await start();
});

test('Map_WithBlocksOfAKindNobodyKnows_StartsWithoutThem_AndTheMapOfBeforeStaysInTheHistory', async t => {
  const data = mkdtempSync(join(tmpdir(), 'bit4i-old-')), chair = { id: 'chair-1', kind: 'chair', label: 'Chair', pos: [1, 0, 1], rot: 0 }, statue = { ...chair, id: 'statue-1', kind: 'statue' };
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const before = JSON.stringify({ zones: [{ name: 'Room', blocks: [chair, statue] }] });
  writeFileSync(join(data, 'map.json'), before);
  mkdirSync(join(data, 'history'));
  writeFileSync(join(data, 'history', 'log.json'), JSON.stringify([{ rev: 7, author: 'someone', at: '2026-12-01T00:00:00.000Z', count: 1 }])); // its older snapshots were cleared
  const old = spawn(process.execPath, [SERVER], { env: { ...process.env, BIT4I_ADMIN_TOKEN: adminToken, BIT4I_PORT: '0', BIT4I_DATA: data, BIT4I_DIST: DIST }, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => old.kill());
  let said = '';
  old.stderr.on('data', chunk => { said += chunk; });
  const url = await new Promise((resolve, reject) => {
    old.stdout.on('data', chunk => { const at = /on (http:\/\/[\d.]+:\d+)/.exec(String(chunk))?.[1]; if (at) resolve(at); });
    old.on('exit', code => reject(new Error(`server exited with ${code}`)));
  });
  const { map, rev } = await (await fetch(url + '/api/map')).json();
  assert.deepEqual([rev, map.zones[0].blocks], [8, [chair]]);
  assert.match(said, /statue-1 \(statue\)/);
  const history = await (await fetch(url + '/api/history', { headers: { authorization: 'Bearer ' + adminToken } })).json();
  assert.equal(history.find(entry => entry.rev === 7).author, 'someone', 'an author id of an older version is shown as it was');
  assert.equal(readFileSync(join(data, 'history', '000007.json'), 'utf8'), before);
});

test('Map_WallsOfAnOlderMaterial_BecomeBanners_OnLoad_Restart_AndRestore_AndAWallWithNoMaterialStaysBeige', async t => {
  const data = mkdtempSync(join(tmpdir(), 'bit4i-walls-')), wall = (id, fields) => ({ id, kind: 'wall', label: id, pos: [1, 0, 1], rot: 0, len: 3, thick: 0.18, ...fields });
  t.after(() => rmSync(data, { recursive: true, force: true }));
  const old = JSON.stringify({ zones: [{ name: 'Room', blocks: [wall('a', { mat: 'oldBanner' }), wall('b', {})] }] });
  writeFileSync(join(data, 'map.json'), old);
  mkdirSync(join(data, 'history'));
  writeFileSync(join(data, 'history', 'log.json'), JSON.stringify([{ rev: 1, author: 'someone', at: '2026-12-01T00:00:00.000Z', count: 1 }]));
  writeFileSync(join(data, 'history', '000001.json'), old);
  const boot = async () => {
    const child = spawn(process.execPath, [SERVER], { env: { ...process.env, BIT4I_ADMIN_TOKEN: adminToken, BIT4I_PORT: '0', BIT4I_DATA: data, BIT4I_DIST: DIST }, stdio: ['ignore', 'pipe', 'inherit'] });
    t.after(() => child.kill());
    const url = await new Promise((resolve, reject) => {
      child.stdout.on('data', chunk => { const at = /on (http:\/\/[\d.]+:\d+)/.exec(String(chunk))?.[1]; if (at) resolve(at); });
      child.on('exit', code => reject(new Error(`server exited with ${code}`)));
    });
    const closed = new Promise(resolve => child.on('close', resolve));
    return { url, stop: () => { child.kill(); return closed; } };
  };
  const mats = async url => (await (await fetch(url + '/api/map')).json()).map.zones[0].blocks.map(({ mat }) => mat);
  let server = await boot();
  assert.deepEqual(await mats(server.url), ['banner', undefined]);
  await server.stop();
  server = await boot();
  assert.deepEqual(await mats(server.url), ['banner', undefined]);
  const restore = await fetch(server.url + '/api/history/1/restore', { method: 'POST', headers: { authorization: 'Bearer ' + adminToken, 'content-type': 'application/json' }, body: JSON.stringify({ author: AUTHOR }) });
  assert.equal(restore.status, 200);
  assert.deepEqual(await mats(server.url), ['banner', undefined]);
});

test('legacy threads map the old assistant id and keep human names without rewriting storage', async () => {
  await stop();
  const file = join(DATA, 'comments.json');
  const oldAssistant = 'claude';
  const stored = JSON.stringify([
    { author: 'Team 2', replies: [{ author: oldAssistant }], resolvedBy: oldAssistant },
    { author: oldAssistant, replies: [{ role: 'human', author: oldAssistant }] }
  ]);
  writeFileSync(file, stored);
  await start();
  const { body: [first, second] } = await call('GET', '/api/comments');
  assert.equal(first.author, 'Team 2');
  assert.equal(first.role, 'human');
  assert.deepEqual(first.replies[0], { role: 'assistant', author: 'assistant' });
  assert.equal(first.resolvedBy, 'assistant');
  assert.equal(second.role, 'assistant');
  assert.equal(second.replies[0].role, 'human');
  assert.equal(readFileSync(file, 'utf8'), stored);
});

test('GET weather serves a fresh forecast from disk for the map location', async () => {
  const { location } = (await call('GET', '/api/map')).body;
  const fetchedAt = new Date().toISOString();
  const reading = { cloudiness: 0.6, precipitationMm: 0.2, fogFraction: 0, symbol: 'lightrain' };
  const hour = Math.floor(Date.now() / 3600000);
  writeFileSync(join(DATA, 'weather.json'), JSON.stringify({
    location, fetchedAt, expiresAt: Date.now() + 900000, hours: { [hour]: reading }
  }));
  const result = await call('GET', '/api/weather');
  assert.deepEqual(result, { status: 200, body: { fetchedAt, isStale: false, ...reading } });
  assert.deepEqual(location, loadOffice().office.location);
});

const perfFile = join(DATA, 'perf.jsonl');
const summary = {
  v: 1, device: 'desktop', gpu: 'Integrated GPU', os: 'Linux', browser: 'Firefox',
  screen: [1440, 900], dpr: 1.5, look: 'default', seconds: 15, avgFps: 60,
  lowFps: 50, minFps: 40, drawCalls: 400
};
const stall = { ms: 73, cause: 'compile', atSeconds: 0.4 };
const stallSummary = {
  ...summary, v: 2, stalls: [stall], stallCounts: { compile: 1, load: 0, model: 0, other: 0 }
};

test('a TV frame report without a signed-in session receives 401', async () => {
  const report = { fps: 30, p95Ms: 34, width: 1920, height: 1080, pixelRatio: 1 };
  assert.equal((await call('POST', '/api/game/tv-stats', report)).status, 401);
});

test('a model choice without a signed-in session receives 401', async () => {
  assert.equal((await call('POST', '/api/game/model', { family: 'lumi', species: 'ring' })).status, 401);
});

test('invalid, oversized and non-JSON summaries receive 400 without storing data', async () => {
  for (const change of [
    { v: 2 }, { device: 'watch' }, { gpu: '' }, { gpu: 'x'.repeat(121) }, { gpu: 'a\nb' },
    { os: 'full OS version' }, { browser: 'full user agent' }, { screen: [0, 100] },
    { screen: [1, 2, 3] }, { screen: [100.5, 200] }, { dpr: -1 }, { look: 'other' },
    { seconds: 9.99 }, { avgFps: '60' }, { lowFps: -1 }, { minFps: 1e8 },
    { drawCalls: 1.5 }, { extra: 'discard' }, { gpu: undefined }
  ]) {
    const response = await call('POST', '/api/perf', { ...summary, ...change });
    assert.equal(response.status, 400, JSON.stringify(change));
    assert.ok(response.body.error);
  }
  for (const [type, body] of [
    ['application/json', JSON.stringify(summary).padEnd(2049)], ['application/json', 'invalid'],
    ['text/plain', JSON.stringify(summary)], ['application/json', 'null']
  ]) assert.equal((await fetch(base + '/api/perf', {
    method: 'POST', headers: { 'content-type': type }, body
  })).status, 400);
  assert.deepEqual(await call('GET', '/api/perf'), { status: 200, body: [] });
});

test('accepted summaries persist only specified fields and aggregate by device and GPU after restart', async () => {
  const day = new Date().toISOString().slice(0, 10);
  const changes = [{}, { avgFps: 40, lowFps: 30, drawCalls: 200 }, { device: 'phone' }, { gpu: 'Other GPU' }];
  const statuses = await Promise.all(changes.map(async change => (await fetch(base + '/api/perf', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-test-header': 'unused' },
    body: JSON.stringify({ ...summary, ...change }).padEnd(2048)
  })).status));
  assert.deepEqual(statuses, [204, 204, 204, 204]);
  const records = readFileSync(perfFile, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(records.length, 4);
  assert.ok(records.some(row => row.avgFps === 40));
  for (const row of records) assert.deepEqual(Object.keys(row).sort(), [...Object.keys(summary), 'day'].sort());
  await stop();
  await start();
  const rows = (await call('GET', '/api/perf')).body;
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.find(row => row.device === 'desktop' && row.gpu === summary.gpu), {
    device: 'desktop', gpu: summary.gpu, sessions: 2, avgFps: 50, lowFps: 40, drawCalls: 300, lastDay: day
  });
});

test('version 2 persists bounded stall telemetry and still contributes to the existing aggregates', async () => {
  for (const change of [
    { stalls: undefined }, { stallCounts: undefined }, { stalls: Array(11).fill(stall) },
    ...[
      { ms: 50 }, { ms: 1e15 }, { ms: '73' }, { atSeconds: -1 }, { atSeconds: 1e12 },
      { cause: 'gc' }, { cause: 'constructor' }, { modelName: 'private' }
    ].map(fields => ({ stalls: [{ ...stall, ...fields }] })),
    ...[
      { compile: 0 }, { compile: -1 }, { compile: 1.5 }, { compile: 1e15 }, { compile: '1' },
      { model: undefined }, { gc: 1 }
    ].map(fields => ({ stallCounts: { ...stallSummary.stallCounts, ...fields } }))
  ]) assert.equal((await call('POST', '/api/perf', { ...stallSummary, ...change })).status, 400, JSON.stringify(change));

  const v1WithStalls = { ...stallSummary, v: 1 };
  assert.equal((await call('POST', '/api/perf', v1WithStalls)).status, 400);
  const gpu = 'Stall test GPU';
  const report = { ...stallSummary, gpu, stalls: Array(10).fill(stall), stallCounts: { ...stallSummary.stallCounts, compile: 12 } };
  assert.equal((await call('POST', '/api/perf', report)).status, 204);
  const stored = JSON.parse(readFileSync(perfFile, 'utf8').trimEnd().split('\n').at(-1));
  assert.deepEqual(stored, { ...report, day: new Date().toISOString().slice(0, 10) });
  const rows = (await call('GET', '/api/perf')).body;
  assert.equal(rows.find(row => row.gpu === gpu).sessions, 1);
});

test('version 2 accepts screen and canvas causes with their counts and rejects a missing count', async () => {
  const stalls = ['screen', 'canvas'].map(cause => ({ ...stall, cause }));
  const counts = { compile: 0, load: 0, model: 0, other: 0 };
  const report = { ...stallSummary, stalls, stallCounts: { ...counts, screen: 1, canvas: 1 } };
  assert.equal((await call('POST', '/api/perf', { ...report, stallCounts: counts })).status, 400);
  assert.equal((await call('POST', '/api/perf', report)).status, 204);
  assert.deepEqual(JSON.parse(readFileSync(perfFile, 'utf8').trimEnd().split('\n').at(-1)).stalls, stalls);
});

test('the 5001st summary drops the oldest record and retains 5000 complete lines', async () => {
  const old = JSON.stringify({ ...summary, day: '2025-01-01' }) + '\n';
  const oldest = JSON.stringify({ ...summary, gpu: 'Oldest', day: '2024-01-01' }) + '\n';
  await stop();
  writeFileSync(perfFile, oldest + old.repeat(4999));
  await start();
  assert.equal((await call('POST', '/api/perf', { ...summary, avgFps: 30 })).status, 204);
  const records = readFileSync(perfFile, 'utf8').trimEnd().split('\n').map(line => JSON.parse(line));
  assert.equal(records.length, 5000);
  assert.equal(records[0].day, '2025-01-01');
  assert.equal(records.at(-1).avgFps, 30);
  const rows = (await call('GET', '/api/perf')).body;
  assert.equal(rows.length, 1);
  assert.equal(rows[0].sessions, 5000);
  assert.equal(rows[0].lastDay, records.at(-1).day);
});

test('perf command prints the grouped session measurements from the server', async () => {
  const cli = new URL('../../scripts/bit4i.mjs', import.meta.url);
  await call('POST', '/api/perf', { ...summary, gpu: 'CLI fixture' });
  const result = execFileSync(process.execPath, [cli.pathname, 'perf'], {
    env: { ...process.env, BIT4I_URL: base }, encoding: 'utf8'
  });
  assert.match(result, /Device.*GPU.*Sessions.*Median avg FPS.*Median 1% low.*Median draw calls.*Last day/);
  assert.match(result, /desktop.*CLI fixture.*1.*60.*50.*400.*\d{4}-\d{2}-\d{2}/);
});

test('CliReachesTheWriteGateWithTheAdminTokenFromTheEnvironment', async () => {
  const cli = new URL('../../scripts/bit4i.mjs', import.meta.url);
  const run = env => spawnSync(process.execPath, [cli.pathname, 'history'], { env: { ...process.env, BIT4I_URL: base, ...env }, encoding: 'utf8' });
  assert.equal(run({ BIT4I_ADMIN_TOKEN: adminToken }).status, 0);
  assert.match(run({ BIT4I_ADMIN_TOKEN: '' }).stderr, /administrator required/);
});

test('CliRefusesToSendTheAdminTokenOverRemotePlainHttp', () => {
  const cli = new URL('../../scripts/bit4i.mjs', import.meta.url);
  const result = spawnSync(process.execPath, [cli.pathname, 'perf'],
    { env: { ...process.env, BIT4I_URL: 'http://editor.example.com', BIT4I_ADMIN_TOKEN: 'secret' }, encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.match(result.stderr, /BIT4I_ADMIN_TOKEN.*https/);
  assert.doesNotMatch(result.stderr, /secret/);
});

test('ViewerWritesDenied', async () => {
  for (const [method, path] of [
    ['POST', '/api/map/ops'], ['POST', '/api/history/0/restore'], ['POST', '/api/comments'],
    ['PATCH', '/api/comments/id'], ['DELETE', '/api/comments/id'], ['POST', '/api/comments/id/replies']
  ]) {
    const response = await fetch(base + path, { method, body: '{}', headers: { authorization: 'Bearer viewer' } });
    assert.equal(response.status, 403, path);
  }
  assert.equal((await (await fetch(base + '/api/map')).json()).canEdit, false);
  assert.equal((await fetch(base + '/mcp', { method: 'POST' })).status, 401);
});

test('AdminEditingStillWorks', async () => {
  assert.equal((await call('GET', '/api/map')).body.canEdit, true);
  const saved = await call('POST', '/api/comments', { author: AUTHOR, text: 'Check the seat', pos: [0, 0, 0] });
  assert.equal(saved.status, 200);
  assert.equal((await call('DELETE', '/api/comments/' + saved.body.id)).status, 204);
});

test('serves the join page on /join, filled with the real MCP address', async () => {
  const res = await fetch(base + '/join');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /^text\/html/);
  assert.equal(pageData(await res.text()).mcpUrl, `${base}/mcp`);
});

test('OldAddress_Entra_StillServesTheJoinPage', async () => {
  const res = await fetch(base + '/entra');
  assert.equal(res.status, 200);
  assert.equal(pageData(await res.text()).mcpUrl, `${base}/mcp`);
});

test('the join page names both languages and the agent block carries the address and the rules', () => {
  assert.deepEqual(TITLE, ['Collega il tuo agente', 'Connect your agent']);
  for (const lang of ['it', 'en']) {
    const block = pasteParagraphs(lang);
    assert.ok(block[0].includes(URL_TOKEN));
    assert.equal(block.length, RULES.length + 1);
  }
});

test('join page escapes a hostile Host header and prefers the configured public URL', async () => {
  const { sendJoinPage } = await import('../../server/join-page.js');
  const render = async (env) => {
    const saved = process.env.BIT4I_PUBLIC_URL;
    if (env) process.env.BIT4I_PUBLIC_URL = env; else delete process.env.BIT4I_PUBLIC_URL;
    try {
      let html = '';
      await sendJoinPage({ headers: { host: 'evil"><script>', 'x-forwarded-proto': 'https' } }, { writeHead: () => ({ end: (text) => { html = text; } }) }, '<body></body>');
      return html;
    } finally {
      if (saved === undefined) delete process.env.BIT4I_PUBLIC_URL; else process.env.BIT4I_PUBLIC_URL = saved;
    }
  };
  const fallback = await render();
  assert.ok(!fallback.includes('evil"><script>'));
  assert.equal(pageData(fallback).mcpUrl, 'http://evil"><script>/mcp', 'data only, and the forwarded scheme is not trusted');
  const configured = await render('https://play.example.org/');
  assert.equal(pageData(configured).mcpUrl, 'https://play.example.org/mcp');
  assert.ok(!configured.includes('evil'));
});

test('GetMap_AReaderThatTakesGzip_GetsTheSameAnswerSmallerBeforeAndAfterAnEdit', async () => {
  const ask = async encoding => {
    const response = await new Promise((resolve, reject) => { request(base + '/api/map', { headers: { 'accept-encoding': encoding } }, resolve).on('error', reject).end(); });
    const bytes = Buffer.concat(await response.toArray());
    return { bytes, encoding: response.headers['content-encoding'], vary: response.headers.vary };
  };
  const check = async () => {
    const [plain, packed] = [await ask('identity'), await ask('gzip')];
    assert.deepEqual([plain.encoding, packed.encoding, packed.vary], [undefined, 'gzip', 'accept-encoding']);
    assert.ok(packed.bytes.length < plain.bytes.length / 4, `${packed.bytes.length} of ${plain.bytes.length} bytes`);
    assert.deepEqual(gunzipSync(packed.bytes), plain.bytes);
    return JSON.parse(plain.bytes);
  };
  const { map: { zones: [{ name }] } } = await check();
  const entry = { id: 'gzip-chair', kind: 'chair', label: 'Chair', pos: [0, 0, 0], rot: 0 };
  assert.equal((await call('POST', '/api/map/ops', { author: AUTHOR, ops: [{ op: 'add', zone: name, entry }] })).status, 200);
  assert.ok((await check()).map.zones[0].blocks.some(({ id }) => id === entry.id), 'the edit is in the next answer');
});
