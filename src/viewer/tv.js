// TV mode (?tv=1), for a screen on a wall: the camera goes by itself to where agents meet or
// announce something, and round the office when nothing happens, with soft music under it.
// No interaction; Escape leaves.
import * as THREE from 'three';
import { lookOf } from '../shared/agent-look.js';
import { readingSeconds } from '../shared/agent-schedule.js';
import { ANNOUNCE, createDirector, interestOf, MEETING, readingMs, subtitleParts, timedParts } from '../shared/tv-director.js';
import { text } from '../ui/strings.js';
import { createTvScreen } from '../ui/tv-screen.js';
import { createTvCamera, GLIDE_SECONDS } from './tv-camera.js';
import { installTvMusic } from './tv-music.js';
import { TV_FPS } from './tv-pace.js';
import { getOffice } from '../shared/office.js';
import { createTvVeil } from './tv-veil.js';
import { MIN_DENSITY, stepDensity } from './pixel-art.js';

const WIDE_DENSITY = 16, TOUR_DENSITY = 16, ANNOUNCE_DENSITY = 24, WHOLE_DENSITY = 8;
// After every third stop of the map the tour shows the whole place, from the centres of the office's tour in turn, or from the middle of the building.
const STOPS_BETWEEN_WHOLE_SHOTS = 3;
// How far the subjects stand above the centre, in half screen heights, to clear the text.
const LIFT = { line: 0.24, announce: 0.34 };
const PUSH_IN_SECONDS = 45;
// The view is never still: between conversations it follows and drifts sideways, one screen pixel for each frame drawn.
// 190 pixels is about 2 m at the tour's zoom: a stop of 15 seconds, and the longest wait for the next one, go one way only.
const DRIFT_PIXELS = 190;
const CLOSE_DRIFT = 0.25; // up close, just enough to stay alive through a silence
const MOST_FOLLOW_SECONDS = 25;
// A cigarette break or a chess match is watched this long, then the tour goes on for a while before it comes back.
const EVENT_SECONDS = 60, EVENT_GAP_SECONDS = 45, EVENT_INTEREST = 10;
const TOGETHER_METRES = 2.5;
const NEAR_METRES = 8; // the camera goes to a meeting once the two are this close: a few seconds before the first line
const JOIN_SECONDS = 2; // later than this into the first line, a conversation is left alone
const MOST_WAIT_SECONDS = 4; // for the pictures of the next shot, before the camera leaves for it
const MAX_STEP_SECONDS = 0.1; // as the agents count time: a slow or hidden page holds both
const LINE_CHARS = 90, ANNOUNCE_CHARS = 110;

/** Metres aside after this many seconds of a shot: a pan back and forth that starts at its far end. */
export function driftAt(seconds, screenPerMetre) {
  const phase = seconds * TV_FPS / DRIFT_PIXELS;
  return (Math.abs((phase + 2) % 4 - 2) - 1) * DRIFT_PIXELS / screenPerMetre;
}

function keepAwake() {
  let lock = null, isStopped = false;
  async function request() {
    if (document.hidden || isStopped) return;
    // Refused on battery saving or without https: the screen then follows its own settings.
    lock = await navigator.wakeLock?.request('screen').catch(() => null);
    if (isStopped) lock?.release();
  }
  document.addEventListener('visibilitychange', request);
  request();
  return () => {
    isStopped = true;
    document.removeEventListener('visibilitychange', request);
    lock?.release();
  };
}

/**
 * @param {any} viewer
 * @param {{ list: () => any[], events: THREE.EventDispatcher<any> }} [agents] without agents it only tours the map's stops
 * @param {{ breakAt: () => { x: number, z: number } | null, smokingAt: () => { x: number, z: number } | null }} [receptionist]
 *   her cigarette breaks are filmed: her way there and back at once, the smoking in turns with the tour
 * @param {() => { x: number, z: number, text?: string | null } | null} [chessNow] where a match goes on now and a line about it, filmed in turns with the tour
 * @param {(ids?: string[]) => { ids: string[], x: number, z: number, text: string, isMoving: boolean } | null} [agentNow] agents on the map to film next and their names,
 *   or where the ones with these ids are now; in turns with the tour
 * @returns {{ stop: () => void }}
 */
export function installTv(viewer, agents, receptionist, chessNow = () => null, agentNow = () => null) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let clock = 0; // seconds, at the agents' pace
  const director = createDirector({ now: () => clock * 1000 });
  const screen = createTvScreen();
  const camera = createTvCamera(viewer.rig, () => motion.matches);
  const { pixelArt } = viewer.rig;
  const veil = createTvVeil(pixelArt, viewer.rig.renderer.domElement);
  const allowSleep = keepAwake();
  const music = installTvMusic(screen);
  const meetings = new Map();
  let shown = null, previous, isOnHerWay = false;

  const viewsOf = ids => (agents?.list() ?? []).filter(view => ids.includes(view.id));
  const pointsOf = ids => viewsOf(ids).map(({ position: { x, z } }) => ({ x, z }));

  /** Where these agents are, or were last seen. */
  function placeOf(ids) {
    let last = null;
    return () => {
      const points = pointsOf(ids);
      if (points.length) last = { x: points.reduce((sum, p) => sum + p.x, 0) / points.length, z: points.reduce((sum, p) => sum + p.z, 0) / points.length };
      return last;
    };
  }

  const speaker = id => {
    const [view] = viewsOf([id]);
    return { name: view?.name, colour: lookOf(view?.look).colour };
  };
  const isWatched = shot => shot === shown && !document.hidden;
  const pairKey = (a, b) => [a, b].sort().join('\n');

  function expect(aId, bId) {
    const key = pairKey(aId, bId), ids = [aId, bId];
    if (meetings.has(key)) return meetings.get(key);
    const isReady = () => {
      if (clock - meeting.firstLineAt > JOIN_SECONDS) return false;
      const [a, b] = viewsOf(ids);
      return Boolean(a && b) && a.position.distanceTo(b.position) < NEAR_METRES;
    };
    const meeting = { priority: MEETING, kind: 'line', ids, place: placeOf(ids), lines: [], isOpen: true, firstLineAt: Infinity, isReady };
    meetings.set(key, meeting);
    director.add(meeting);
    return meeting;
  }

  function leave(key, meeting) {
    meetings.delete(key);
    director.close(meeting);
  }

  // `meetstart` comes with the first line: to be there in time, the pairs still walking to each
  // other are found beforehand.
  function watchPairs() {
    const views = agents?.list() ?? [], partnerOf = new Map(views.map(({ id, partnerId }) => [id, partnerId]));
    for (const { id, partnerId, activity } of views) if (partnerId && activity === 'walk') expect(id, partnerId);
    for (const [key, meeting] of meetings) {
      const [a, b] = meeting.ids;
      if (!meeting.hasStarted && partnerOf.get(a) !== b) leave(key, meeting);
    }
  }

  const listeners = {
    meetstart({ aId, bId }) { expect(aId, bId).hasStarted = true; },
    line({ fromId, toId, text: words, seconds = readingSeconds(words) }) {
      const key = pairKey(fromId, toId), meeting = meetings.get(key);
      if (!meeting) return;
      // A conversation is followed from its first line: the camera may still come during that one.
      if (!isWatched(meeting) && meeting.firstLineAt < Infinity) { leave(key, meeting); return; }
      // Start the parts when the agent speaks, even if the camera is still elsewhere.
      let endsAt = clock * 1000;
      meeting.lineUntil = endsAt;
      meeting.lines = timedParts(words, LINE_CHARS, seconds * 1000).map(({ text, ms }) => {
        endsAt += ms;
        return { fromId, text, endsAt };
      });
      meeting.firstLineAt = Math.min(meeting.firstLineAt, clock);
    },
    meetend({ aId, bId }) {
      const meeting = meetings.get(pairKey(aId, bId));
      if (!meeting) return;
      meetings.delete(pairKey(aId, bId));
      meeting.isOver = true;
      if (!isWatched(meeting)) director.close(meeting);
    },
    announce({ fromId, text: words }) {
      const lines = subtitleParts(words, ANNOUNCE_CHARS).map(part => ({ fromId, text: part, ms: readingMs(part) }));
      const dwellMs = Math.max(10_000, lines.reduce((sum, line) => sum + line.ms, 0));
      director.add({ priority: ANNOUNCE, kind: 'announce', ids: [fromId], place: placeOf([fromId]), lines, dwellMs });
    }
  };

  const wideShots = getOffice().tour.wideShots ?? [];
  const stops = viewer.tour.stops.flatMap(({ title, target }, i) => {
    const stop = { id: 'stop:' + title, kind: 'caption', title, place: () => target };
    const turn = (i + 1) / STOPS_BETWEEN_WHOLE_SHOTS;
    if (!Number.isInteger(turn)) return [stop];
    const [x, z] = wideShots[(turn - 1) % wideShots.length] ?? [];
    return [stop, { id: `whole:${x},${z}`, kind: 'caption', density: WHOLE_DENSITY, place: () => wideShots.length ? { x, z } : viewer.rig.middle }];
  });
  function tour() {
    const views = agents?.list() ?? [];
    const events = EVENTS.filter(event => event.isOn() && clock >= (watchAgainAt.get(event.id) ?? 0));
    return [...events.map(event => event === AGENT ? filmOf(agentNow().ids) : event), ...views.map(view => ({ id: view.id, kind: 'caption', ids: [view.id], place: placeOf([view.id]), interest: interestOf(view, views) })), ...stops];
  }

  const SMOKE = { id: 'smoke', kind: 'caption', title: text('tv-smoke'), interest: EVENT_INTEREST, isOn: () => receptionist?.smokingAt(), place: () => receptionist.breakAt() };
  const CHESS = { id: 'chess', kind: 'caption', title: text('tv-chess'), interest: EVENT_INTEREST, isOn: chessNow, place: chessNow, words: () => chessNow()?.text };
  const AGENT = { id: 'agent', kind: 'caption', interest: EVENT_INTEREST, isOn: () => agentNow() };
  /** A shot stays with those it began with: going over to somebody else would fly the camera across the office. */
  const filmOf = ids => ({ ...AGENT, place: () => agentNow(ids), words: () => agentNow(ids)?.text });
  const EVENTS = [SMOKE, CHESS, AGENT], watchAgainAt = new Map();
  const isEvent = shot => EVENTS.some(({ id }) => id === shot?.id);

  function watchBreak() {
    const wasOnHerWay = isOnHerWay;
    isOnHerWay = Boolean(receptionist?.breakAt() && !receptionist.smokingAt());
    if (isOnHerWay && !wasOnHerWay) director.add({ ...SMOKE, priority: MEETING, dwellMs: 1000 });
  }

  const subjectsOf = shot => shot.ids ? pointsOf(shot.ids) : [shot.place()].filter(Boolean);

  const densityOf = shot => shot.density ?? { line: WIDE_DENSITY, announce: ANNOUNCE_DENSITY, caption: TOUR_DENSITY }[shot.kind];
  /** How far aside a shot begins. */
  const firstAside = density => motion.matches ? 0 : driftAt(0, pixelArt.screenPerMetre(density));

  /** The camera leaves once the pictures on its way are there: loading them on the move makes a slow TV stutter. */
  function isWayReady(shot) {
    const pictures = pixelArt.backdrop, points = shot ? subjectsOf(shot) : [];
    if (!pictures || !points.length || clock - shot.startedAt / 1000 >= MOST_WAIT_SECONDS) return true;
    const density = densityOf(shot);
    return pictures.expect(camera.centreOn(points, density, LIFT[shot.kind], firstAside(density)));
  }

  function cutTo(shot) {
    pixelArt.backdrop?.expect(null);
    if (isEvent(shown)) watchAgainAt.set(shown.id, clock + EVENT_GAP_SECONDS);
    screen.clear();
    shown = shot;
    if (!shot) { camera.zoomTo(WIDE_DENSITY); return; }
    Object.assign(shot, { isClose: false, panSeconds: 0 });
    camera.aim(subjectsOf(shot), LIFT[shot.kind]);
    // A cut: the last frame stays over the new view while it settles, and fades out.
    if (!motion.matches) veil.cover();
    const density = shot.kind === 'line' ? Math.min(WIDE_DENSITY, camera.fit()) : densityOf(shot);
    camera.jump(density, firstAside(density));
  }

  /** Wide while they walk, then both up close, then a push-in so slow it is felt more than seen. */
  function filmMeeting(shot) {
    const [a, b] = viewsOf(shot.ids);
    if (!a || !b) return;
    const isWalking = a.activity === 'walk' || b.activity === 'walk';
    const seconds = clock - shot.startedAt / 1000;
    if (!motion.matches) camera.drift(driftAt(seconds, pixelArt.screenPerMetre()) * (shot.isClose ? CLOSE_DRIFT : 1));
    const isTogether = !isWalking && a.position.distanceTo(b.position) < TOGETHER_METRES;
    if (!shot.isClose && seconds >= GLIDE_SECONDS && (shot.firstLineAt < Infinity || isTogether)) {
      Object.assign(shot, { isClose: true, closeAt: seconds, density: camera.fit() });
      camera.zoomTo(stepDensity(shot.density, -1));
    } else if (shot.isClose) {
      const density = camera.fit();
      if (density < shot.density) {
        shot.density = density;
        camera.zoomTo(density);
      } else if (seconds - shot.closeAt >= GLIDE_SECONDS && !motion.matches) {
        camera.zoomTo(shot.density, PUSH_IN_SECONDS);
      }
    }
  }

  function speak(shot) {
    const now = clock * 1000;
    if (shot.line && now < shot.lineUntil) return;
    do { shot.line = shot.lines.shift(); } while (shot.line?.endsAt <= now);
    if (shot.line) {
      shot.lineUntil = shot.line.endsAt ?? now + shot.line.ms;
      director.hold(shot, shot.lineUntil - now);
      screen.show({ kind: shot.kind, ...speaker(shot.line.fromId), text: shot.line.text });
    } else if (shot.kind === 'line') {
      screen.clear();
      if (shot.isOver) director.close(shot);
    }
  }

  function wander(shot, dt) {
    const seconds = clock - shot.startedAt / 1000;
    const [view] = shot.ids ? viewsOf(shot.ids) : [];
    if (view && interestOf(view, []) === 0) shot.until = clock * 1000; // now talking, and not from the start
    // Somebody on the way to a meeting is followed there.
    if (view?.partnerId && view.activity === 'walk' && seconds < MOST_FOLLOW_SECONDS) director.hold(shot, 1000);
    if (isEvent(shot) && shot.place()) {
      if (seconds < EVENT_SECONDS) director.hold(shot, 1000);
      else watchAgainAt.set(shot.id, clock + EVENT_GAP_SECONDS); // alone among the lively, it would be chosen again at once
    }
    if (!shot.place()?.isMoving) shot.panSeconds += dt; // somebody walking already moves the view: the pan rests where it is
    if (!motion.matches) camera.drift(driftAt(shot.panSeconds, pixelArt.screenPerMetre()));
  }

  function caption(shot) {
    if (!shot.ids) {
      const words = shot.words?.() ?? shot.title;
      return words ? screen.show({ kind: 'caption', text: words }) : screen.clear();
    }
    const [view] = viewsOf(shot.ids);
    if (view) screen.show({ kind: 'caption', ...speaker(view.id), text: text('tv-' + view.activity) });
  }

  // The viewer sends no frames while the page is hidden, so all of this pauses with it.
  function frame({ elapsed }) {
    const dt = Math.min(MAX_STEP_SECONDS, elapsed - (previous ?? elapsed));
    previous = elapsed;
    clock += dt;
    watchPairs();
    watchBreak();
    const next = director.update({ tour: tour(), isSlow: viewer.isNight && !agents?.list().length });
    if (next !== shown && isWayReady(next)) cutTo(next);
    const shot = shown;
    if (shot && shot.kind !== 'caption') speak(shot);
    if (shot?.ids) camera.aim(pointsOf(shot.ids), LIFT[shot.kind], screen.lineTop);
    else if (isEvent(shot) && shot.place()) camera.aim([shot.place()]);
    if (shot?.kind === 'line') filmMeeting(shot);
    if (shot?.kind === 'caption') { wander(shot, dt); caption(shot); }
    camera.step(dt);
  }

  function stop() {
    viewer.events.removeEventListener('frame', frame);
    viewer.events.removeEventListener('rendered', veil.step);
    for (const [type, listener] of Object.entries(listeners)) agents?.events.removeEventListener(type, listener);
    window.removeEventListener('keydown', onKey);
    // A push-in left half way would go on for seconds: finish on its whole step now.
    pixelArt.setDensity(pixelArt.pixelsPerMetre);
    veil.remove();
    allowSleep();
    music.stop();
    screen.remove();
  }
  function onKey(event) { if (event.key === 'Escape') stop(); }

  camera.aim([new THREE.Box3().setFromObject(viewer.registry.worldGroup).getCenter(new THREE.Vector3())]);
  camera.zoomTo(MIN_DENSITY);
  for (const [type, listener] of Object.entries(listeners)) agents?.events.addEventListener(type, listener);
  viewer.events.addEventListener('frame', frame);
  viewer.events.addEventListener('rendered', veil.step);
  window.addEventListener('keydown', onKey);
  return { stop };
}
