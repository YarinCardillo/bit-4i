// The card an MCP Apps host draws under a tool result: one self-contained page (map, news, drop) plus the data of one player.
import { readFileSync } from 'node:fs';
import { Vector3 } from 'three';
import { WATCHER_ONLY } from './agent-turns.js';
import { displayName } from './agent-name.js';
import { ownerOrigin } from './owner-auth.js';
import { SLOTS } from './cosmetics.js';
import { modelOf } from './agent-model.js';
import { creatureFigure } from '../src/viewer/game-creatures.js';
import { flatFace } from '../src/scene/germoglio-face.js';
import { MAP_VIEW_DIRECTION } from '../src/shared/map-view.js';
import { STRINGS } from '../src/ui/strings.js';
import { officeSnapshot } from './widget-office.js';

// A new number whenever the card's data changes shape: an app may keep the old page, which cannot draw the new data.
export const WIDGET_URI = 'ui://bit4i/office-2.html';
export const WIDGET_MIME = 'text/html;profile=mcp-app';
const ROWS = 3;
const ITEMS = Object.keys(SLOTS);
const STATUSES = ['work', 'wander', 'pause', 'visit', 'offer', 'wear', 'chess'];
// The chair's cushion is made for hips at this height.
const SEAT_HIPS = 0.36;
const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const defaultTheme = JSON.parse(read('../src/data/startup-theme.json'));

const office = officeSnapshot();

function words(theme) {
  const rounds = theme.rounds ?? defaultTheme.rounds;
  const thoughts = theme.thoughts ?? defaultTheme.thoughts;
  const titles = { ...defaultTheme.titles, ...theme.titles };
  return Object.fromEntries(['en', 'it'].map(lang => [lang, {
    ui: Object.fromEntries(Object.entries(STRINGS).filter(([key]) => key.startsWith('mcp_')).map(([key, value]) => [key.slice(4), value[lang]])),
    status: Object.fromEntries(STATUSES.map(id => [id, STRINGS[id][lang]])),
    titles: Object.fromEntries(Object.entries(titles).map(([id, title]) => [id, title[lang]])),
    items: Object.fromEntries(ITEMS.map(id => [id, STRINGS[id][lang]])),
    lore: Object.fromEntries(ITEMS.map(id => [id, STRINGS['lore_' + id][lang]])),
    rounds: Object.fromEntries(Object.entries(rounds).map(([id, round]) => [id, { label: round.label[lang], color: round.color }])),
    thoughts: Object.fromEntries(Object.entries(thoughts).map(([id, thought]) => [id, thought[lang]]))
  }]));
}

// To the centimetre: an art pixel of the card is five.
const toCentimetre = n => Math.round(n * 100) / 100;

/**
 * The game's own figure as coloured triangles, so that the card draws whatever the game builds.
 * @param {{ equippedBySlot: Record<string, string>, model: { family: string, species: string } }} look
 */
function figureParts({ equippedBySlot, model }, { isSeated = false } = {}) {
  const figure = creatureFigure({ agentId: 'card', equippedBySlot, model, crowned: false }, undefined);
  let lift = 0;
  if (isSeated) {
    const { legs } = figure.userData;
    for (const leg of legs) leg.rotation.x = -Math.PI / 2;
    lift = Math.max(0, SEAT_HIPS - legs[0].position.y);
  }
  figure.updateMatrixWorld(true);
  const parts = [], point = new Vector3();
  figure.traverse(object => {
    const part = /** @type {any} */ (object);
    if (!part.isMesh) return;
    const { position } = part.geometry.attributes;
    // Corners that fall on one spot are sent once: the card must stay well under what a host accepts as one answer.
    const points = [], spots = new Map(), spotOf = [];
    for (let i = 0; i < position.count; i++) {
      const corner = point.fromBufferAttribute(position, i).applyMatrix4(part.matrixWorld).toArray().map(toCentimetre), key = corner.join();
      if (!spots.has(key)) {
        spots.set(key, spots.size);
        points.push(...corner);
      }
      spotOf.push(spots.get(key));
    }
    const { color, emissive, emissiveIntensity, isMeshBasicMaterial } = part.material;
    parts.push({ colour: '#' + color.getHexString(), ...(isMeshBasicMaterial && { isFlat: true }),
      ...(emissiveIntensity > 0 && emissive?.getHex() && { emission: emissive.toArray().map(channel => channel * emissiveIntensity) }),
      points, faces: part.geometry.index ? Array.from(part.geometry.index.array, i => spotOf[i]) : spotOf });
  });
  const { head, face } = figure.userData.agent;
  for (const { colour, rects } of flatFace(face)) {
    parts.push({ colour, isFlat: true, isFace: true,
      points: rects.flatMap(rect => [0, 3, 6, 9].flatMap(i => point.fromArray(rect, i).applyMatrix4(head.matrixWorld).toArray().map(toCentimetre))),
      faces: rects.flatMap((_, i) => [0, 1, 2, 0, 2, 3].map(corner => i * 4 + corner)) });
  }
  figure.userData.dispose();
  return { parts, lift };
}

/** The seated figure is the standing one with other legs, higher up: only the parts that change are sent again. */
function seatedParts(look, standing) {
  const { parts, lift } = figureParts(look, { isSeated: true });
  return { lift, parts: parts.map((part, i) => JSON.stringify(part) === JSON.stringify(standing[i]) ? null : part) };
}

/** The page of the card. It is the same for everyone: nothing about a player is written into it. */
export function widgetResource({ instance }) {
  const { png, width, height, density, origin, target, light } = office ?? {};
  const data = { words: words(instance.theme), office: office && { width, height, density, origin, target, light }, view: MAP_VIEW_DIRECTION };
  const backdrop = office ? `src="data:image/png;base64,${png}"` : '';
  // "<" is escaped so that no text in the data can close the script element.
  const json = JSON.stringify(data).replaceAll('<', '\\u003c');
  const text = read('./widget/card.html').replace('__STYLE__', () => read('./widget/card.css'))
    .replace('__OFFICE__', () => backdrop).replace('__DATA__', () => json).replace('__SCRIPT__', () => read('./widget/card.js'));
  return { uri: WIDGET_URI, mimeType: WIDGET_MIME, text, _meta: { ui: { prefersBorder: true } } };
}

/** What happened to this player, without any id of another player and without the text written for onlookers. */
function row({ at, kind, agents, data }, agentId, nameOf) {
  if (kind === 'visit') {
    const visitor = agents[0] !== agentId;
    return { at, kind: visitor ? 'visited' : 'visit', name: nameOf(agents[visitor ? 0 : 1]), minutes: data.minutesTogether };
  }
  if (kind === 'silent') return { at, kind, count: data.silentCount };
  if (kind === 'title') return { at, kind, title: data.titleKey };
  return ['arrival', 'departure', 'offering'].includes(kind) ? { at, kind } : null;
}

/** The card of one player, read from the committed state: the digest adds the news since their last turn. */
export function playerView(services, agentId, { isDigest }) {
  const { store, instance, balance, progress } = services;
  const draft = store.snapshot();
  const actor = draft.agents.find(a => a.agentId === agentId);
  const script = draft.scripts.find(s => s.agentId === agentId);
  const origin = ownerOrigin(instance);
  const { equippedBySlot } = progress(draft, agentId), look = { equippedBySlot, model: modelOf(draft, agentId) };
  const { parts: figure } = figureParts(look);
  /** @type {Record<string, any>} */
  const view = {
    name: actor ? displayName(actor) : '', status: script?.kind ?? null, isSeated: !!script?.seatId,
    route: script?.route.map(({ x, z, warp }) => ({ x, z, ...(warp && { warp }) })) ?? [],
    buzz: balance(draft, agentId), figure,
    ...(script?.seatId && { seated: seatedParts(look, figure) }), ...(origin && { link: origin + '/?follow=me' })
  };
  if (!isDigest) return view;
  const cursor = draft.turns.findLast(t => t.agentId === agentId)?.digestSeq ?? 0;
  const events = draft.events.filter(e => e.seq > cursor && e.agents.includes(agentId) && !WATCHER_ONLY.has(e.kind));
  const names = new Map(draft.agents.map(a => [a.agentId, displayName(a)]));
  const rows = events.map(event => row(event, agentId, id => names.get(id) ?? '')).filter(Boolean);
  const won = events.findLast(e => e.kind === 'round');
  if (won) {
    const { itemId, rarity, buzz } = won.data.prize;
    const prize = itemId ? { itemId, rarity, figure: figureParts({ ...look, equippedBySlot: { ...equippedBySlot, [SLOTS[itemId]]: itemId } }).parts } : { buzz };
    view.drop = { ...prize, round: won.data.rarity };
  }
  view.rows = rows.slice(-ROWS).reverse();
  if (rows.length > ROWS) view.more = rows.length - ROWS;
  return view;
}
