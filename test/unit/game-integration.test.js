import test from 'node:test';
import assert from 'node:assert/strict';

const start = Date.parse('2026-12-13T16:00Z');
const ritual = start + 3600000;
const monday = Date.parse('2026-12-14T00:00Z');
const week = '2026-12-07';
const day = '2026-12-13';
const actors = ['a', 'b', 'c'].map(agentId => ({ agentId, agentName: agentId.toUpperCase(), domain: 'team', ownerFirstName: 'Owner' }));
const map = { zones: [{ blocks: [] }] };
const schedule = { name: 'ritual', time: 1020, role: 'shrine', durationMinutes: 60, reward: 'resolveOfferings' };
const ticks = [
  { at: ritual, kind: 'ritual', day, week },
  { at: monday, kind: 'midnight', day: '2026-12-14', week: '2026-12-14' },
  { at: ritual + 86400000, kind: 'ritual', day: '2026-12-14', week: '2026-12-14' },
  { at: monday + 7 * 86400000, kind: 'midnight', day: '2026-12-21', week: '2026-12-21' }
];

function appendEvent(draft, at, agents, place, kind, data) {
  const event = { at, agents, place, kind, data, seq: ++draft.seq, ...mapDate(at) };
  draft.events.push(event);
  return event;
}
function mapDate(at) {
  const date = new Date(at).toISOString().slice(0, 10);
  return { day: date, week: date >= '2026-12-21' ? '2026-12-21' : at >= monday ? '2026-12-14' : week };
}

// Local collaborators for packages 1-3. Only the runtime and read models are under test here.
async function fixture(showOwnerFirstName = undefined, extra = {}) {
  const { createGameRuntime } = await import('../../server/game-runtime.js');
  const draft = { agents: [], scripts: [], turns: [], pending: [], ledger: [], collections: {},
    presence: {}, events: [], seq: 0, checkpoint: start };
  const notices = [], draws = [], cards = [];
  let now = start;
  const commits = [];
  let queue = Promise.resolve();
  const store = {
    snapshot: () => structuredClone(draft),
    eventsAfter: (seq, id) => draft.events.filter(e => e.seq > seq && (!id || e.agents.includes(id))),
    // Serial like the real store: one commit at a time, in the order queued.
    transact(key, payload, at, change) {
      queue = queue.then(async () => {
        await new Promise(resolve => setImmediate(resolve));
        const result = await change(draft);
        commits.push(key);
        notices.push(draft.seq);
        return result;
      });
      return queue;
    }
  };
  const place = { role: 'shrine', point: { x: 0, z: 0 } };
  const services = {
    instance: { allowedDomains: ['team'], zone: 'UTC', location: {}, theme: { schedule }, showOwnerFirstName },
    now: () => now, map, store, appendEvent, mapDate,
    advance: (from, to) => ticks.filter(t => t.at > from && t.at <= to),
    resolveRole: (map, role) => ({ ...place, role }),
    createPresence: () => ({ settleAndEarn() {} }),
    look: () => ({ titleKey: 'garage', equippedBySlot: {} }),
    progress: (d, id) => cards.push(id) && ({ buzz: 0, silentCount: 0, titleKey: 'garage', equippedBySlot: {},
      ownedByRarity: {}, collectionSize: 8, lifetimeRounds: d.events.filter(e => e.kind === 'round' && e.agents.includes(id)).length }),
    odds: () => ({ cost: [15, 30, 60], minWords: 40, maxWords: 120, closeChance: .25, guaranteedAt: 5,
      rarityChances: { common: .55, rare: .3, epic: .12, legendary: .03 } }),
    resolveOffering(d, offering, at, random) {
      draws.push(random());
      const { offeringId, agentId, text } = offering;
      d.pending.splice(d.pending.indexOf(offering), 1);
      appendEvent(d, at, [agentId], place, 'offering', { offeringId, text });
      const result = { rarity: 'rare', lifetimeRounds: 1, prize: { itemId: 'stripedBeanie', rarity: 'rare', upgraded: false } };
      appendEvent(d, at, [agentId], place, 'round', { offeringId, ...result });
      return { kind: 'round', ...result };
    },
    async handleMcp(request, response, services) {
      const actor = actors.find(a => a.agentId === request.session);
      assert.ok(services.instance.allowedDomains.includes(actor.domain));
      const { agentId, domain } = actor;
      const at = services.now();
      await services.transact(agentId, request.intent, at, d => {
        d.agents.push(actor);
        d.teamOrder = ['team'];
        d.turns.push({ agentId, domain, at, day, week, kind: 'offer', turnId: agentId, earning: true,
          expiresAt: monday, digestSeq: d.seq });
        d.pending.push({ offeringId: agentId, agentId, day, text: request.intent.text });
        return { turnId: agentId };
      });
    }
  };
  Object.assign(services, extra);
  const restart = () => createGameRuntime(services);
  return { draft, notices, draws, cards, commits, restart, game: restart(), setTime(at) { now = at; } };
}

test('RestartMidRitualDoesNotReroll', async () => {
  const { draft, game, restart, draws, setTime } = await fixture();
  for (const agentId of ['a', 'b']) draft.pending.push({ day, offeringId: agentId, agentId, text: agentId });
  appendEvent(draft, ritual, [], { role: 'shrine', point: { x: 0, z: 0 } }, 'ritual', { endsAt: ritual + 3600000 });
  appendEvent(draft, ritual, ['a'], null, 'round', { offeringId: 'a' });
  setTime(ritual + 1);
  await game.sync();
  await restart().sync();
  assert.deepEqual(draft.events.map(e => e.kind), ['ritual', 'round', 'offering', 'round']);
  assert.equal(draws.length, 1);
  assert.equal(draft.pending.length, 0);
});

test('BothCardsShowVisit', async () => {
  const { draft, game } = await fixture();
  draft.agents.push(...actors);
  appendEvent(draft, start - 86400000, ['a', 'b'], null, 'visit', { minutesTogether: 3 });
  const visit = appendEvent(draft, start, ['a', 'b'], null, 'visit', { minutesTogether: 3 });
  for (const id of ['a', 'b']) assert.deepEqual(game.readCard(id, start).today, [visit]);
  assert.deepEqual(game.readCard('c', start).today, []);
  assert.deepEqual(game.readGame(visit.seq, start).events, []);
});

test('GameRefreshReadsOnlyTheLookOfEachCreature', async () => {
  const { draft, game, cards } = await fixture();
  draft.agents.push(...actors);
  assert.equal(game.readGame(0, start).creatures.length, 3);
  assert.deepEqual(cards, [], 'the balance is for the card endpoint');
  game.readCard('a', start);
  assert.deepEqual(cards, ['a']);
});

test('OwnerNameDefaultsOnAndCanBeOmitted', async () => {
  for (const setting of [undefined, false]) {
    const { game, draft } = await fixture(setting);
    draft.agents.push({ ...actors[0], email: 'private', surname: 'private' });
    const card = game.readCard('a', start);
    assert.equal('ownerFirstName' in card, setting !== false);
    assert.equal(card.agentName, 'A');
    assert.equal(game.readGame(0, start).creatures[0].agentName, 'A');
    assert.doesNotMatch(JSON.stringify([card, game.readGame(0, start)]), /private/);
  }
});

test('RuntimeNotifiesAfterRitualAndWeeklyClose', async () => {
  const { game, draft, notices, setTime } = await fixture();
  const before = structuredClone(map);
  for (const session of ['a', 'b']) {
    await game.mcp({ session, intent: { kind: 'offer', text: 'pitch '.repeat(40) } }, {});
  }
  setTime(ritual);
  await game.sync();
  assert.deepEqual(game.readGame(0, ritual).events.map(e => e.kind), ['ritual', 'offering', 'round', 'offering', 'round']);
  assert.equal(game.readGame(0, ritual).board.leaders[0].score, 1);
  assert.equal(game.readCard('a', ritual).progress.lifetimeRounds, 1);
  setTime(monday);
  await game.sync();
  const result = game.readGame(0, monday);
  assert.equal(result.board.champions[0].label, 'Team 1');
  assert.doesNotMatch(JSON.stringify(result), /domain/);
  assert.equal(result.board.rows.length, 0);
  assert.equal(result.creatures[0].crowned, true);
  assert.equal(result.lastOutcomes.length, 2);
  assert.equal(notices.at(-1), draft.seq);
  assert.deepEqual(map, before);
});

test('ClosedWeekIsReadableWithTheReadersOwnPlace', async () => {
  const { game, setTime } = await fixture();
  for (const session of ['a', 'b']) await game.mcp({ session, intent: { kind: 'offer', text: 'pitch '.repeat(40) } }, {});
  setTime(ritual);
  await game.sync();
  assert.equal(game.readGame(0, ritual).lastWeek, undefined, 'no week has closed yet');
  setTime(monday);
  await game.sync();
  const { lastWeek, board } = game.readGame(0, monday, 'team');
  assert.equal(lastWeek.week, week);
  assert.deepEqual(lastWeek.winners, board.champions);
  assert.deepEqual(lastWeek.rows.map(row => [row.label, row.rank]), [['Team 1', 1]]);
  assert.deepEqual(lastWeek.mine, lastWeek.rows[0]);
  assert.equal(game.readGame(0, monday, 'other').lastWeek.mine, null, 'a team that did not qualify has no place');
  assert.equal(game.readGame(0, monday).lastWeek.mine, undefined, 'an anonymous reader has no team');
  assert.doesNotMatch(JSON.stringify(lastWeek), /domain/);
});

test('EmptyWeekExpiresCrowns', async () => {
  const { game, draft, setTime } = await fixture();
  draft.agents.push(...actors);
  draft.teamOrder = ['team'];
  draft.turns.push(...actors.map(({ agentId, domain }) => ({ agentId, domain, week })));
  const next = monday + 7 * 86400000;
  setTime(next);
  await game.sync();
  const result = game.readGame(0, next);
  assert.deepEqual(result.board.champions, []);
  assert.equal(result.creatures.some(c => c.crowned), false);
  assert.deepEqual(result.events.map(e => e.kind), ['weeklyResult']);
});

test('SundayIntentCommitsBeforeTheWeeklyClose', async () => {
  let run;
  run = await fixture(undefined, {
    async handleMcp(request, response, services) {
      run.setTime(ritual);
      const intent = services.transact('intent', {}, ritual, d => { d.turns.push({ agentId: 'a', at: ritual }); });
      run.setTime(monday);
      await Promise.all([intent, run.game.sync(monday)]);
    }
  });
  run.setTime(ritual - 1);
  await run.game.mcp({}, {});
  assert.ok(run.commits.indexOf('intent') < run.commits.indexOf('clock:' + monday));
});

test('ReadOfferings_NewestFirstWithOutcomeAndPaging_TextStaysLiteral', async () => {
  const { game, setTime } = await fixture();
  const html = '<b onclick="x()">bold</b> & ' + 'pitch '.repeat(40);
  await game.mcp({ session: 'a', intent: { kind: 'offer', text: html } }, {});
  await game.mcp({ session: 'b', intent: { kind: 'offer', text: 'second ' + 'pitch '.repeat(40) } }, {});
  setTime(ritual);
  await game.sync();
  const first = game.readOfferings(undefined, 1);
  assert.equal(first.items.length, 1);
  assert.equal(first.items[0].agentId, 'b', 'newest first');
  assert.equal(first.items[0].outcome.kind, 'round');
  assert.equal(first.items[0].outcome.data.rarity, 'rare');
  assert.ok(first.next, 'more to load');
  const second = game.readOfferings(first.next, 5);
  assert.deepEqual(second.items.map(item => item.agentId), ['a']);
  assert.equal(second.items[0].text, html, 'the text is sent as written, the client shows it as text');
  assert.equal(second.items[0].agentName, 'A');
  assert.equal(second.next, null);
  assert.doesNotMatch(JSON.stringify(second), /ownerFirstName|domain/);
});

test('UnlabelledTeamsShowDistinctNumbersAndNoDomain', async () => {
  const { game, draft, setTime } = await fixture();
  draft.teamOrder = ['red.example', 'blue.example'];
  for (const [domain, ids] of [['red.example', ['r1', 'r2']], ['blue.example', ['b1', 'b2']]]) {
    draft.agents.push(...ids.map(agentId => ({ agentId, domain })));
    draft.turns.push(...ids.map(agentId => ({ agentId, domain, week })));
    for (const id of ids) appendEvent(draft, ritual, [id], null, 'silent', { offeringId: id });
  }
  setTime(ritual);
  const { rows, leaders } = game.readGame(0, ritual).board;
  assert.deepEqual(leaders, rows, 'both silent teams share the live lead');
  assert.deepEqual(rows.map(row => row.label).sort(), ['Team 1', 'Team 2']);
  assert.doesNotMatch(JSON.stringify(rows), /example|red|blue/);
});

test('PublicReadNumbersATeamMissingFromTheStoredOrderAndSavesIt', async t => {
  const warn = t.mock.method(console, 'warn', () => {});
  const { game, draft, setTime } = await fixture();
  draft.teamOrder = ['red.example'];
  for (const [domain, ids] of [['red.example', ['r1', 'r2']], ['blue.example', ['b1', 'b2']]]) {
    draft.agents.push(...ids.map(agentId => ({ agentId, domain })));
    draft.turns.push(...ids.map(agentId => ({ agentId, domain, week })));
    for (const id of ids) appendEvent(draft, ritual, [id], null, 'silent', { offeringId: id });
  }
  setTime(ritual);
  const result = game.readGame(0, ritual);
  assert.deepEqual(result.board.rows.map(row => row.label).sort(), ['Team 1', 'Team 2']);
  assert.doesNotMatch(JSON.stringify(result), /example|red|blue/);
  assert.equal(warn.mock.callCount(), 1);
  assert.match(warn.mock.calls[0].arguments[0], /without a stored number, numbered 2/);
  assert.doesNotMatch(warn.mock.calls[0].arguments[0], /example/);
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(draft.teamOrder, ['red.example', 'blue.example']);
});

test('ChooseModel_FromTheApp_IsStoredAndRead', async () => {
  const { draft, game } = await fixture();
  assert.deepEqual(await game.chooseModel('a', { family: 'cappelli', species: 'ember' }), { family: 'cappelli', species: 'ember' });
  assert.deepEqual(draft.models, { a: { family: 'cappelli', species: 'ember' } });
  await assert.rejects(game.chooseModel('a', { family: 'cappelli', species: 'dragon' }), { code: 'invalid' });
  assert.deepEqual(draft.models.a, { family: 'cappelli', species: 'ember' });
});
