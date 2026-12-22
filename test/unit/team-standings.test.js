import test from 'node:test';
import assert from 'node:assert/strict';

const week = '2026-12-07';
const monday = Date.parse('2026-12-14T00:00Z');
const standings = () => import('../../server/team-standings.js');

function team(draft, domain, scores) {
  scores.forEach((score, index) => {
    const agentId = domain + index;
    draft.turns.push({ week, domain, agentId });
    draft.agents.push({ domain, agentId });
    if (!score) draft.events.push({ kind: 'silent', week, agents: [agentId] });
    for (let i = 0; i < score; i++) draft.events.push({ kind: 'round', week, agents: [agentId] });
  });
}

test('OneActiveAgentExcluded', async () => {
  const { rankTeams } = await standings();
  const draft = { agents: [], turns: [], events: [] };
  team(draft, 'solo', [3]);
  assert.deepEqual(rankTeams(week, [...draft.agents, ...draft.agents], draft.events, {}), []);
});

test('TwoAndSixAgentsTie', async () => {
  const { rankTeams } = await standings();
  const draft = { agents: [], turns: [], events: [] };
  team(draft, 'small', [4, 0]);
  team(draft, 'large', [0, 3, 2, 1, 0, 4]);
  team(draft, 'third', [1, 2]);
  const rows = rankTeams(week, draft.agents, draft.events, { small: 'Cloud', large: 'Cloud' }, ['third']);
  assert.deepEqual(rows.map(row => [row.label, row.score, row.rank]), [['Cloud', 2, 1], ['Cloud', 2, 1], ['Team 1', 1.5, 3]]);
  assert.deepEqual(rows.find(r => r.domain === 'large'),
    { domain: 'large', label: 'Cloud', activeCount: 6, roundsSum: 10, divisor: 5, score: 2, rank: 1 });
});

test('AllSilentTeamsRankButMondayClosesWithoutAWinnerOnce', async () => {
  const { createStandings } = await standings();
  const draft = { agents: [], turns: [], events: [], teamOrder: ['a', 'b'] };
  team(draft, 'a', [0, 0]);
  team(draft, 'b', [0, 0]);
  const { closeWeek } = createStandings((d, at, agents, place, kind, data) => d.events.push({ at, agents, place, kind, data }), {});
  assert.equal(closeWeek(draft, week, monday).length, 0);
  assert.equal(closeWeek(draft, week, monday).length, 0);
  assert.equal(draft.events.filter(e => e.kind === 'weeklyResult').length, 1);
  assert.equal(draft.events.at(-1).data.closedWeek, week);
});

test('UnconfiguredTeamLabelNeverShowsTheDomain', async () => {
  const { rankTeams } = await standings();
  const draft = { agents: [], turns: [], events: [] };
  team(draft, 'corp.example', [1, 2]);
  const [row] = rankTeams(week, draft.agents, draft.events, {}, ['corp.example']);
  assert.doesNotMatch(row.label, /corp/);
});

test('OnlyKnownOwnersWithResolvedOfferingsInTheSameWeekQualify', async () => {
  const { rankTeams } = await standings();
  const draft = { agents: [], turns: [], events: [] };
  team(draft, 'team', [1]);
  draft.agents.push({ agentId: 'owner2', domain: 'team' });
  draft.turns.push({ agentId: 'owner2', domain: 'team', week });
  draft.events.push({ kind: 'offering', week, agents: ['owner2'] },
    { kind: 'silent', week: '2026-11-30', agents: ['owner2'] },
    { kind: 'round', week, agents: ['unknown'] });
  assert.deepEqual(rankTeams(week, draft.agents, draft.events, {}, ['team']), []);
  draft.events.push({ kind: 'silent', week, agents: ['owner2'] });
  const [row] = rankTeams(week, draft.agents, draft.events, {}, ['team']);
  assert.deepEqual([row.activeCount, row.score], [2, 0.5]);
});
