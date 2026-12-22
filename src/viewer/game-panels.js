import { Vector3 } from 'three';
import { h } from '../ui/dom.js';
import { icon } from '../ui/icons.js';
import { openSheet, openSheetKey } from '../ui/sheet.js';
import { toast } from '../ui/toast.js';
import { LANGUAGE, STRINGS, text } from '../ui/strings.js';
import defaultTheme from '../data/startup-theme.json' with { type: 'json' };
import { createGameScene } from './game-scene.js';
import { createViewerClock } from './game-clock.js';
import { presenceName } from './game-presence.js';
import { rosterRows } from './roster.js';
import { offeringRow } from './game-offerings.js';
import { ritualResults, ritualTimeline } from './game-ritual.js';
import { awayNews, streakRow } from './while-away.js';
import { weeklyVerdict, verdictBody, placeLine, keepsClosedWeek } from './weekly-verdict.js';
import { titleAwarded } from './title-award.js';
import { createMyAgent } from './my-agent.js';
import { isUnmetAgent } from './first-arrival.js';
import { createBuzzCounter } from './buzz-counter.js';
import { postcardOf, postcardView } from './postcard.js';
import { modelPicker, takeModelPrompt } from './model-picker.js';
import { guideBody, takeGuide } from './game-guide.js';

const local = entry => entry?.[LANGUAGE];
// An unnamed agent comes with its number: the neutral default is written in the browser's language.
const GAME_SHEET = 'game';
const withName = agent => agent.defaultNumber ? { ...agent, agentName: text('defaultAgent') + ' ' + agent.defaultNumber } : agent;
const number = new Intl.NumberFormat(LANGUAGE, { maximumFractionDigits: 2 });
const percent = n => Math.round(n * 100) + '%';
const teams = rows => rows.map(row => row.label).join(', ') || text('noWinners');
const section = (title, ...children) => h('div', { class: 'game-section' }, h('h3', {}, title), ...children);
const stat = (name, value) => h('div', { class: 'game-stat' }, h('span', {}, name), h('span', {}, value));
/** A disclosure: head is its always-visible part, the children show when it opens. */
const fold = (head, props, ...children) => h('details', { class: 'game-fold', ...props },
  h('summary', {}, head, icon('chevron', 16)), h('div', { class: 'game-section' }, ...children));

/** A titled roster with its count at the right; nothing when nobody is in it. */
function rosterSection(title, rows, ownMark) {
  if (!rows.length) return [];
  return [section(stat(title, number.format(rows.length)), rows.map(({ name, owner, isOwn }) => h('div', { class: 'game-roster-row' },
    presenceName(name === null ? text('you') : isOwn ? name + ' ' + text(ownMark) : name, true),
    owner && h('span', { class: 'list-row-meta' }, owner))))];
}

function oddsPanel(odds, theme) {
  const { cost, minWords, maxWords, closeChance, guaranteedAt, rarityChances } = odds;
  return section(text('odds'),
    stat(text('cost'), cost.map(n => number.format(n)).join(' / ')),
    stat(text('firstOfferingCycle'), [0, ...cost.slice(0, -1)].map(n => number.format(n)).join(' / ')),
    stat(text('words'), number.format(minWords) + '–' + number.format(maxWords)),
    stat(text('chance'), percent(closeChance)),
    h('span', { class: 'row-value' }, text('guarantee').replace('{count}', number.format(guaranteedAt))),
    h('h3', {}, text('rarity')),
    Object.entries(rarityChances).map(([key, n]) => {
      const row = stat(local(theme.rounds[key].label), percent(n));
      row.style.color = theme.rounds[key].color;
      return row;
    }));
}

// Set by the panels each time the game is read: the closed week's verdict stays readable in the board.
let lastWeek;
const lastPlace = () => lastWeek?.mine ? h('span', { class: 'row-value' }, placeLine(lastWeek.mine, lastWeek.rows.length, number.format)) : null;

function standings(board) {
  // With no team yet, one line says why; last week's champions stay if there were any.
  if (!board.rows.length) {
    // The empty ranking keeps its shape: rank numbers and a bar where each name will go.
    const places = h('div', { 'aria-hidden': 'true' }, [1, 2, 3].map(rank =>
      h('div', { class: 'game-rank is-placeholder' }, h('span', { class: 'row-value' }, rank), h('span', { class: 'game-bar' }))));
    return [...(keepsClosedWeek(board, lastWeek) ? [section(text('champions'), teams(board.champions), lastPlace())] : []), h('span', { class: 'row-value' }, text('noTeams')), places];
  }
  return [
    section(text('leaders'), teams(board.leaders)),
    section(text('champions'), teams(board.champions), lastPlace()),
    section(text('scores'), board.rows.map(row =>
      h('div', { class: 'game-rank' }, h('span', { class: 'row-value' }, row.rank),
        h('div', {}, row.label, h('div', { class: 'row-value' }, number.format(row.activeCount), ' ', text('active'))),
        h('span', {}, row.score.toLocaleString(LANGUAGE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })))))
  ];
}

// Cosmetics planned but not droppable yet, shown as cards in the collection.
const COMING_SOON = ['soonShades', 'soonHoodie', 'soonTie', 'soonConfetti'];

function collectionRows(progress, theme) {
  const { ownedByRarity, catalogByRarity, equippedBySlot } = progress;
  const worn = Object.values(equippedBySlot);
  const rows = Object.entries(catalogByRarity).flatMap(([key, ids]) => ids.map(id => {
    const state = worn.includes(id) ? 'worn' : ownedByRarity[key]?.includes(id) ? 'owned' : 'notFound';
    const row = stat(text(id) + ' (' + local(theme.rounds[key].label) + ')', text(state));
    row.classList.add('game-item', 'is-' + state);
    // The rarity tints the name only: a grey value beside it read as disabled.
    if (state !== 'notFound') /** @type {HTMLElement} */ (row.firstChild).style.color = theme.rounds[key].color;
    return row;
  }));
  const soon = COMING_SOON.map(id => h('div', { class: 'game-item is-soon' }, text(id)));
  return [...rows, h('h3', {}, text('comingSoon')), ...soon];
}

/** One swatch per item of the catalogue: its rarity colour once found, a grey shape until then. */
function swatches({ ownedByRarity, catalogByRarity }, theme) {
  return h('span', { class: 'game-swatches', 'aria-hidden': 'true' }, Object.entries(catalogByRarity).flatMap(([key, ids]) => ids.map(id => {
    const isFound = ownedByRarity[key]?.includes(id);
    const swatch = h('span', { class: 'game-swatch' + (isFound ? ' is-found' : '') });
    if (isFound) swatch.style.background = theme.rounds[key].color;
    return swatch;
  })));
}

const COPIED_MS = 1600;
// The sheet that closed takes 200 ms to leave: the guide that follows it waits for the floor.
const GUIDE_AFTER_CLOSE_MS = 400;

/** A button that copies value and says so on itself for a moment. `describedBy` is the id of the text it copies. */
function copyButton(label, value, describedBy = undefined) {
  let timer;
  const button = h('button', { class: 'btn', type: 'button', 'aria-describedby': describedBy, onClick: async () => {
    try { await navigator.clipboard.writeText(value); } catch { toast(text('copyFailed')); return; }
    button.textContent = text('copied');
    clearTimeout(timer);
    timer = setTimeout(() => { button.textContent = label; }, COPIED_MS);
  } }, label);
  return button;
}

/** «Your agent»: the connections, the prompt to give an agent and the MCP address. */
function agentPanel(connections, stamp, openPostcard, model, openLook, openGuide) {
  const url = location.origin + '/mcp';
  const prompt = text('agentPrompt').replace('{url}', url);
  const setup = [
    section(text('suggestedPrompt'), h('p', { class: 'agent-copy-text' }, prompt), copyButton(text('copyPrompt'), prompt)),
    section(text('mcpAddress'), h('code', { class: 'agent-copy-text' }, url), copyButton(text('copyAddress'), url))
  ];
  return [
    section(text('agentStatus'), connections.length
      ? connections.map(({ client, since }) => h('div', { class: 'game-connection' }, client || text('mcpClient'),
        h('div', { class: 'row-value tabular' }, since ? text('connectedSince') + ' ' + stamp.format(since) : text('connected'))))
      : h('span', { class: 'row-value' }, text('notConnected'))),
    model && h('button', { class: 'game-submenu', type: 'button', onClick: openLook },
      stat(text('modelLook'), text('family_' + model.family) + ', ' + text('variant_' + model.species)), icon('chevron', 16)),
    // Once connected the setup is only for a second agent, so it folds away.
    ...(connections.length ? [fold(h('span', { class: 'game-fold-title' }, text('agentSetup')), {}, setup)] : setup),
    openPostcard && h('button', { class: 'btn', type: 'button', onClick: openPostcard }, text('postcard')),
    openGuide && h('button', { class: 'btn', type: 'button', onClick: openGuide }, text('guideGame')),
    h('a', { class: 'btn', href: '/entra' }, text('setupGuide'))
  ].filter(Boolean);
}

function cardBody(card, theme, log, award, counter, collectionFold) {
  const { progress, ownerFirstName, odds } = card;
  const { titleKey, buzz, lifetimeRounds, silentCount, equippedBySlot, ownedByRarity, collectionSize } = progress;
  const count = Object.values(ownedByRarity).flat().length;
  return [
    h('div', { class: 'game-section' },
      ownerFirstName && stat(text('owner'), ownerFirstName),
      h('div', { class: 'game-title' + (award.isFresh ? ' is-awarded' : '') }, stat(text('title'), local(theme.titles[titleKey]))),
      award.isAwarded && h('p', { class: 'game-title-lore' }, text('lore_title_' + titleKey)),
      stat(text('buzz'), counter?.el ?? number.format(buzz)),
      stat(text('rounds'), number.format(lifetimeRounds)), stat(text('silent'), number.format(silentCount) + '/' + odds.guaranteedAt),
      card.streak && streakRow(card.streak),
      stat(text('wearing'), Object.values(equippedBySlot).map(text).join(', ') || text('nothing'))),
    fold(h('span', { class: 'game-fold-title' },
      stat(text('collection'), text('countOf').replace('{count}', number.format(count)).replace('{total}', number.format(collectionSize))),
      swatches(progress, theme)), collectionFold, collectionRows(progress, theme)),
    section(text('today'), log([...card.today].reverse(), card.agentId)), oddsPanel(odds, theme)
  ];
}

// Long enough to read while the map is still settling.
const NOTE_MS = 8000;

/** Runs once the loading screen, which covers the toasts, is gone. */
function afterLoading(run) {
  const screen = document.querySelector('.loading-screen');
  if (!screen) return run();
  const observer = new MutationObserver(() => {
    if (screen.isConnected) return;
    observer.disconnect();
    run();
  });
  observer.observe(screen.parentNode, { childList: true });
}

async function saveModel(model) {
  const response = await fetch('/api/game/model', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(model), signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Model save failed: ' + response.status);
}

async function request(path) {
  const response = await fetch('/api/game' + path, { cache: 'no-store', signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Game read failed: ' + response.status);
  return response;
}

/** One rolling snapshot on connect, change and reconnect. The feed can stay closed while it updates. */
export function installGame(viewer, map, { theme, zone }, { isTv = false, player = undefined, isFramingAgent = false, isEditor = false } = {}) {
  const time = new Intl.DateTimeFormat(LANGUAGE, { timeZone: zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const date = new Intl.DateTimeFormat(LANGUAGE, { timeZone: zone, weekday: 'short', hour: '2-digit', minute: '2-digit' });
  const stamp = new Intl.DateTimeFormat(LANGUAGE, { timeZone: zone, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  const dayLabel = new Intl.DateTimeFormat(LANGUAGE, { timeZone: zone, day: 'numeric', month: 'long' });
  let game, panel, pending, retry;
  // ?follow=me (the "see on the map" link): follow the signed-in player's own agent, or say why not.
  let isFollowRequested = new URLSearchParams(location.search).get('follow') === 'me';
  const clock = createViewerClock();
  const names = new Map();

  // isOwn: the agent is already named above (its offering, its card), so the line does not start with it again.
  function line({ kind, data, agents }, isOwn = false) {
    const round = theme.rounds[data.rarity];
    const amounts = Object.entries(data).filter(([, value]) => typeof value === 'number').map(([key, value]) => [key, number.format(value)]);
    const fields = { ...data, ...Object.fromEntries(amounts), agent: names.get(agents[0]), target: names.get(agents[1]),
      round: local(round?.label), title: local(theme.titles[data.titleKey]), guaranteedAt: game.odds.guaranteedAt };
    const template = isOwn && STRINGS['own_' + kind] || theme.templates[kind] || defaultTheme.templates[kind];
    let value = local(template).replace(/\{(\w+)\}/g, (_, key) => fields[key] ?? '');
    if (kind === 'weeklyResult') value += ' ' + teams(data.winners);
    if (data.prize) {
      const { upgraded, itemId, buzz } = data.prize;
      if (upgraded) value += ' ' + text('upgrade');
      value += ' ' + (itemId ? text(itemId) : '+' + number.format(buzz) + ' ' + text('buzz'));
    }
    return value;
  }

  function log(events, ownerId = undefined) {
    if (!events.length) return h('span', { class: 'row-value' }, text('noEvents'));
    return h('div', { class: 'game-log' }, events.map(event => {
      const { point, objectId } = event.place ?? {};
      const target = point ? new Vector3(point.x, 0, point.z) : viewer.registry.byId.get(objectId)?.position.clone();
      const label = h('span', {}, line(event, !!ownerId && event.agents[0] === ownerId),
        event.kind === 'title' && h('span', { class: 'game-event-lore' }, text('lore_title_' + event.data.titleKey)));
      if (event.kind === 'round') label.style.color = theme.rounds[event.data.rarity].color;
      return h(target ? 'button' : 'div', {
        class: 'game-event', dataset: { seq: event.seq },
        title: target && text('showOnMap'), 'aria-description': target && text('showOnMap'),
        onClick: target && (() => {
          viewer.tour.stopAutoTour();
          viewer.rig.glideTo(null, target, 0.45, viewer.rig.pixelArt.pixelsPerMetre);
          panel?.sheet.close();
        })
      }, h('time', { datetime: new Date(event.at).toISOString() }, time.format(event.at)), label, target && icon('locate', 16));
    }));
  }

  function shrine() {
    return [stat(text('next'), date.format(game.nextRitualAt)), oddsPanel(game.odds, theme),
      section(text('results'), log(game.lastOutcomes))];
  }

  const shrineTip = () => section(local(theme.props.shrine), stat(text('next'), date.format(game.nextRitualAt)));

  async function renderPanel() {
    const active = panel;
    if (!active || !game) return;
    const { key, sheet, id } = active;
    if (key === 'feed') {
      // The roster and the log are separate nodes: a roster-only update must not remove the focused event button.
      if (!active.feed) {
        active.feed = { roster: h('div', { class: 'game-roster' }), log: h('div'), seqs: null };
        sheet.setBody([active.feed.roster, active.feed.log]);
      }
      const players = (game.players ?? []).map(player => ({ ...player, name: withName({ agentName: player.name, defaultNumber: player.defaultNumber }).agentName }));
      const { agents, watching } = rosterRows(game.creatures, players, game.you?.agentId);
      active.feed.roster.replaceChildren(
        ...rosterSection(text('presentAgents'), agents, 'yoursMark'),
        ...rosterSection(text('watching'), watching, 'youMark'));
      // An empty roster must not take a gap above the log.
      active.feed.roster.hidden = !active.feed.roster.childElementCount;
      const seqs = game.events.map(event => event.seq).join();
      if (seqs !== active.feed.seqs) {
        active.feed.seqs = seqs;
        active.feed.log.replaceChildren(log([...game.events].reverse()));
      }
    }
    // Redrawn only when a connection changes: a refresh must not take the focus or the «Copied» word away.
    if (key === 'agent') {
      const connections = game.you?.connections ?? [];
      const model = game.you?.model;
      const seen = JSON.stringify([connections, model]);
      if (seen !== active.agent) {
        active.agent = seen;
        sheet.setBody(agentPanel(connections, stamp, game.you?.hasAgent && (() => open('postcard', text('postcard'))), model, () => open('look', text('modelLook')), canGuide() && openGuide));
      }
    }
    // Built once: the picker shows a choice by itself, and a redraw would take the focus away.
    if (key === 'look' && !active.look) {
      active.look = true;
      const choose = async choice => {
        try {
          await saveModel(choice);
          await refresh();
        } catch (error) {
          console.warn(error);
          toast(text('modelFailed'));
          active.look = undefined;
          renderPanel().catch(failed);
        }
      };
      sheet.setBody([h('button', { class: 'game-back', type: 'button', onClick: () => open('agent', text('yourAgent')) }, icon('chevron', 16), text('yourAgent')),
        modelPicker(game.you.model, choose)]);
    }
    // The first look at the choice: the figure picked for them is on, and Continue keeps whatever is on when it is pressed.
    if (key === 'model' && !active.model) {
      active.model = true;
      let chosen = game.you.model;
      const done = h('button', { class: 'btn is-primary', type: 'button', onClick: async () => {
        try {
          await saveModel(chosen);
          sheet.close();
          refresh();
        } catch (error) {
          console.warn(error);
          toast(text('modelFailed'));
        }
      } }, text('modelDone'));
      sheet.setBody([h('p', { class: 'row-value' }, text('modelHint')), modelPicker(chosen, choice => { chosen = choice; }), done]);
    }
    // Redrawn only when the connection appears or goes: a refresh must not take the focus or the «Copied» word away.
    if (key === 'guide') {
      const seen = String(!!game.you?.connections?.length);
      if (seen !== active.guide) {
        active.guide = seen;
        sheet.setBody(guideBody({ you: game.you, odds: game.odds, format: number.format, copyButton }));
      }
    }
    if (key === 'board') sheet.setBody(standings(game.board));
    if (key === 'away') {
      const { rows, earned, streak } = active.id;
      const readResults = active.readResults && h('button', { type: 'button', class: 'btn', onClick: active.readResults }, text('readRitualReceipt'));
      sheet.setBody([rows.length ? log(rows) : null, readResults, earned > 0 ? stat(text('awayBuzz'), '+' + earned) : null,
        streakRow(streak)].filter(Boolean));
    }
    if (key === 'ritualReceipt' && !active.receipt) {
      active.receipt = true;
      sheet.setBody(h('div', { class: 'game-offerings' }, id.map(item => offeringRow(item, {
        line: outcome => line(outcome, true), stamp: at => stamp.format(at), theme
      }))));
    }
    if (key === 'verdict') sheet.setBody(verdictBody(id, teams, number.format));
    // Built once: a refresh must not redraw the card under the reader's hand or play its settling again.
    if (key === 'postcard' && !active.postcard) {
      active.postcard = true;
      const card = withName(await (await request('/cards/' + encodeURIComponent(game.you.agentId))).json());
      if (panel === active) sheet.setBody(postcardView(postcardOf(card, {
        day: dayLabel.format(clock.now()), titleLabel: local(theme.titles[card.progress.titleKey]),
        describeEvent: event => time.format(event.at) + ' ' + line(event, true) })));
    }
    if (key === 'shrine') sheet.setBody(shrine());
    // Built once: later refreshes must not drop the pages already loaded or the reader's place.
    if (key === 'offerings' && !active.offerings) {
      active.offerings = true;
      const list = h('div', { class: 'game-offerings' }), more = h('button', { class: 'btn', type: 'button', hidden: true }, text('loadMore'));
      let cursor = null;
      const load = async () => {
        const page = await (await request('/offerings' + (cursor ? '?before=' + cursor : ''))).json();
        list.append(...page.items.map(item => offeringRow(item, { line: outcome => line(outcome, true), stamp: at => stamp.format(at), theme })));
        if (!list.children.length) list.append(h('div', { class: 'game-section' }, h('h3', {}, text('noOfferings')), h('p', { class: 'row-value game-empty-why' }, text('noOfferingsWhy'))));
        cursor = page.next;
        more.hidden = !cursor;
      };
      more.addEventListener('click', () => load().catch(failed));
      sheet.setBody([list, more]);
      await load();
    }
    if (key === 'card') {
      const ticket = active.ticket = (active.ticket ?? 0) + 1;
      const card = withName(await (await request('/cards/' + encodeURIComponent(id))).json());
      // Only the newest request may draw: an older answer can carry a presence the newer one already removed.
      if (panel === active && active.ticket === ticket) {
        sheet.el.querySelector('.sheet-title').replaceChildren(presenceName(card.agentName, card.isPresent));
        if (myAgent && game.you?.agentId === id) {
          active.buzz ??= createBuzzCounter();
          active.buzz.update(card.progress.buzz);
        }
        // Decided on the first draw of this card and kept, so a refresh neither loses the line nor replays the motion.
        active.isAwarded ??= titleAwarded(localStorage, id, card.progress.titleKey);
        // A refresh redraws the card: the collection stays as the reader left it.
        const collectionFold = { open: active.isCollectionOpen, onToggle: event => { active.isCollectionOpen = event.target.open; } };
        sheet.setBody(cardBody(card, theme, log, { isAwarded: active.isAwarded, isFresh: active.isAwarded && !active.isDrawn }, active.buzz, collectionFold));
        active.isDrawn = true;
        showCheckIn();
      }
    }
  }

  function failed(error) {
    console.error(error);
    panel?.sheet.setBody(h('span', {}, text('missing')));
    if (panel) {
      panel.look = panel.feed = panel.offerings = panel.agent = panel.postcard = panel.model = undefined;
      panel.receipt = panel.guide = undefined;
    }
    clearTimeout(retry);
    retry = setTimeout(refresh, 5000);
  }

  /** The menu button of the open panel stays marked, on its own pages too; a card or the shrine has none. */
  function markTab() {
    const shown = panel?.key === 'look' ? 'agent' : panel?.key;
    for (const [key, button] of Object.entries(menu)) button.setAttribute('aria-pressed', String(shown === key));
    placePill();
  }

  /** The filled pill sits under the pressed tab; CSS slides it when the tab changes. */
  function placePill() {
    const pressed = Object.values(menu).find(button => button.getAttribute('aria-pressed') === 'true' && !button.hidden);
    // Shown again after being hidden, it has no earlier style to slide from: it appears in place.
    pill.hidden = !pressed;
    if (!pressed) return;
    pill.style.setProperty('--pill-x', `${pressed.offsetLeft}px`);
    pill.style.setProperty('--pill-w', `${pressed.offsetWidth}px`);
  }

  function open(key, title, id = undefined) {
    if (panel?.key === key && panel.id === id) return panel.sheet.close();
    // One sheet key for every game panel, so switching swaps title and body in place instead of closing and reopening.
    const isOtherPanel = panel?.key !== key;
    const done = key === 'guide' && h('button', { class: 'btn is-primary', type: 'button', onClick: () => sheet.close() }, text('guideDone'));
    const sheet = openSheet({ key: GAME_SHEET, title, body: [], footer: done || undefined, onClose: () => { panel = null; markTab(); setTimeout(askGuide, GUIDE_AFTER_CLOSE_MS); } });
    if (isOtherPanel) sheet.el.querySelector('.sheet-body').scrollTop = 0;
    sheet.el.classList.toggle('is-away', key === 'away' || key === 'verdict' || key === 'postcard');
    sheet.el.classList.toggle('is-guide', key === 'guide');
    if (key === 'guide') sheet.el.tabIndex = -1;
    panel = { key, sheet, id };
    markTab();
    renderPanel().catch(failed);
  }

  const scene = createGameScene(viewer, map, {
    theme, zone, line, shrineTip, now: clock.now, player,
    get focusedAgentId() { return panel?.key === 'card' ? panel.id : null; },
    showCard: agent => open('card', agent.agentName, agent.agentId),
    showPlayer: () => open('agent', text('yourAgent')),
    showBoard: () => open('board', text('board')),
    showShrine: () => open('shrine', local(theme.props.shrine))
  });
  const menu = Object.fromEntries([['feed', 'feed'], ['board', 'board'], ['offerings', 'offerings'], ['agent', 'yourAgent']].map(([key, label]) =>
    [key, h('button', { type: 'button', onClick: () => open(key, text(label)) }, text(label))]));
  // Only a signed-in player has an agent to look after.
  menu.agent.hidden = true;
  const pill = h('span', { class: 'game-nav-pill', 'aria-hidden': 'true', hidden: true });
  const controls = h('nav', { class: 'pill game-nav' }, pill, ...Object.values(menu));
  markTab();
  // The pressed tab moves when the bar resizes or the agent tab appears, which on a phone leaves the bar as wide as it was.
  const resizes = new ResizeObserver(placePill);
  for (const el of [controls, menu.agent]) resizes.observe(el);
  const topBar = /** @type {HTMLElement} */ (document.querySelector('.top-bar'));
  topBar.prepend(controls);
  // What hangs under the bar moves down when the editor's pill takes a second row.
  new ResizeObserver(() => document.documentElement.style.setProperty('--top-extra', `${Math.max(0, topBar.offsetHeight - 44)}px`)).observe(topBar);

  // A signed-in player whose agent is not connected yet is pointed at the guide; the server says whether it is.
  const connectBox = h('a', { class: 'btn connect-agent', href: '/entra', hidden: true }, text('connectAgent'));
  document.getElementById('toast-root').append(connectBox);

  // Once a day, for a player with an agent: what happened to it since the last look. Nothing new, no sheet.
  let awayCheck;
  const mapDay = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
  /** Asks once. Every refresh waits for that one answer, so nothing that follows the summary gets ahead of it. */
  async function showAway() {
    if (!game.you?.hasAgent) return;
    awayCheck ??= readAway(game.you.agentId).catch(error => console.warn('away summary', error));
    await awayCheck;
  }

  async function readAway(agentId) {
    const card = await (await request('/cards/' + encodeURIComponent(agentId))).json();
    const news = awayNews(localStorage, { agentId, events: game.events, seq: game.seq, card, day: mapDay.format(clock.now()) });
    if (news) afterLoading(() => { if (!panel) open('away', text('awayTitle'), news); });
  }

  // The committed outcomes arrive together. Let the map finish reading them before delivering one notice.
  let receiptTimer, shownReceipt, followNoteUntil = 0;
  function showRitualReceipt() {
    clearTimeout(receiptTimer);
    const agentId = game?.you?.agentId;
    if (isTv || document.hidden || !agentId) return;
    const timeline = ritualTimeline(game.events);
    const rows = ritualResults(timeline, agentId);
    if (!rows.length) return;
    const delay = Math.max(clock.realDelay(timeline.end), followNoteUntil - performance.now());
    if (delay > 0) {
      receiptTimer = setTimeout(showRitualReceipt, delay);
      return;
    }
    const key = 'bit-4i.ritual.' + agentId;
    const seq = String(rows.at(-1).outcome.seq);
    if (shownReceipt === key + ':' + seq) return;
    shownReceipt = key + ':' + seq;
    try {
      if (localStorage.getItem(key) === seq) return;
      localStorage.setItem(key, seq);
    } catch { /* The notice still works once in this tab when storage is disabled. */ }
    const readResults = () => open('ritualReceipt', text('ritualReceipt'), rows.map(row => ({ ...row, agentName: names.get(agentId) })));
    if (panel?.key === 'away' && rows.every(({ outcome }) => panel.id.rows.some(event => event.seq === outcome.seq))) {
      panel.readResults = readResults;
      renderPanel().catch(failed);
      return;
    }
    toast(text('ritualReceipt'), { ms: NOTE_MS, action: { label: text('readRitualReceipt'), run: readResults } });
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) afterLoading(showRitualReceipt);
  });

  // Once a week, for a signed-in player: who won the week that just closed and where their own team stood.
  function showVerdict() {
    if (!game.you) return;
    const verdict = weeklyVerdict(localStorage, game.lastWeek);
    if (verdict) afterLoading(() => { if (!panel) open('verdict', text('weekTitle'), verdict); });
  }

  // TV mode films by itself.
  const myAgent = isTv ? null : createMyAgent(viewer, {
    getPoint: () => scene.positionOf(game?.you?.agentId) ?? (player?.figure ? player.position : undefined),
    isAway: () => !scene.positionOf(game?.you?.agentId), isFollowRequested, isFramingAgent
  });
  let canShowCheckIn = false, lastCheckIn;
  const sheetVisibility = new MutationObserver(showCheckIn);

  function showCheckIn() {
    sheetVisibility.disconnect();
    const you = game?.you;
    if (!myAgent || !canShowCheckIn || document.hidden || !you?.hasAgent || !you.checkIn) return;
    const { day, buzz } = you.checkIn;
    if (day !== mapDay.format(clock.now())) return;
    const key = 'bit-4i.check-in.' + you.agentId;
    if (lastCheckIn === key + day) return;
    const isOwnCard = panel?.key === 'card' && panel.id === you.agentId;
    const counter = isOwnCard ? panel.buzz : myAgent.buzz;
    if (!counter?.el.getClientRects().length) {
      // The shared sheet state also covers panels outside the game, including View.
      sheetVisibility.observe(document.body, { attributes: true, attributeFilter: ['class'] });
      return;
    }
    try {
      if (localStorage.getItem(key) === day) return;
      localStorage.setItem(key, day);
    } catch { /* The in-memory marker still covers refreshes in this tab. */ }
    lastCheckIn = key + day;
    counter.showCheckIn(buzz);
  }

  // Once per agent and browser: a bubble over the player's agent names it.
  let isMeetingStarted = false;
  function meetOwnAgent() {
    const agentId = game.you?.agentId;
    if (isMeetingStarted || !myAgent || !game.you?.hasAgent) return;
    if (!game.creatures.some(agent => agent.agentId === agentId && agent.script) || !isUnmetAgent(localStorage, agentId)) return;
    isMeetingStarted = true;
    scene.meet(agentId);
  }

  // Once per agent and browser, for an agent nobody gave a look to: the picker opens by itself. Closing it keeps the figure picked for them.
  // With another sheet open, such as the away summary, it waits for a later refresh.
  function askModel() {
    const you = game.you;
    if (!myAgent || !you?.hasAgent || you.isModelChosen !== false) return;
    afterLoading(() => { if (!panel && takeModelPrompt(localStorage, you.agentId)) open('model', text('modelTitle')); });
  }

  // The guide is for a signed-in person looking at the game: not on a TV, not in the editor.
  const canGuide = () => !isTv && !isEditor && !!game?.you;
  function openGuide() {
    // Opened by hand counts too: it must not come back by itself when it closes.
    takeGuide(localStorage, game.you);
    open('guide', text('guide'));
    // It can open unasked: the focus tells a screen reader, and Tab goes on from its first control.
    panel?.sheet.el.focus({ preventScroll: true });
  }
  // Once per account and browser, after what is already on screen: the summary and the look choice come first, and the guide follows their closing.
  function askGuide() {
    if (!canGuide() || panel || openSheetKey()) return;
    afterLoading(() => { if (!panel && !openSheetKey() && takeGuide(localStorage, game.you, { isAutomated: navigator.webdriver })) openGuide(); });
  }

  if (myAgent) {
    afterLoading(() => { canShowCheckIn = true; showCheckIn(); });
    document.addEventListener('visibilitychange', showCheckIn);
  }

  // Coalesce bursts, but always read once more if a commit arrived during a fetch.
  let dirty = false, receiptTurn = 0;
  async function refresh() {
    dirty = true;
    if (pending) return;
    pending = true;
    try {
      while (dirty) {
        dirty = false;
        clearTimeout(retry);
        const response = await request('');
        const serverTime = response.headers.get('X-Game-Time');
        if (serverTime) clock.sync(Number(serverTime), Number(response.headers.get('X-Game-Scale')));
        game = await response.json();
        connectBox.hidden = !game.you || game.you.hasAgent;
        menu.agent.hidden = !game.you;
        game.creatures = game.creatures.map(withName);
        names.clear();
        for (const agent of game.creatures) names.set(agent.agentId, agent.agentName);
        scene.update(game);
        lastWeek = game.lastWeek;
        showVerdict();
        // Behind the loading screen several refreshes queue up: only the newest speaks, after its own away summary.
        const turn = ++receiptTurn;
        showAway().then(() => {
          afterLoading(() => { if (turn === receiptTurn) showRitualReceipt(); });
          askModel();
          askGuide();
        });
        myAgent?.update(!!game.you?.hasAgent, game.you?.buzz);
        meetOwnAgent();
        if (isFollowRequested) {
          isFollowRequested = false;
          if (!game.creatures.some(agent => agent.agentId === game.you?.agentId && agent.script)) {
            const note = text(game.you ? 'followNone' : 'followSignIn');
            afterLoading(() => {
              followNoteUntil = performance.now() + NOTE_MS;
              toast(note, { ms: NOTE_MS });
            });
          }
        }
        await renderPanel();
        showCheckIn();
        const oldest = game.events[0];
        if (oldest) retry = setTimeout(refresh, Math.max(1000, clock.realDelay(oldest.at + 86400000)));
      }
    } catch (error) {
      failed(error);
    } finally {
      pending = false;
    }
  }
  return { refresh, mapChanged: scene.mapChanged, walkers: scene.walkers, chessNow: scene.chessNow, filmed: scene.filmed, names: scene.names, canGuide, openGuide };
}
