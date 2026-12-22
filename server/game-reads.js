import { randomUUID } from 'node:crypto';
import { defaultNumber, displayName } from './agent-name.js';
import { hasChosenModel, modelOf } from './agent-model.js';
import { numberMissingTeams, rankTeams, teamLabel } from './team-standings.js';
import { streakOf } from './streak.js';
import { balance, dailyCheckIn } from './buzz-ledger.js';
import { publicMatch } from './chess-match.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const OUTCOMES = 5;
const isPresent = (script, now) => !!script && script.startedAt <= now && now < script.expiresAt;

/** Project a single committed snapshot per response. Never send identity records or pending text. */
export function createGameReads({ store, instance, progress, look, odds, mapDate }, nextRitual) {
  const { zone, companyNames } = instance;
  // Public standings carry the configured team label only; the enrollment domain stays inside.
  const publicRow = teamOrder => ({ domain, ...row }) => ({ ...row, label: teamLabel(domain, companyNames, teamOrder) });
  const ownerName = actor => instance.showOwnerFirstName !== false && actor.ownerFirstName ? { ownerFirstName: actor.ownerFirstName } : {};
  const publicEvent = (e, publicRow) => e.kind === 'weeklyResult' ? { ...e, data: { ...e.data, winners: e.data.winners.map(publicRow) } } : e;

  function readCard(agentId, now) {
    const draft = store.snapshot();
    const actor = draft.agents.find(a => a.agentId === agentId);
    if (!actor) return null;
    const { day } = mapDate(now, zone);
    return {
      agentId, agentName: displayName(actor), ...(defaultNumber(actor) && { defaultNumber: defaultNumber(actor) }), isPresent: isPresent(draft.scripts.find(s => s.agentId === agentId), now),
      ...ownerName(actor),
      progress: progress(draft, agentId), streak: streakOf(draft, agentId, day), odds: odds(),
      today: draft.events.filter(e => e.day === day && e.agents.includes(agentId))
    };
  }

  /** `domain` is the reader's own team, when signed in: it adds `lastWeek.mine`. `ownerId` adds `you`. */
  function readGame(afterSeq, now, domain = undefined, ownerId = undefined) {
    const draft = store.snapshot();
    // The snapshot is a copy: number a team missing from the stored order here, and save the same numbers in a transaction.
    if (numberMissingTeams(draft)) {
      console.warn(`team without a stored number, numbered ${draft.teamOrder.length}`);
      store.transact('teams:' + randomUUID(), {}, now, saved => { numberMissingTeams(saved); })
        .catch(() => console.warn('team numbers could not be saved'));
    }
    const { week, day } = mapDate(now, zone);
    const rows = rankTeams(week, draft.agents, draft.events, companyNames, draft.teamOrder);
    const toPublic = publicRow(draft.teamOrder);
    const toPublicOrNull = row => row ? toPublic(row) : null;
    const leaders = rows.filter(row => row.rank === 1);
    const champions = draft.events.findLast(e => e.kind === 'weeklyResult' && e.week === week)?.data.winners ?? [];
    const closed = draft.events.findLast(e => e.kind === 'weeklyResult');
    const closedRows = closed ? rankTeams(closed.data.closedWeek, draft.turns, draft.events, companyNames, draft.teamOrder) : [];
    const lastWeek = closed && {
      week: closed.data.closedWeek, winners: closed.data.winners.map(toPublic), rows: closedRows.map(toPublic),
      ...(domain !== undefined && { mine: toPublicOrNull(closedRows.find(row => row.domain === domain)) })
    };
    const scripts = new Map(draft.scripts.map(script => [script.agentId, script]));
    const creatures = draft.agents.map(agent => {
      const { agentId, domain } = agent, agentName = displayName(agent);
      const { titleKey, equippedBySlot } = look(draft, agentId);
      const script = scripts.get(agentId) ?? null;
      return { agentId, agentName, ...(defaultNumber(agent) && { defaultNumber: defaultNumber(agent) }), ...ownerName(agent), titleKey, equippedBySlot, model: modelOf(draft, agentId), script, isPresent: isPresent(script, now),
        crowned: champions.some(row => row.domain === domain) };
    });
    const checkIn = ownerId && dailyCheckIn(draft, ownerId, day);
    return {
      ...(ownerId && { you: { buzz: balance(draft, ownerId), model: modelOf(draft, ownerId), isModelChosen: hasChosenModel(draft, ownerId), ...(checkIn && { checkIn }) } }),
      seq: draft.seq, events: draft.events.filter(e => e.seq > afterSeq && e.at > now - DAY_MS).map(e => publicEvent(e, toPublic)),
      ...(lastWeek && { lastWeek }),
      board: { week, rows: rows.map(toPublic), leaders: leaders.map(toPublic), champions: champions.map(toPublic) }, odds: odds(), nextRitualAt: nextRitual(now),
      lastOutcomes: draft.events.filter(e => e.kind === 'round' || e.kind === 'silent').slice(-OUTCOMES).reverse(),
      creatures, chess: publicMatch(draft, now)
    };
  }

  /** Offerings newest first, each with its outcome: a page of at most `limit` before the cursor `before` (an event seq). */
  function readOfferings(before, limit) {
    const draft = store.snapshot();
    const outcomes = new Map(draft.events.filter(e => e.kind === 'round' || e.kind === 'silent').map(e => [e.data.offeringId, e]));
    const names = new Map(draft.agents.map(agent => [agent.agentId, displayName(agent)]));
    const all = draft.events.filter(e => e.kind === 'offering' && e.seq < (before ?? Infinity)).reverse();
    const items = all.slice(0, limit).map(({ seq, at, day, agents, data }) => ({
      seq, at, day, agentId: agents[0], agentName: names.get(agents[0]) ?? '', text: data.text, outcome: outcomes.get(data.offeringId) ?? null
    }));
    return { items, next: all.length > limit ? items.at(-1).seq : null };
  }

  return { readCard, readGame, readOfferings };
}
