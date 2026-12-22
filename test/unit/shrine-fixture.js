import { queueOffering, createResolver } from '../../server/shrine.js';

export const actor = { agentId: 'a', agentName: 'A', domain: 'team' };
export const day = '2026-03-02';
export const at = Date.parse(day);
export const place = { role: 'shrine', objectId: 's' };

export function words(count) {
  return '  ' + Array(count).fill('idea').join(' \n\t') + '  ';
}

export function game(buzz = 105) {
  const ledger = buzz ? [
    { key: 'past', agentId: 'a', at: at - 1, day: '2026-03-01', reason: 'past', delta: buzz },
    { key: 'first-offer', agentId: 'a', at: at - 1, day: '2026-03-01', reason: 'offering', delta: 0 }
  ] : [];
  return {
    agents: [actor], scripts: [], turns: [], pending: [], ledger, collections: {},
    events: [], presence: {}, checkpoint: at, seq: 0
  };
}

export function appendEvent(draft, at, agents, place, kind, data) {
  const date = new Date(at);
  const day = date.toISOString().slice(0, 10);
  date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
  const week = date.toISOString().slice(0, 10);
  const event = { seq: ++draft.seq, at, day, week, agents, place, kind, data };
  draft.events.push(event);
  return event;
}

export function resolve(draft, offering, ...draws) {
  const time = Date.parse(offering.day) + 18 * 3600_000;
  if (!draft.events.some(e => e.kind === 'ritual' && e.day === offering.day)) {
    appendEvent(draft, time, [], place, 'ritual', { endsAt: time + 60_000 });
  }
  return createResolver(appendEvent)(draft, offering, time, () => {
    if (!draws.length) throw new Error('Unexpected draw');
    return draws.shift();
  });
}

export function offer(draft, date = day, text = words(40)) {
  return queueOffering(draft, actor, date, text, Date.parse(date));
}
