import { h } from '../ui/dom.js';
import { LANGUAGE, text } from '../ui/strings.js';
import { smooth } from '../shared/elevator.js';
import { itemArt } from './item-art.js';

const SECOND = 1000;
const HOUR = 3600 * SECOND;
// The shrine lights for the ritual even in summer, when the sun is still up: this long around it, fading in and out.
const MINUTE = 60 * SECOND;
const GLOW_AROUND = 15 * MINUTE;
const GLOW_FADE = MINUTE;
// A round is long enough to open the box and read the item's line.
const DURATIONS = { silent: 5, common: 6, rare: 6, epic: 10, legendary: 10 };
const ANSWER_RISE_MS = 200;
const ANSWER_FALL_MS = 600;
const isVerdict = kind => kind === 'silent' || kind === 'round';

/** Immutable presentation times allow a hidden or reconnected viewer to skip expired effects. */
export function ritualTimeline(events) {
  const ritual = events.findLast(event => event.kind === 'ritual');
  if (!ritual) return;
  const stages = [];
  let start = ritual.at, answerAt;
  for (const event of events) {
    if (event.seq <= ritual.seq || event.day !== ritual.day) continue;
    const { kind, data } = event;
    if (kind !== 'offering' && !isVerdict(kind)) continue;
    if (isVerdict(kind)) answerAt ??= start;
    const seconds = kind === 'offering' ? Math.max(8, data.text.trim().split(/\s+/u).length / 3)
      : DURATIONS[data.rarity ?? kind];
    const end = start + seconds * SECOND;
    const opening = kind === 'offering' && !stages.length ? ritual : undefined;
    stages.push({ start, end, event, opening });
    start = end;
  }
  return { at: ritual.at, place: ritual.place, stages, answerAt, end: stages.length ? start : ritual.data.endsAt };
}

/** A single rise and fall of the existing shrine light when it gives its first answer. */
export function shrineAnswer(timeline, now) {
  if (timeline?.answerAt === undefined || !timeline.place?.point || timeline.place.objectId) return 0;
  const age = now - timeline.answerAt;
  const progress = Math.min(age / ANSWER_RISE_MS, (ANSWER_RISE_MS + ANSWER_FALL_MS - age) / ANSWER_FALL_MS);
  return smooth(Math.max(0, progress));
}

/** Pair the player's papers with the shrine's verdicts in the order they were read. */
export function ritualResults(timeline, agentId) {
  if (!timeline || !agentId) return [];
  const events = timeline.stages.map(stage => stage.event).filter(event => event.agents[0] === agentId);
  const verdicts = new Map(events.filter(event => isVerdict(event.kind)).map(event => [event.data.offeringId, event]));
  return events.flatMap(({ kind, data, at }) => {
    const outcome = verdicts.get(data.offeringId);
    return kind === 'offering' && outcome ? [{ text: data.text, at, outcome }] : [];
  });
}

/** How much the ritual lights the shrine at this game time, 0 to 1. The timeline is the ritual that last ran. */
export function shrineGlow(now, nextRitualAt, timeline) {
  const faded = (ms) => Math.max(0, Math.min(1, ms / GLOW_FADE));
  // Until the server moves on to tomorrow's ritual, the one due stays lit.
  const coming = now < nextRitualAt + GLOW_AROUND ? faded(now - (nextRitualAt - GLOW_AROUND)) : 0;
  const ran = timeline && now >= timeline.at ? faded(Math.max(timeline.end, timeline.at + GLOW_AROUND) - now) : 0;
  return Math.max(coming, ran);
}

/** Match a reveal to the map clock, including the last still-burning flame. */
export function ritualState(timeline, now, date) {
  const stage = timeline.stages.find(s => s.start <= now && now < s.end);
  const wins = timeline.stages.filter(s => s.start <= now && s.event.kind === 'round');
  // A Unicorn of this map day outlasts later, lower wins.
  const win = wins.findLast(s => s.event.data.rarity === 'legendary' && s.event.day === date.format(now)) ?? wins.at(-1);
  const rainbow = win?.event.data.rarity === 'legendary';
  const flame = win && (rainbow ? date.format(now) === win.event.day : now < win.event.at + HOUR) ? win.event : null;
  return { stage, flame, rainbow };
}

/** What the round dropped: the box it comes in, then the item with its name and line. */
function drop(itemId, reduced) {
  const name = text(itemId);
  return h('div', { class: 'game-drop' },
    h('div', { class: 'game-drop-art' }, itemArt(itemId, name), !reduced && h('i', { class: 'game-drop-box', 'aria-hidden': 'true' })),
    h('div', { class: 'game-drop-words' }, h('strong', {}, name), h('span', {}, text('lore_' + itemId))));
}

/** Render a single labelled reveal; a round that drops an item opens it in the same card. */
export function reveal(stage, now, theme, line, reduced) {
  const { event, start, opening } = stage;
  const { rarity, prize } = event.data;
  // The item has its own row below: the sentence names the round only.
  const told = prize?.itemId ? { ...event, data: { ...event.data, prize: undefined } } : event;
  const banner = h('div', { class: 'game-reveal', role: 'status', dataset: { kind: event.kind } },
    h('div', { class: 'game-paper' }, opening && h('strong', { class: 'game-ritual-opening' }, line(opening)),
      line(told), prize?.itemId && drop(prize.itemId, reduced)));
  if (rarity) banner.style.color = theme.rounds[rarity].color;
  if (event.kind !== 'round') banner.title = theme.props.offering[LANGUAGE];
  // Negative once the stage has begun, so a viewer who arrives late skips what has already played.
  if (!reduced) banner.style.setProperty('--elapsed', (start - now) + 'ms');
  return banner;
}
