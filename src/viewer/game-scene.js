import { Vector3 } from 'three';
import { h } from '../ui/dom.js';
import { LANGUAGE, text } from '../ui/strings.js';
import defaultTheme from '../data/startup-theme.json' with { type: 'json' };
import { waitingCreature } from '../shared/agent-look.js';
import { isCovering } from './agent-cover.js';
import { addProps } from './agent-poses.js';
import { SEAT_LIFT } from '../scene/germoglio.js';
import { createCrowd } from './creature-crowd.js';
import { captureFigurePose } from './figure-space.js';
import { animate, creatureFigure, exitRoute, face, seatMonitor, walk } from './game-creatures.js';
import { BUBBLE_MS, speechNow } from './game-speech.js';
import { chessLabel, chessLine } from './game-chess.js';
import { pickSubject, subjectOf } from './game-film.js';
import { LAWN_TOP } from '../scene/roof-props.js';
import { reveal, ritualState, ritualTimeline, shrineAnswer, shrineGlow } from './game-ritual.js';
import { LIFT_DOOR, arrivalRoute, smooth } from '../shared/elevator.js';
import { buildWalkGrid, findPath, withoutOccupied } from '../shared/walk-grid.js';
import { besideTarget, placeLabels } from '../shared/label-layout.js';
import { MARGIN } from './agent-labels.js';
import { meetAgent } from './first-arrival.js';
import { presenceName, updatePresenceDot } from './game-presence.js';
import { createTwos } from './twos.js';
import { nearestTarget } from '../shared/tap-target.js';

const POSE_HZ = 12; // on twos

const local = entry => entry[LANGUAGE];
// A theme copied from an older default can lack a thought.
const thoughtFor = (theme, kind) => local(theme.thoughts[kind] ?? defaultTheme.thoughts[kind]);
const ARRIVAL_GLIDE_SECONDS = 0.45;
const BOW_MS = 300;
const REPLAN_MS = 500, BLOCKED_EXIT_MS = 2500;
const BOW_RADIANS = 0.23, BOWED_BEANIE_RADIUS = 0.51;
const VISIT_REVEAL_MS = 2400;
// Settlement runs on the minute. Skip older visits caught up after reconnecting.
const LIVE_VISIT_MS = 90_000;
const CUP_HEIGHT = .75;
const VISIT_SUMMARY_HEIGHT = 1.4;
// styles.css lifts the ritual's card this far, clear of the name tag under it.
const REVEAL_LIFT = 22;
const CHESS_LIVE_MS = 120_000; // a match without a move for this long is no longer worth a TV's time
const TAP_REACH = { mouse: 10, touch: 24 }, TAP_MOVE_PX = 8;
const CHESS_LABEL_GAP = 2.9; // metres south and west of the board's centre: under its near corner

/** Attach read-only game figures and hit targets to the viewer's existing frame loop. */
export function createGameScene(viewer, map, ui) {
  const { theme, zone } = ui;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: zone });
  const announcement = h('span'), visitAnnouncement = h('span');
  const status = h('div', { class: 'visually-hidden', role: 'status' }, announcement, ' ', visitAnnouncement);
  const root = h('div', { class: 'game-layer' }, status);
  root.style.setProperty('--visit-reveal', VISIT_REVEAL_MS + 'ms');
  const number = new Intl.NumberFormat(LANGUAGE);
  document.getElementById('overlay-root').append(root);
  const actors = new Map(), bubbles = new Map(), tags = [];
  // The player's creature by the elevator has no script in the snapshot: its name is placed here.
  const playerTag = ui.player && h('div', { class: 'game-name', hidden: true });
  if (playerTag) root.append(playerTag);
  const { elevator, figureSpace } = viewer;
  // Bots already here when the page loads stay where they are: only an arrival or a departure uses the elevator.
  let isLoaded = false;
  let grid, personBlocks; // the map's people, found again after an edit
  let game, timeline, tooltip, shrine, banner, flame, lastStageSeq, lastWin, shrugger, welcome, visit, chessTag;
  let meeting; // { agentId, el } from the request until the owner has seen the bubble and closed it
  let pendingVisits = [];
  const anchor = new Vector3();
  const crowd = createCrowd(viewer.scene, viewer.patchLocalReceiver);
  const twos = createTwos(POSE_HZ);

  function positionTip(x, y) {
    const el = tooltip.el;
    const at = besideTarget({ x, y, width: tooltip.target.offsetWidth }, { width: el.offsetWidth, height: el.offsetHeight }, { width: innerWidth, height: innerHeight });
    el.style.left = at.x + 'px';
    el.style.top = at.y + 'px';
  }

  // A TV shows none of the page's own words over the map (styles.css), so nothing measures or places them.
  const isOnTv = () => document.body.classList.contains('tv');

  function place(el, point, height = 0) {
    if (isOnTv()) return;
    const { visible, x, y } = viewer.toScreen(anchor.set(point.x, height, point.z));
    el.hidden = !visible;
    if (!visible) return;
    const clamped = el === banner || el.classList.contains('game-bubble');
    const margin = clamped ? el.offsetWidth / 2 + 8 : 0;
    const lift = el === banner ? REVEAL_LIFT : 0;
    el.style.left = Math.round(Math.max(margin, Math.min(innerWidth - margin, x))) + 'px';
    el.style.top = Math.round(clamped ? Math.max(el.offsetHeight + lift + 8, y) : y) + 'px';
    if (tooltip?.target === el) positionTip(x, y);
  }

  function hideTip() {
    tooltip?.el.remove();
    tooltip = null;
  }

  function target(label, className, click, content) {
    const el = h('button', { type: 'button', class: 'game-target ' + className, 'aria-label': label,
      onClick: () => { hideTip(); click(); } });
    function show() {
      hideTip();
      tooltip = { target: el, el: h('div', { role: 'tooltip', class: 'game-tip' }, content()) };
      root.append(tooltip.el);
      positionTip(el.offsetLeft, el.offsetTop);
    }
    el.addEventListener('pointerenter', event => { if (event.pointerType === 'mouse') show(); });
    el.addEventListener('focus', () => { if (el.matches(':focus-visible')) show(); });
    el.addEventListener('blur', hideTip);
    el.addEventListener('pointerleave', hideTip);
    root.append(el);
    return el;
  }

  function removeActor(id) {
    const actor = actors.get(id);
    elevator?.cancel(actor.figure);
    crowd.remove(actor.figure);
    figureSpace.remove(actor.figure);
    actor.figure.removeFromParent();
    actor.figure.userData.dispose();
    if (tooltip?.target === actor.button) hideTip();
    actor.button.remove();
    actor.nameTag.remove();
    bubbles.get(id)?.remove();
    bubbles.delete(id);
    actors.delete(id);
    if (meeting?.agentId === id) meeting.el?.remove();
    showWaiting();
  }

  // The player's creature takes its place by the elevator only once their agent's figure is gone: never two of it.
  function showWaiting() {
    ui.player?.show(actors.has(game.you?.agentId) ? null : waitingCreature(game));
  }

  // The bubble fades where it stands; one that was never shown is only forgotten.
  function endMeeting() {
    const { agentId, el } = meeting;
    meetAgent(localStorage, agentId);
    meeting = null;
    announcement.textContent = '';
    if (!el) return;
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 200);
  }

  function meetingBubble(open) {
    if (meeting.el?.isConnected) return meeting.el;
    // A sheet that opens by itself (the week's verdict) would cover it, and the tap that closes it would dismiss it.
    if (document.querySelector('.loading-screen') || document.body.classList.contains('has-sheet')) return;
    const { agentId } = meeting;
    const words = text('meetAgent').replace('{name}', actors.get(agentId).agentName);
    meeting.el ??= h('button', { type: 'button', class: 'game-bubble game-meet', onClick: () => { if (meeting) endMeeting(); open(); } },
      h('span', {}, words), h('span', { class: 'row-value' }, text('meetAgentHint')));
    meetAgent(localStorage, agentId);
    announcement.textContent = words;
    return meeting.el;
  }
  // Any tap or Escape closes a bubble on screen; a tap on the bubble itself also opens the card (its click).
  document.addEventListener('pointerdown', event => { if (meeting?.el?.isConnected && !meeting.el.contains(event.target)) endMeeting(); }, true);
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && meeting?.el?.isConnected) endMeeting(); });

  // A bot that appears after the load comes up through B1: its walk starts when the ride ends, from the cabin.
  function arriveByLift(agentId, figure, script) {
    const route = elevator && !motion.matches && arrivalRoute(map, script.route[0]);
    if (!route) return null;
    figure.position.set(LIFT_DOOR.x, 0, LIFT_DOOR.z); // unseen until the cabin is up, but the camera may already look for it
    elevator.ride({ kind: 'bot', direction: 'up', figure, onDone() {
      const actor = actors.get(agentId);
      if (actor?.figure !== figure) return;
      actor.isRiding = false;
      actor.script = { ...actor.script, startedAt: ui.now() };
    } });
    return { script: { ...script, route: [...route, ...script.route.slice(1)] }, isRiding: true };
  }

  // At the doors of B1 a leaving bot rides down, then goes.
  function descend(id) {
    const actor = actors.get(id);
    actor.isRiding = true;
    elevator.ride({ kind: 'bot', direction: 'down', figure: actor.figure, onDone: () => actors.get(id)?.figure === actor.figure && removeActor(id) });
  }

  function updateActors() {
    const monitors = new Set();
    const groups = new Map();
    for (const agent of game.creatures) {
      const { script, agentId, agentName } = agent;
      if (!script) {
        const previous = actors.get(agentId);
        if (!previous || previous.exiting) continue;
        previous.isPresent = false;
        if (tooltip?.target === previous.button) updatePresenceDot(tooltip.el.querySelector('.game-presence-dot'), false);
        const departure = game.events.findLast(e => e.kind === 'departure' && e.agents.includes(agentId));
        const exit = previous.isRiding ? null : exitRoute(map, previous.figure, departure, { byLift: Boolean(elevator) && !motion.matches });
        if (!exit) removeActor(agentId);
        else Object.assign(previous, { exiting: true, script: exit });
        continue;
      }
      // An unchanged creature keeps its figure and control, so focus and an open tooltip survive a refresh.
      const look = JSON.stringify([agentName, agent.titleKey, agent.equippedBySlot, agent.model, agent.crowned, script.kind, script.startedAt]);
      const previous = actors.get(agentId);
      const isSame = previous?.look === look && !previous.exiting;
      let { figure, button, shape, nameTag } = isSame ? previous : {};
      // The same script keeps its walk, with the ride in front of it if it came up by the lift.
      let { script: walking, isRiding } = isSame ? previous : { script: { ...script }, isRiding: false };
      if (!figure) {
        if (previous) removeActor(agentId);
        figure = creatureFigure(agent);
        shape = captureFigurePose(figure)();
        // The beanie leans forward with the welcome bow.
        if (agent.equippedBySlot.head === 'stripedBeanie') shape[0].radius = Math.max(shape[0].radius, BOWED_BEANIE_RADIUS);
        viewer.scene.add(figure); // the rig stays in the scene; its meshes are hidden and drawn by the crowd
        crowd.add(figure);
        // After the crowd took the figure's own parts: a prop is drawn by itself, only while a moment uses it.
        figure.userData.props = addProps(figure.userData.agent);
        nameTag = h('div', { class: 'game-name' }, agentName);
        nameTag.style.setProperty('--agent', figure.userData.color);
        root.append(nameTag);
        button = target(agentName, 'game-agent', () => { if (meeting?.agentId === agentId) endMeeting(); ui.showCard(agent); }, () => [
          h('strong', {}, presenceName(agentName, actors.get(agentId)?.isPresent)),
          statLine(local(theme.titles[agent.titleKey]), text(script.kind)),
          h('span', {}, thoughtFor(theme, script.kind))
        ]);
        if (isLoaded && !previous) ({ script: walking, isRiding } = arriveByLift(agentId, figure, script) ?? { script: { ...script }, isRiding: false });
      }
      const end = walking.route.at(-1);
      const key = end.x + ',' + end.z;
      if (!groups.has(key)) groups.set(key, []);
      const group = groups.get(key);
      actors.set(agentId, { agentName, figure, button, nameTag, nameSize: isSame ? previous.nameSize : undefined, shape, script: walking, isRiding, group, index: group.length, look, isPresent: agent.isPresent, intentStartedAt: script.startedAt,
        lastFrame: isSame ? previous.lastFrame : undefined, blockedAt: isSame ? previous.blockedAt : undefined,
        retryAt: isSame ? previous.retryAt : undefined });
      if (tooltip?.target === button) updatePresenceDot(tooltip.el.querySelector('.game-presence-dot'), agent.isPresent);
      group.push(agentId);
      const monitor = script.seatId && seatMonitor(viewer.registry, script.seatId);
      if (monitor) monitors.add(monitor);
    }
    if (viewer.roomLights) viewer.roomLights.setAgents(actors, monitors);
    else viewer.registry.setScreensOn(viewer.screensOn, monitors);
  }

  function statLine(name, value) {
    return h('div', { class: 'game-stat' }, name, h('span', { class: 'row-value' }, value));
  }

  function frameWelcome(spot) {
    if (viewer.rig.isFollowing) return;
    viewer.tour.stopAutoTour();
    viewer.rig.glideTo(null, new Vector3(spot.x, 0, spot.z), ARRIVAL_GLIDE_SECONDS);
  }

  function startWelcome(agentId, { agentName, figure, isRiding, script }) {
    const spot = isRiding ? LIFT_DOOR : motion.matches ? script.route.at(-1) : script.route[0];
    frameWelcome(spot);
    const bubble = h('div', { class: 'game-bubble game-arrival' },
      h('strong', {}, agentName), ' ', text('arrivalGreeting'));
    welcome = { agentId, bubble, rider: isRiding ? figure : null, startsAt: null, bow: null, hasSpoken: false };
  }

  function endWelcome() {
    if (welcome.bow) welcome.bow.rotation.x = 0;
    welcome.bubble.remove();
    announcement.textContent = '';
    welcome = null;
  }

  function welcomeBubble(figure) {
    const { position } = figure;
    const now = performance.now();
    if (welcome.startsAt === null) {
      // The lift has released the figure; wait for its first step past the doors.
      if (!motion.matches && welcome.rider === figure && position.x === LIFT_DOOR.x && position.z < LIFT_DOOR.z) return;
      if (document.querySelector('.loading-screen')) return;
      if (welcome.hasSpoken || (welcome.rider && welcome.rider !== figure)) frameWelcome(position);
      welcome.startsAt = now;
      if (!motion.matches) welcome.bow = figure.userData.head;
      root.append(welcome.bubble);
      announcement.textContent = welcome.bubble.textContent;
    }
    const age = now - welcome.startsAt;
    if (age >= BUBBLE_MS) return endWelcome();
    if (welcome.bow) {
      const progress = motion.matches ? 1 : Math.min(1, age / BOW_MS);
      welcome.bow.rotation.x = BOW_RADIANS * smooth(1 - Math.abs(2 * progress - 1));
      if (progress === 1) welcome.bow = null;
    }
    return welcome.bubble;
  }

  let chairHeadings; // chair id -> the way its sitter faces, towards the desk
  function headingOfChair(id) {
    chairHeadings ??= new Map(map.zones.flatMap(({ blocks }) => blocks).filter(({ kind }) => kind === 'chair')
      .map(({ id: chairId, rot = 0 }) => [chairId, rot * Math.PI / 180]));
    return chairHeadings.get(id);
  }

  function locateVisit(event, visitors) {
    const [visitorId, hostId] = event.agents;
    const visitor = actors.get(visitorId), host = actors.get(hostId);
    if (visitor?.isPresent && host?.isPresent && visitor.script.targetId === hostId && host.script.seatId
      && visitor.intentStartedAt <= event.at && host.intentStartedAt <= event.at) {
      if (host.isRiding || !visitors.some(({ agentId }) => agentId === visitorId)) return;
      const figures = [visitor.figure, host.figure];
      const [a, b] = figures.map(figure => figure.position);
      return { figures, point: { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, height: CUP_HEIGHT };
    }
    // A turn can post the reward and move one of its participants in the same snapshot.
    if (event.place?.point) return { point: event.place.point, height: VISIT_SUMMARY_HEIGHT };
  }

  function startVisit(event, { point, height, figures = undefined }, startedAt) {
    const heading = ui.line(event);
    const amounts = event.agents.flatMap((id, index) => {
      const buzz = event.data.buzz[index];
      const name = game.creatures.find(agent => agent.agentId === id)?.agentName;
      return buzz > 0 ? [{ index, name, label: '+' + number.format(buzz) + ' ' + text('buzz') }] : [];
    });
    const details = amounts.map(({ name, label }) => [name, label].filter(Boolean).join(' '));
    const center = figures
      ? h('div', { class: 'game-visit-cups', 'aria-hidden': 'true' }, h('span'), h('span'))
      : h('div', { class: 'game-bubble game-visit-summary', 'aria-hidden': 'true' },
        h('div', {}, heading), details.map(words => h('div', {}, words)));
    const rewards = figures ? amounts.map(({ index, label }) => {
      const figure = figures[index];
      return { figure, point: figure.position.clone(), height: figure.userData.speechHeight,
        el: h('div', { class: 'game-bubble game-visit-buzz', 'aria-hidden': 'true' }, label) };
    }) : [];
    visit = { center, point, height, rewards, endsAt: startedAt + VISIT_REVEAL_MS };
    root.append(center, ...rewards.map(({ el }) => el));
    visitAnnouncement.textContent = [heading, ...details].join('. ');
  }

  function showVisit(now, visitors, speakers) {
    const realNow = performance.now();
    if (visit && realNow >= visit.endsAt) {
      visit.center.remove();
      for (const { el } of visit.rewards) el.remove();
      visitAnnouncement.textContent = '';
      visit = null;
    }
    if (!visit && pendingVisits.length && !document.querySelector('.loading-screen')) {
      pendingVisits = pendingVisits.filter(event => now - event.at <= LIVE_VISIT_MS);
      for (const [index, event] of pendingVisits.entries()) {
        const location = locateVisit(event, visitors);
        if (!location) continue;
        const { point, height } = location;
        if (!viewer.toScreen(anchor.set(point.x, height, point.z), 0).visible) continue;
        pendingVisits.splice(index, 1);
        startVisit(event, location, realNow);
        break;
      }
    }
    if (!visit) return;
    place(visit.center, visit.point, visit.height);
    for (const { point, height, el } of visit.rewards) {
      place(el, point, height);
      for (const speaker of speakers) {
        const a = el.getBoundingClientRect(), b = speaker.getBoundingClientRect();
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
          el.style.top = Math.max(el.offsetHeight + 18, el.offsetTop - (a.bottom - b.top + 4)) + 'px';
        }
      }
    }
    const [first, second] = visit.rewards.map(({ el }) => el);
    if (second && !first.hidden && !second.hidden) {
      const a = first.getBoundingClientRect(), b = second.getBoundingClientRect();
      if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) {
        const [upper, lower] = a.top <= b.top ? [first, second] : [second, first];
        const clearance = upper.offsetHeight + 4;
        const top = Math.max(upper.offsetHeight + 18, Math.min(upper.offsetTop, lower.offsetTop - clearance));
        upper.style.top = top + 'px';
        lower.style.top = Math.max(lower.offsetTop, top + clearance) + 'px';
      }
    }
  }

  function updateTags() {
    for (const tag of tags) tag.el.remove();
    tags.length = 0;
    for (const { blocks } of map.zones) {
      for (const { role, pos, id } of blocks) {
        if (role !== 'shrine' && role !== 'board') continue;
        const block = viewer.registry.byId.get(id);
        const point = { x: pos[0], z: pos[2] };
        const height = pos[1] + (block?.userData.localSize.y ?? 1);
        let el;
        if (role === 'shrine') {
          el = target(local(theme.props.shrine), 'game-shrine', ui.showShrine, ui.shrineTip);
        } else {
          const leaders = game.board.leaders.map(r => r.label).join(', ');
          el = target(text('board'), 'game-board', ui.showBoard, () => [
            h('span', { class: 'meta-line' }, text('leaders')), h('strong', {}, leaders || text('noTeams'))]);
          el.append(h('span', {}, leaders || text('board')));
        }
        tags.push({ point, height, el });
      }
    }
  }

  function ritual(now) {
    const { stage, flame: win, rainbow } = ritualState(timeline, now, date);
    const { point, objectId } = timeline.place;
    if (stage?.event.seq !== lastStageSeq) {
      banner?.remove();
      banner = stage && reveal(stage, now, theme, ui.line, motion.matches);
      if (banner) root.append(banner);
      lastStageSeq = stage?.event.seq;
    }
    if (!objectId && now < timeline.end && !shrine) {
      shrine = target(local(theme.props.shrine), 'game-shrine temporary', ui.showShrine, ui.shrineTip);
    } else if (shrine && now >= timeline.end) {
      if (tooltip?.target === shrine) hideTip();
      shrine.remove();
      shrine = null;
    }
    if (win !== lastWin) {
      flame?.remove();
      flame = null;
      if (win) {
        flame = h('div', { class: 'game-flame', title: local(theme.props.flame) });
        flame.classList.toggle('rainbow', rainbow);
        flame.style.color = actors.get(win.agents[0])?.figure.userData.color ?? theme.rounds[win.data.rarity].color;
        root.append(flame);
      }
      lastWin = win;
    }
    if (shrine) place(shrine, point, .5);
    if (flame) place(flame, point, 1);
    // The card is said over its agent like a speech line.
    const speaker = stage ? actors.get(stage.event.agents[0]) : undefined;
    const isSpoken = Boolean(speaker?.figure.visible && !speaker.isRiding);
    if (banner) place(banner, isSpoken ? speaker.figure.position : point, isSpoken ? speaker.figure.userData.speechHeight : 1.4);
    if (stage?.event.kind === 'silent' && !motion.matches) {
      const actor = actors.get(stage.event.agents[0]);
      const lift = .2 * Math.sin(Math.PI * Math.min(1, (now - stage.start) / 1000));
      for (const arm of actor?.figure.userData.arms ?? []) arm.rotation.x = -4 * lift;
      shrugger = actor;
    }
  }

  // At this camera angle a nearby figure can hide another without touching it.
  function markCovered() {
    // Among the scene's own children: with no cleaner on the map a search by name walks every object, on every frame.
    const cleaner = viewer.scene.children.find(({ name }) => name === 'cleaner');
    personBlocks ??= viewer.registry.blocks.filter(block => block.userData.kind === 'person');
    const people = personBlocks.filter(block => block.visible && block.userData.isShown).map(block => block.position);
    if (cleaner?.visible) people.push(cleaner.position);
    for (const { figure } of actors.values()) figure.userData.isCovered = people.some(person => isCovering(person, figure.position, viewer.rig.camera));
  }

  function detour(actor, now) {
    const { figure, shape: [body], script } = actor;
    if (script.byLift || script.route.some(point => point.warp) || now < (actor.retryAt ?? 0)) return;
    // Blocked for long, it asks less and less often: a search costs a slow TV a whole frame.
    actor.retryAt = now + Math.max(REPLAN_MS, now - actor.blockedAt);
    const floor = withoutOccupied(grid ??= buildWalkGrid(map), figureSpace.occupied(figure, body.top), body.radius);
    const end = script.route.at(-1), host = actors.get(script.targetId);
    let goal = end;
    if (host?.figure.visible) {
      const centre = host.figure.position;
      const dx = end.x - centre.x, dz = end.z - centre.z;
      const gap = Math.hypot(dx, dz), reach = body.radius + host.shape[0].radius + 2 * floor.cell;
      if (gap < reach) {
        const heading = gap ? Math.atan2(dx, dz) : Math.atan2(figure.position.x - centre.x, figure.position.z - centre.z);
        goal = { x: centre.x + Math.sin(heading) * reach, z: centre.z + Math.cos(heading) * reach };
      }
    }
    const route = findPath(floor, figure.position, goal), stop = route?.at(-1);
    // A snapped goal might still be on the wrong side of an occupied doorway or a host.
    if (!stop || stop.x !== goal.x || stop.z !== goal.z) return;
    const start = figure.visible ? [{ x: figure.position.x, z: figure.position.z }] : [];
    actor.script = { ...script, route: [...start, ...route], startedAt: now };
  }

  // Every creature shows its name over its head, the nearest first, kept apart from each other and from the bubbles.
  function placeNames(speakers) {
    if (isOnTv()) return;
    const boxes = [];
    const headOf = ({ position, userData }) => viewer.toScreen(anchor.set(position.x, position.y + userData.speechHeight, position.z), 0);
    for (const actor of actors.values()) {
      const { figure, nameTag, isRiding } = actor;
      const at = headOf(figure);
      nameTag.hidden = isRiding || !figure.visible || !at.visible;
      if (nameTag.hidden) continue;
      actor.nameSize ??= { width: nameTag.offsetWidth, height: nameTag.offsetHeight };
      boxes.push({ nameTag, at, ...actor.nameSize });
    }
    if (playerTag) {
      const { figure, position } = ui.player;
      const name = game.creatures.find(({ agentId }) => agentId === game.you?.agentId)?.agentName ?? (game.you?.agent?.name || game.you?.ownerFirstName);
      const at = figure && headOf({ position, userData: figure.userData });
      playerTag.hidden = !name || !at?.visible;
      if (!playerTag.hidden) {
        playerTag.style.setProperty('--agent', figure.userData.color);
        if (playerTag.textContent !== name) playerTag.textContent = name;
        boxes.push({ nameTag: playerTag, at, width: playerTag.offsetWidth, height: playerTag.offsetHeight });
      }
    }
    boxes.sort((a, b) => b.at.y - a.at.y);
    const fixed = speakers.filter(bubble => !bubble.hidden).map(bubble => {
      const { left, top, width, height } = bubble.getBoundingClientRect();
      return { x: left, y: top, width, height };
    });
    const wanted = boxes.map(({ at, width, height }) => ({ x: at.x - width / 2, y: at.y - height, width, height }));
    const places = placeLabels(wanted, { left: MARGIN.side, top: MARGIN.top, right: innerWidth - MARGIN.side, bottom: innerHeight - MARGIN.bottom }, fixed);
    boxes.forEach(({ nameTag }, i) => {
      const place = places[i];
      nameTag.style.visibility = place ? '' : 'hidden';
      if (place) nameTag.style.transform = `translate(${Math.round(place.x)}px, ${Math.round(place.y)}px)`;
    });
  }

  /** The screen box of a figure on the map, from its feet to over its head. */
  function boxOf({ position, userData }) {
    const { x, y: bottom } = viewer.toScreen(anchor.set(position.x, position.y, position.z), 0);
    const { y: top } = viewer.toScreen(anchor.set(position.x, position.y + userData.speechHeight, position.z), 0);
    const half = (bottom - top) / 2;
    return { left: x - half, right: x + half, top, bottom };
  }

  /** The creature a press at this point of the map is for: the one whose name is there, or the nearest, since a small one is easy to miss. */
  function creatureAt({ clientX, clientY, pointerType }) {
    // An editor's press edits the map or leaves a comment there.
    if (!game || isOnTv() || !viewer.rig.isPlainDragPanning || document.body.classList.contains('is-commenting')) return;
    const drawn = [];
    for (const { figure, button, nameTag } of actors.values()) if (!button.hidden) drawn.push({ box: boxOf(figure), nameTag, button, open: () => button.click() });
    const { figure, position } = ui.player ?? {};
    if (figure) drawn.push({ box: boxOf({ position, userData: figure.userData }), nameTag: playerTag, button: null, open: ui.showPlayer });
    const named = drawn.filter(({ nameTag }) => !nameTag.hidden && nameTag.style.visibility !== 'hidden')
      .map(one => ({ ...one, box: one.nameTag.getBoundingClientRect() }));
    // Names are drawn over the figures.
    return nearestTarget(named, clientX, clientY, 0) ?? nearestTarget([...drawn, ...named], clientX, clientY, TAP_REACH[pointerType] ?? TAP_REACH.touch);
  }

  // The canvas takes the presses for the creatures (styles.css): a button over it would swallow the drags and pinches that start on one.
  const canvas = viewer.rig.renderer.domElement;
  let press, hovered = null;
  function hover(button) {
    if (button === hovered) return;
    hovered?.dispatchEvent(new PointerEvent('pointerleave'));
    hovered = button;
    hovered?.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
  }
  canvas.addEventListener('pointerdown', event => { press = event.isPrimary && event.button === 0 ? event : null; });
  canvas.addEventListener('pointermove', event => {
    if (press && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) > TAP_MOVE_PX) press = null;
    if (event.pointerType !== 'mouse' || event.buttons) return;
    const creature = creatureAt(event);
    document.body.classList.toggle('is-over-agent', Boolean(creature));
    hover(creature?.button ?? null);
  });
  canvas.addEventListener('pointerleave', () => hover(null));
  canvas.addEventListener('click', () => {
    if (press) creatureAt(press)?.open();
    press = null;
  });

  function frame() {
    if (!game || document.hidden) return;
    const now = ui.now();
    const visitors = [];
    const speech = isOnTv() ? new Map() : speechNow(game.events, now, game.chess);
    const speakers = [];
    const posedAt = twos.advance(now / 1000);
    if (welcome && !actors.get(welcome.agentId)?.isPresent) endWelcome();
    for (const [id, actor] of actors) {
      const { figure, button, nameTag, shape, script, exiting, group, index, isRiding } = actor;
      const dt = now - (actor.lastFrame ?? now);
      actor.lastFrame = now;
      // A ride moves its own figure, and hides it while the shaft is taken.
      if (isRiding) {
        if (figure.visible) figureSpace.place(figure, shape);
        if (figure.visible) place(button, figure.position, .55);
        else button.hidden = true;
        nameTag.hidden = true;
        continue;
      }
      // On a slow frame the cabin can open before the camera settles. Keep the first step in view.
      if (welcome?.rider === figure && welcome.startsAt === null && viewer.rig.isGliding && !viewer.rig.isFollowing) script.startedAt = now;
      const arrived = walk(figure, script, now, motion.matches);
      actor.isWalking = !arrived;
      // What the figure is doing is what the game already knows: it works at its desk, takes a reward, or is away.
      const activity = arrived && visit?.rewards.some(reward => reward.figure === figure) ? 'reward'
        : arrived && !actor.isPresent ? 'sink' : arrived && script.kind === 'work' ? 'code' : undefined;
      // At the end of a seated route the figure sits on its chair, facing the desk.
      const heading = arrived && !exiting && !['reward', 'sink'].includes(activity) && script.seatId ? headingOfChair(script.seatId) : undefined;
      const isSeated = heading !== undefined;
      if (isSeated) {
        figure.position.y = SEAT_LIFT;
        figure.rotation.y = heading;
      }
      if (posedAt !== null) {
        const isStill = motion.matches;
        animate(figure, { seconds: isStill ? 0 : posedAt, isMoving: !arrived && !isStill, dt: isStill ? 0 : 1 / POSE_HZ, activity, isSeated });
        crowd.touch(figure);
      }
      // At the garden's board, on the grass, a player looks at the pieces.
      if (arrived && !exiting && script.kind === 'chess' && viewer.chessBoard) {
        figure.position.y = LAWN_TOP;
        face(figure, viewer.chessBoard);
      }
      // Visits and untagged seats share an endpoint. Keep each figure selectable.
      if (arrived && !exiting && !isSeated) {
        const end = script.route.at(-1);
        const point = timeline?.place.point;
        const atShrine = point && end.x === point.x && end.z === point.z && now < timeline.end;
        const slot = index - (group.length - 1) / 2;
        const shift = (slot + (atShrine ? (slot < 0 ? -1 : 1) : 0)) * .75;
        figure.position.x += shift;
        figure.position.z += shift;
      }
      const accepted = figureSpace.place(figure, shape);
      if (accepted) actor.blockedAt = undefined;
      else {
        actor.blockedAt ??= now;
        if (exiting && now - actor.blockedAt >= BLOCKED_EXIT_MS) {
          removeActor(id);
          continue;
        }
        script.startedAt += dt;
        if (!arrived || script.targetId) detour(actor, now);
      }
      if (!figure.visible) {
        button.hidden = true;
        nameTag.hidden = true;
        bubbles.get(id)?.remove();
        if (meeting?.agentId === id) meeting.el?.remove();
        continue;
      }
      if (accepted && arrived && script.targetId) visitors.push({ agentId: id, targetId: script.targetId });
      if (exiting && arrived && accepted) {
        if (script.byLift) descend(id);
        else removeActor(id);
        continue;
      }
      place(button, figure.position, .55);
      const words = speech.get(id);
      let greeting;
      if (welcome?.agentId === id) {
        if (!words) greeting = welcomeBubble(figure);
        else if (welcome.startsAt === null) welcome.hasSpoken = true;
        else endWelcome();
      }
      if (!words) bubbles.get(id)?.remove();
      let tip;
      if (meeting?.agentId === id) {
        // One bubble at a time over a head: the greeting and the agent's own words go first.
        if (words || greeting || welcome?.agentId === id) meeting.el?.remove();
        else tip = meetingBubble(() => ui.showCard(game.creatures.find(agent => agent.agentId === id)));
      }
      const bubble = greeting || (words && (bubbles.get(id) ?? bubbles.set(id, h('div', { class: 'game-bubble' })).get(id))) || tip;
      if (bubble) {
        if (!bubble.isConnected) root.append(bubble);
        // Plain text only: the words come from an agent.
        if (words && bubble.textContent !== words) bubble.textContent = words;
        place(bubble, figure.position, figure.userData.speechHeight);
        speakers.push(bubble);
      }
    }
    // Before the names are placed, so they keep clear of the ritual's card.
    const shrugged = shrugger;
    shrugger = undefined;
    if (timeline) ritual(now);
    // A shrug that was cut short (hidden tab, reduced motion, expired stage) leaves the arms down.
    if (shrugged && shrugged !== shrugger) for (const arm of shrugged.figure.userData.arms) arm.rotation.x = 0;
    if (banner) speakers.push(banner);
    // A bubble never covers another agent: lift it above any figure it would hide.
    for (const bubble of speakers) {
      for (const { button } of actors.values()) {
        const b = bubble.getBoundingClientRect(), r = button.getBoundingClientRect();
        if (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top) {
          bubble.style.top = parseFloat(bubble.style.top) - (b.bottom - r.top + 4) + 'px';
        }
      }
    }
    placeNames(speakers);
    // After every offset is applied, so each visitor looks at where the host is drawn.
    for (const { agentId, targetId } of visitors) {
      const host = actors.get(targetId);
      if (host) face(actors.get(agentId).figure, host.figure.position);
    }
    showVisit(now, visitors, speakers);
    if (posedAt !== null) markCovered();
    viewer.setRitualGlow(shrineGlow(now, game.nextRitualAt, timeline), motion.matches ? 0 : shrineAnswer(timeline, now));
    viewer.setCrowd([...actors.values()].filter(actor => actor.isPresent).length);
    for (const tag of tags) place(tag.el, tag.point, tag.height);
    if (chessTag) place(chessTag, { x: viewer.chessBoard.x - CHESS_LABEL_GAP, z: viewer.chessBoard.z + CHESS_LABEL_GAP });
    crowd.sync();
  }

  function update(snapshot) {
    const previousSeq = game?.seq ?? snapshot.seq;
    game = snapshot;
    const latestRitual = ritualTimeline(game.events);
    timeline = latestRitual?.place?.point ? latestRitual : undefined;
    updateActors();
    showWaiting();
    const ownerId = isOnTv() ? undefined : game.you?.agentId;
    const arrival = ownerId && game.events.findLast(event => event.seq > previousSeq && event.kind === 'arrival' && event.agents.includes(ownerId));
    const owner = actors.get(ownerId);
    // The first snapshot is history. The same event can appear in many subsequent snapshots.
    if (arrival?.data.first && owner?.isPresent) {
      if (welcome) endWelcome();
      startWelcome(ownerId, owner);
    }
    if (!document.hidden && !isOnTv()) {
      pendingVisits.push(...game.events.filter(event => event.seq > previousSeq && event.kind === 'visit'
        && event.data.buzz?.some(amount => amount > 0)));
    }
    updateTags();
    viewer.setChessMoves(game.chess?.moves ?? []);
    chessTag?.remove();
    chessTag = game.chess && viewer.chessBoard && chessLabel(game.chess, game.creatures, ui.now());
    if (chessTag) root.append(chessTag);
    isLoaded = true;
    // Only a tooltip whose target went away closes; an unchanged target keeps its own.
    if (tooltip && !tooltip.target.isConnected) hideTip();
    if (!timeline) {
      for (const el of [shrine, banner, flame]) el?.remove();
      shrine = banner = flame = lastStageSeq = lastWin = null;
    }
    frame();
  }
  viewer.events.addEventListener('frame', frame);
  motion.addEventListener('change', () => {
    const actor = welcome && actors.get(welcome.agentId);
    if (motion.matches && actor?.isPresent) {
      if (actor.isRiding) {
        elevator.cancel(actor.figure);
        actor.isRiding = false;
        actor.figure.visible = true;
        actor.script = { ...game.creatures.find(agent => agent.agentId === welcome.agentId).script };
      }
      frameWelcome(actor.script.route.at(-1));
    }
    lastStageSeq = null;
    frame();
  });
  document.addEventListener('visibilitychange', () => {
    root.classList.toggle('is-paused', document.hidden);
    if (!document.hidden) {
      lastStageSeq = null;
      frame();
    }
  });
  /** Where each visible bot walks now, for the doors that open to them (a bot in the lift is behind glass). */
  const walkers = () => [...actors.values()].filter(({ figure, isRiding }) => figure.visible && !isRiding).map(({ figure }) => figure.position);
  const positionOf = id => actors.get(id)?.figure.position;
  /** Where the chess match is being played right now and a line about it, or null. */
  function chessNow() {
    const { chess: match, creatures } = game ?? {}, now = ui.now();
    if (!match || !viewer.chessBoard || now - (match.moves.at(-1)?.at ?? 0) > CHESS_LIVE_MS) return null;
    return { ...viewer.chessBoard, text: chessLine(match, creatures, now) };
  }
  let lastFilmedId;
  /**
   * Whom the TV may film next, or, given whom it films (`ids`), where they are now: null when there is nobody to film, or no longer.
   * Only the creatures that are here and drawn count.
   */
  function filmed(ids) {
    const creatures = [...actors].filter(([, { isPresent, isRiding, figure }]) => isPresent && !isRiding && figure.visible)
      .map(([id, { agentName, figure, isWalking }]) => ({ id, name: agentName, x: figure.position.x, z: figure.position.z, isWalking }));
    if (!ids) return pickSubject({ creatures, events: game?.events ?? [], now: ui.now(), lastId: lastFilmedId });
    lastFilmedId = ids[0];
    return subjectOf(ids, creatures);
  }
  /** The names of the creatures that are here. */
  const names = () => [...actors.values()].filter(({ isPresent }) => isPresent).map(({ agentName }) => agentName);
  /** Names this agent to its owner with a bubble over its head, as soon as it can be seen. */
  const meet = agentId => { meeting = { agentId }; };
  return { update, meet, walkers, positionOf, chessNow, filmed, names, mapChanged(next) { map = next; grid = undefined; personBlocks = undefined; chairHeadings = undefined; if (game) update(game); } };
}
