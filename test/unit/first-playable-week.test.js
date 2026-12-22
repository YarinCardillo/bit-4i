import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import '../support/office.js';
import { connector } from './agent-fixture.js';
import { SHRINE_POINT } from '../../server/map-roles.js';
import { solarPosition } from '../../src/viewer/map-clock.js';
import { pageData } from '../support/page-data.js';

const LOCATION = { lat: 45, lon: 9 };
const TEN_MINUTES = 600_000;

const elevation = at => solarPosition(new Date(at), LOCATION).sunElevation;

const INSTANCE = `
export const secret = 'test-only-instance-secret';
export const issuerUrl = 'https://game.test';
export const sendLink = (email, url) => globalThis.bit4iTestSendLink(email, url);
export const instance = {
  allowedDomains: ['blue.test', 'red.test'], companyNames: { 'blue.test': 'Blue', 'red.test': 'Red' }, zone: 'Europe/Rome', location: ${JSON.stringify(LOCATION)}
};
`;

async function startWeek(t) {
  const dir = await mkdtemp(join(tmpdir(), 'game-week-'));
  const config = join(dir, 'instance.mjs');
  const map = JSON.parse(await readFile(new URL('../../offices/demo/map.json', import.meta.url), 'utf8'));
  for (const zone of map.zones) for (const block of zone.blocks) delete block.role;
  await writeFile(join(dir, 'map.json'), JSON.stringify(map));
  await writeFile(config, INSTANCE);
  const previous = process.env;
  process.env = { ...previous, BIT4I_INSTANCE: config, BIT4I_ADMIN_TOKEN: 'test-only-admin-token', BIT4I_DATA: dir, BIT4I_PORT: '0', BIT4I_HOST: '127.0.0.1' };
  t.after(async () => {
    process.env = previous;
    delete globalThis.bit4iTestSendLink;
    await rm(dir, { recursive: true });
  });

  // The server calls openGame and serves sign-in, MCP and viewer reads on the same instance.
  const { server } = await import('../../server/server.js');
  assert.ok(server);
  const client = await connector(t, undefined, { owner: server });
  globalThis.bit4iTestSendLink = client.deliverLink;
  async function read(path) {
    const response = await fetch(client.base + path);
    assert.equal(response.status, 200, path);
    return response.json();
  }
  async function call(token, name, args = {}) {
    const result = await client.rpc(token, 'tools/call', { name, arguments: args });
    assert.equal(result.isError, false, JSON.stringify(result));
    return JSON.parse(result.content[0].text);
  }
  return { client, map, mapFile: join(dir, 'map.json'), read, digest: token => call(token, 'get_digest'),
    act: (token, requestId, intent) => call(token, 'set_intent', { requestId, intent }) };
}

test('FirstPlayableWeek', async t => {
  let now = Date.parse('2026-12-07T07:00+01:00');
  t.mock.method(Date, 'now', () => now);
  const { client, map, mapFile, read, digest, act } = await startWeek(t);
  const card = id => read('/api/game/cards/' + id);
  const game = (after = 0) => read('/api/game?after=' + after);
  async function refresh(player) {
    const response = await client.refresh(player.refreshToken);
    assert.equal(response.status, 200);
    const { access_token, refresh_token } = await response.json();
    player.refreshToken = refresh_token;
    return access_token;
  }

  const opening = await game();
  assert.equal(opening.board.week, '2026-12-07');
  // The join page is public: it names sunset, never the instance's clock time or zone.
  const guide = await (await fetch(client.base + '/entra')).text();
  assert.ok(!/\d\d:\d\d|Europe\//.test(guide));
  assert.deepEqual(Object.keys(pageData(guide)), ['mcpUrl', 'offering']);
  const players = [];
  for (const domain of ['red.test', 'blue.test']) {
    for (const name of ['one', 'two', 'three']) {
      const { access_token, refresh_token } = await client.login(name + '@' + domain);
      const first = await digest(access_token);
      assert.equal(first.buzz, 0);
      assert.equal(first.nextRitualAt, opening.nextRitualAt);
      const work = await act(access_token, 'work', { kind: 'work' });
      assert.equal(work.paidVisitsLeft, 2);
      assert.equal(work.buzz, 12);
      const text = name + '-' + domain + ' idea'.repeat(39);
      const offer = await act(access_token, 'first', { kind: 'offer', text });
      assert.equal(offer.buzz, work.buzz);
      players.push({ domain, refreshToken: refresh_token, text });
    }
  }

  let feed = await game();
  assert.deepEqual(feed.events.map(e => e.kind), players.map(() => 'arrival'));
  for (const [i, player] of players.entries()) player.id = feed.events[i].agents[0];
  assert.equal(new Set(players.map(p => p.id)).size, players.length);
  const entry = feed.events[0].place.point;
  assert.ok(entry);

  // Read before the rolling feed expires. Each cursor must return the next events exactly once.
  async function sunset(day, participants = [], forms = []) {
    // The default ritual is at sunset: the sun is up ten minutes before and down ten minutes after.
    assert.ok(elevation(feed.nextRitualAt - TEN_MINUTES) > 0 && elevation(feed.nextRitualAt + TEN_MINUTES) <= 0,
      `ritual at ${new Date(feed.nextRitualAt).toISOString()} is not at sunset`);
    now = feed.nextRitualAt;
    const cursor = feed.seq;
    // Close each round and take the first remaining common form.
    const draw = t.mock.method(Math, 'random', () => 0);
    feed = await game(cursor);
    draw.mock.restore();
    const kinds = forms.length === 1 ? ['offering', 'round', 'title'] : ['offering', 'round'];
    assert.equal(feed.seq, cursor + feed.events.length);
    assert.deepEqual(feed.events.map(e => e.seq), feed.events.map((_, i) => cursor + i + 1));
    assert.deepEqual(feed.events.map(e => [e.kind, ...e.agents]), [
      ...participants.map(p => ['departure', p.id]), ['ritual'],
      ...participants.flatMap(p => kinds.map(kind => [kind, p.id]))
    ]);
    const ritual = feed.events.find(e => e.kind === 'ritual');
    assert.equal(ritual.day, '2026-12-' + day);
    assert.equal(ritual.at, now);
    // This save has no shrine tag: the shrine is the monolith of the Santuario dei round.
    assert.deepEqual(ritual.place, { role: 'shrine', point: SHRINE_POINT });
    for (const player of participants) {
      const [, offering, round] = feed.events.filter(e => e.agents.includes(player.id));
      assert.equal(offering.data.text, player.text);
      assert.equal(round.data.offeringId, offering.data.offeringId);
      assert.equal(round.data.prize.itemId, forms.at(-1));
      const { progress } = await card(player.id);
      assert.equal(progress.lifetimeRounds, forms.length);
      assert.deepEqual(progress.ownedByRarity.common, forms);
      assert.equal(progress.equippedBySlot.form, forms.at(-1));
    }
    assert.deepEqual((await game(feed.seq)).events, []);
  }

  await sunset('07', players, ['mint']);
  for (const day of ['08', '09', '10', '11', '12']) await sunset(day);
  now = Date.parse('2026-12-13T07:00+01:00');
  const winners = players.filter(p => p.domain === 'blue.test');
  for (const player of winners) {
    const token = await refresh(player);
    const summary = await digest(token);
    assert.equal(summary.buzz, 14); // Monday check-in and two paid hours.
    assert.match(summary.summary, /mint/);
    player.text = 'Sunday ' + player.text;
    const offer = await act(token, 'second', { kind: 'offer', text: player.text });
    assert.equal(offer.buzz, summary.buzz + 12 - 6);
  }
  feed = await game(feed.seq);
  assert.deepEqual(feed.events.map(e => [e.kind, ...e.agents]), winners.map(p => ['arrival', p.id]));
  await sunset('13', winners, ['mint', 'coral']);

  const champion = winners[0];
  await act(await refresh(champion), 'wear', { kind: 'wear', itemId: 'mint' });
  assert.equal((await card(champion.id)).progress.equippedBySlot.form, 'mint');
  now = Date.parse('2026-12-13T23:59:59+01:00');
  const before = await game(feed.seq);
  assert.deepEqual(before.events.map(e => e.kind), ['arrival']);
  assert.deepEqual(before.board.rows.map(r => [r.label, r.activeCount, r.score, r.rank]),
    [['Blue', 3, 2, 1], ['Red', 3, 1, 2]]);
  assert.doesNotMatch(JSON.stringify(before), /\.test/);
  assert.deepEqual(before.board.leaders, [before.board.rows[0]]);
  assert.deepEqual(before.board.champions, []);

  now = Date.parse('2026-12-14T00:00+01:00');
  const result = await game(before.seq);
  assert.deepEqual(result.events.map(e => e.kind), ['weeklyResult']);
  assert.equal(result.events[0].at, now);
  assert.deepEqual(result.events[0].data, { closedWeek: before.board.week, winners: before.board.leaders });
  assert.deepEqual(result.board, { week: '2026-12-14', rows: [], leaders: [], champions: before.board.leaders });
  assert.deepEqual(result.creatures.filter(c => c.crowned).map(c => c.agentId), winners.map(p => p.id));
  assert.equal(result.creatures.find(c => c.agentId === champion.id).equippedBySlot.form, 'mint');
  now = Date.parse('2026-12-14T00:01+01:00');
  const reconnect = await game();
  assert.deepEqual(reconnect.events.filter(e => e.kind === 'weeklyResult'), result.events);
  assert.deepEqual((await game(result.seq)).events, []);
  const saved = await read('/api/map');
  assert.equal(saved.rev, 0);
  assert.deepEqual(saved.map, map, 'the served map is the saved map');
  assert.deepEqual(JSON.parse(await readFile(mapFile, 'utf8')), map, 'gameplay never writes the map file');
});
