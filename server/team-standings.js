const MAX_SCORERS = 5;
const MIN_TEAM = 2;
const MIN_WINNING_ROUNDS = 1;

/** Give a team its stored number the first time it plays; the number follows creation order and holds no part of the domain. */
export function numberTeam(draft, domain) {
  draft.teamOrder ??= [];
  if (!draft.teamOrder.includes(domain)) draft.teamOrder.push(domain);
}

/** Append every team seen in turns or weekly results that has no stored number, in order of first appearance. Returns how many. */
export function numberMissingTeams(draft) {
  draft.teamOrder ??= [];
  const known = draft.teamOrder.length;
  const domains = [...draft.turns.map(turn => turn.domain),
    ...draft.events.filter(e => e.kind === 'weeklyResult').flatMap(e => e.data.winners.map(row => row.domain))];
  for (const domain of domains) if (!draft.teamOrder.includes(domain)) draft.teamOrder.push(domain);
  return draft.teamOrder.length - known;
}

/** Number the teams of a state saved before numbering, once. Returns true if it changed the draft. */
export function seedTeamOrder(draft) {
  if (draft.teamOrder) return false;
  numberMissingTeams(draft);
  return true;
}

/** The public name of a team: its configured label, else "Team N" from its stored number; never the enrollment domain. */
export function teamLabel(domain, companyNames = {}, teamOrder = []) {
  if (Object.hasOwn(companyNames, domain)) return companyNames[domain];
  const index = teamOrder.indexOf(domain);
  // Callers number missing teams first; reaching this is a programming error, not a data case.
  if (index < 0) throw new Error('A team without a stored number cannot be named');
  return 'Team ' + (index + 1);
}

/** Rank teams by the best five verified owners who had an offering resolved that week. */
export function rankTeams(week, owners, events, companyNames = {}, teamOrder = []) {
  // Agent IDs are assigned per verified email or redeemed invite, independent of OAuth connections.
  const domains = new Map(owners.map(({ agentId, domain }) => [agentId, domain]));
  const rounds = new Map(), teams = new Map();
  for (const event of events) {
    if (event.week !== week || (event.kind !== 'round' && event.kind !== 'silent')) continue;
    const [id] = event.agents;
    const domain = domains.get(id);
    if (!domain) continue;
    if (!teams.has(domain)) teams.set(domain, new Set());
    teams.get(domain).add(id);
    if (event.kind === 'round') rounds.set(id, (rounds.get(id) ?? 0) + 1);
  }
  const rows = [];
  for (const [domain, agents] of teams) {
    if (agents.size < MIN_TEAM) continue;
    const best = [...agents].map(id => rounds.get(id) ?? 0).sort((a, b) => b - a).slice(0, MAX_SCORERS);
    const roundsSum = best.reduce((sum, score) => sum + score, 0);
    rows.push({ domain, label: teamLabel(domain, companyNames, teamOrder), activeCount: agents.size, roundsSum, divisor: best.length, score: roundsSum / best.length, rank: 0 });
  }
  const compare = (a, b) => b.roundsSum * a.divisor - a.roundsSum * b.divisor;
  rows.sort(compare);
  rows.forEach((row, i) => {
    row.rank = i && compare(row, rows[i - 1]) === 0 ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

/** Bind the event writer so a replay reuses even an empty weekly result. */
export function createStandings(appendEvent, companyNames) {
  function closeWeek(draft, closedWeek, at) {
    const saved = draft.events.find(e => e.kind === 'weeklyResult' && e.data.closedWeek === closedWeek);
    if (saved) return saved.data.winners;
    numberMissingTeams(draft);
    const winners = rankTeams(closedWeek, draft.agents, draft.events, companyNames, draft.teamOrder)
      .filter(row => row.rank === 1 && row.roundsSum >= MIN_WINNING_ROUNDS);
    appendEvent(draft, at, [], undefined, 'weeklyResult', { closedWeek, winners });
    return winners;
  }
  return { closeWeek };
}
