import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openGameStore, appendEvent } from '../../server/game-store.js';
import { teamLabel } from '../../server/team-standings.js';
import theme from '../../src/data/startup-theme.json' with { type: 'json' };
import { STRINGS } from '../../src/ui/strings.js';

const at = Date.parse('2026-03-29T22:00Z');
const place = { role: 'gathering', point: { x: 1, z: 2 } };

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), 'game-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const notices = [];
  const open = () => openGameStore({ directory, zone: 'Europe/Paris', checkpoint: at - 1,
    notify: (seq) => notices.push(seq) });
  return { directory, notices, open, store: await open() };
}

test('FailedCommitLeavesNoEvent', async (t) => {
  const { store, directory, notices, open } = await fixture(t);
  const commit = () => store.transact('tick', {}, at, (draft) => {
    draft.checkpoint = at;
    draft.pending.push({ offeringId: 'item', agentId: 'a', day: '2026-03-30', text: 'sample' });
    return appendEvent(draft, at, ['a'], place, 'arrival', { intent: 'work' });
  });
  // Make the final rename fail after the temporary file has been written.
  const path = join(directory, 'game.json');
  const saved = join(directory, 'saved.json');
  await rename(path, saved);
  await mkdir(path);
  await assert.rejects(commit(), { code: 'EISDIR' });
  assert.deepEqual(store.eventsAfter(0), []);
  assert.equal(store.snapshot().checkpoint, at - 1);
  assert.deepEqual(store.snapshot().pending, []);
  assert.deepEqual(notices, []);
  await rm(path, { recursive: true });
  await rename(saved, path);
  assert.deepEqual((await open()).eventsAfter(0), []);
  assert.equal((await commit()).seq, 1);
  assert.deepEqual(notices, [1]);
  assert.equal((await open()).snapshot().checkpoint, at);
});

test('RetryAfterRestartReturnsReceipt', async (t) => {
  const { store, open, notices } = await fixture(t);
  const receipt = await store.transact('a:1', { kind: 'visit', targetId: 'b' }, at, (draft) => {
    appendEvent(draft, at, ['a'], place, 'arrival', { intent: 'visit' });
    return appendEvent(draft, at, ['a', 'b'], place, 'visit', { minutesTogether: 3 });
  });
  const expected = { seq: 2, at, day: '2026-03-30', week: '2026-03-30',
    agents: ['a', 'b'], place, kind: 'visit', data: { minutesTogether: 3 } };
  assert.deepEqual(receipt, expected);
  receipt.data.minutesTogether = 0;
  const restarted = await open();
  const result = await restarted.transact('a:1', { targetId: 'b', kind: 'visit' }, at + 1, assert.fail);
  assert.deepEqual(result, expected);
  await assert.rejects(restarted.transact('a:1', { kind: 'work' }, at, assert.fail), /different payload/);
  assert.deepEqual(restarted.eventsAfter(1), [expected]);
  assert.deepEqual(restarted.eventsAfter(0, 'b'), [expected]);
  assert.deepEqual(restarted.eventsAfter(0, 'a').map((event) => event.seq), [1, 2]);
  assert.deepEqual(notices, [2]);
});

test('ConcurrentRetriesCommitOnceAndRejectedChangesCanRetry', async (t) => {
  const { store, notices } = await fixture(t);
  const change = (draft) => appendEvent(draft, at, ['a'], place, 'departure', { intent: 'work' });
  await assert.rejects(store.transact('retry', {}, at, (draft) => {
    change(draft);
    throw new Error('rejected');
  }), /rejected/);
  const run = (key) => store.transact(key, {}, at, change);
  const results = await Promise.all([run('retry'), run('retry'), run('next')]);
  assert.deepEqual(results.map((result) => result.seq), [1, 1, 2]);
  assert.deepEqual(notices, [1, 2]);
  store.eventsAfter(0)[0].agents.pop();
  assert.deepEqual(store.snapshot().events[0].agents, ['a']);
});

test('ThemeSwapPreservesEventData', async (t) => {
  assert.deepEqual(theme.schedule, { name: 'ritual', time: 'sunset', role: 'shrine',
    durationMinutes: 60, reward: 'resolveOfferings' });
  for (const [key, name] of Object.entries({ common: 'Pre-seed', rare: 'Seed', epic: 'Series A', legendary: 'Unicorn' })) {
    assert.deepEqual(theme.rounds[key].label, { it: name, en: name });
    assert.match(theme.rounds[key].color, /^#[0-9a-f]{6}$/i);
  }
  for (const language of ['it', 'en']) {
    for (const kind of ['arrival', 'departure', 'visit', 'ritual', 'offering', 'silent', 'round', 'title', 'weeklyResult']) {
      assert.ok(theme.templates[kind][language]);
    }
    for (const key of ['garage', 'preSeed', 'seed', 'seriesA', 'seriesB', 'seriesC', 'preIpo']) {
      assert.ok(theme.titles[key][language]);
    }
    for (const kind of ['work', 'wander', 'visit', 'pause', 'offer', 'wear']) {
      assert.ok(theme.thoughts[kind][language]);
      assert.ok(STRINGS[kind][language]);
    }
    assert.ok(theme.props.offering[language]);
  }

  const { store } = await fixture(t);
  const data = { offeringId: 'item', rarity: 'epic', prize: { itemId: 'emberMotes', rarity: 'epic', upgraded: false },
    lifetimeRounds: 1 };
  await store.transact('round:item', {}, at, (draft) => appendEvent(draft, at, ['a'], { role: 'shrine' }, 'round', data));
  const line = (skin) => {
    const [event] = store.eventsAfter(0);
    return skin.templates[event.kind].en.replace('{round}', skin.rounds[event.data.rarity].label.en);
  };
  const alternative = structuredClone(theme);
  alternative.rounds.epic.label.en = 'Orbit';
  alternative.templates.round.en = 'Reached {round}';
  assert.match(line(theme), /Series A/);
  assert.equal(line(alternative), 'Reached Orbit');
  assert.deepEqual(store.eventsAfter(0)[0].data, data);
});

test('RestartBeforeFirstTickRetainsInitialCheckpoint', async (t) => {
  const { directory } = await fixture(t);
  const restarted = await openGameStore({ directory, zone: 'Europe/Paris', checkpoint: at + 1 });
  assert.equal(restarted.snapshot().checkpoint, at - 1);
});

test('SnapshotIsOwnerOnlyUnderTypicalUmask', async (t) => {
  const previous = process.umask(0o022);
  t.after(() => process.umask(previous));
  const { store, directory } = await fixture(t);
  const mode = async () => (await stat(join(directory, 'game.json'))).mode & 0o777;
  assert.equal(await mode(), 0o600);
  await store.transact('tick', {}, at, (draft) => { draft.checkpoint = at; });
  assert.equal(await mode(), 0o600);
});

test('UpgradeTightensAnExistingSnapshotAndIgnoresAStaleTemporaryFile', async (t) => {
  const { store, directory, open } = await fixture(t);
  await store.transact('first', {}, at, (draft) => { draft.checkpoint = at; });
  const path = join(directory, 'game.json');
  await chmod(path, 0o644);
  await writeFile(path + '.tmp', 'old', { mode: 0o644 });
  await chmod(path + '.tmp', 0o644);
  const reopened = await open();
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  await assert.rejects(stat(path + '.tmp'), { code: 'ENOENT' });
  await reopened.transact('second', {}, at, (draft) => { draft.checkpoint = at + 1; });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
});

test('Receipts_OlderThanThirtyDaysArePruned_DisconnectsAfterTheReplayWindow', async (t) => {
  const { store, directory } = await fixture(t);
  const day = 24 * 60 * 60 * 1000;
  const keys = async () => Object.keys(JSON.parse(await (await import('node:fs/promises')).readFile(join(directory, 'game.json'), 'utf8')).receipts);
  await store.transact('old', {}, at, () => 1);
  await store.transact('disconnect:conn', {}, at, () => 0);
  await store.transact('recent', {}, at + 20 * day, () => 2);
  assert.deepEqual(await keys(), ['old', 'recent']);
  await store.transact('new', {}, at + 31 * day, () => 3);
  assert.deepEqual(await keys(), ['recent', 'new']);
});

test('Intent_SameIdTheNextDay_RunsAgainInsteadOfAnsweringYesterdaysResult', async (t) => {
  const { store } = await fixture(t);
  const key = JSON.stringify(['intent', 'a', 'work-1']), minute = 60_000;
  assert.equal(await store.transact(key, {}, at, () => 'first'), 'first');
  assert.equal(await store.transact(key, {}, at + 5 * minute, () => 'retry'), 'first');
  assert.equal(await store.transact(key, {}, at + 24 * 60 * minute, () => 'next day'), 'next day');
  assert.equal(await store.transact(key, {}, at + 24 * 60 * minute + 1, () => 'retry'), 'next day');
});

test('OldStateWithoutTeamOrderIsNumberedOnceAndSaved', async (t) => {
  const { directory, open } = await fixture(t);
  const path = join(directory, 'game.json');
  const old = JSON.parse(await (await import('node:fs/promises')).readFile(path, 'utf8'));
  delete old.draft.teamOrder;
  old.draft.turns.push({ agentId: 'a', domain: 'first.example', week: '2026-03-23' });
  old.draft.events.push({ seq: 1, kind: 'weeklyResult', data: { closedWeek: '2026-03-16', winners: [{ domain: 'only-old.example' }] } });
  await writeFile(path, JSON.stringify(old));
  const reopened = await open();
  const { teamOrder } = reopened.snapshot();
  assert.deepEqual(teamOrder, ['first.example', 'only-old.example']);
  assert.deepEqual(teamOrder.map(domain => teamLabel(domain, {}, teamOrder)), ['Team 1', 'Team 2']);
  assert.deepEqual(JSON.parse(await (await import('node:fs/promises')).readFile(path, 'utf8')).draft.teamOrder, teamOrder);
  await reopened.transact('new-team', {}, at, (draft) => { draft.teamOrder.push('later.example'); });
  assert.deepEqual((await open()).snapshot().teamOrder, [...teamOrder, 'later.example']);
});
