/// <reference path="./css-modules.d.ts" />
/// <reference types="vite/client" />
// Entry point: loads the map and the office from the server (or from the office folder when there is no server: loading/ask-map.js),
// builds the viewer and, with a server, the editor on top of it.
import '@fontsource/geist/400.css';
import '@fontsource/geist/500.css';
import '@fontsource/geist/600.css';
import './styles.css';
import { createViewer, isSoftwareRenderer } from './viewer/viewer.js';
import { getCompletedModelLoads, isOrganic, loadOrganicAssets } from './scene/organic.js';
import { installCharacters } from './viewer/characters.js';
import { installColleagues } from './viewer/colleagues.js';
import { installOfficeStaff } from './viewer/office-staff.js';
import { installOfficeMugs } from './viewer/office-mugs.js';
import { installVisitors } from './viewer/visitors.js';
import { installRoomLights } from './viewer/room-lights.js';
import { installReceptionist } from './viewer/receptionist.js';
import { installAgents } from './viewer/agents.js';
import { DEMO_AGENTS, demoCrowd, installDemoTalks } from './viewer/agents-demo.js';
import { readPerformanceOptions } from './viewer/performance-options.js';
import { startPerformance } from './viewer/performance.js';
import { installDoors } from './viewer/doors.js';
import { installTv } from './viewer/tv.js';
import { installTvStats } from './viewer/tv-stats.js';
import { createTileReader, hideLive, installTvOffice, loadTvManifest, mapHash, projectedBounds } from './viewer/tv-office.js';
import { installTvLight } from './viewer/tv-light.js';
import { showTvQr } from './ui/tv-qr.js';
import { createTvStill } from './ui/tv-still.js';
import { createTvDemo } from './viewer/tv-demo.js';
import { installMapScreen } from './viewer/map-screen.js';
import { installWalkGrid } from './viewer/walk-grid-overlay.js';
import { clockPins, shownTime, startMapClock } from './viewer/map-clock.js';
import { LOCAL_OFFICE, setOffice } from './shared/office.js';
import { askForMap } from './loading/ask-map.js';
import { DEFAULT_VIEW } from './viewer/view-state.js';
import { createViewPanel } from './ui/view-panel.js';
import { createApi } from './editor/api.js';
import { installEditor } from './editor/editor.js';
import { h } from './ui/dom.js';
import { icon } from './ui/icons.js';
import { text } from './ui/strings.js';
import { toast } from './ui/toast.js';
import { reloadForBuild, watchVersion } from './ui/version-check.js';
import { installGame } from './viewer/game-panels.js';
import { arriveAsPlayer } from './viewer/player-arrival.js';
import { takeFirstArrival } from './viewer/first-arrival.js';

const VIEW_STORAGE_KEY = 'bit-4i.view';
const VIEW_SAVE_MS = 500;
const FOLDER_TIMEOUT_MS = 10_000;
const PICTURE_POLL_MS = 100;
const PAINT_WAIT_MS = 100;
const LONG_WAIT_MS = 30_000;
// ?debug: fixed start view and a test hook (the editor tests use it).
const query = new URLSearchParams(window.location.search);
const isDebug = query.has('debug');
const { showOverlay, ...renderOptions } = readPerformanceOptions(query);
// ?tv=1: the page films the office by itself, for a screen on a wall. Add &debug&tvdemo=1 for two stand-in agents.
export const isTv = query.get('tv') === '1';
// ?debug&rooms=lit: every room lit and every monitor on, whoever is in; the picture script sets them itself (scripts/render-tv-office.mjs).
const isCapture = isDebug && query.get('rooms') === 'lit';

/** ?debug&tvquiet=5&tvstill=10 (seconds): shorter still-screen intervals, to look at it without waiting. */
function tvIntervals(params) {
  const ms = name => Number(params.get(name)) * 1000 || undefined;
  return { quietMs: ms('tvquiet'), stillMs: ms('tvstill') };
}

/** Without the server: the office folder as a page opened from disk carries it, or as Vite's own server answers it. */
async function loadLocalOffice() {
  const carried = document.getElementById('office-folder');
  if (carried) return JSON.parse(carried.textContent);
  const response = await fetch(LOCAL_OFFICE, { cache: 'no-store', signal: AbortSignal.timeout(FOLDER_TIMEOUT_MS) });
  if (!response.ok) throw new Error('No server and no office folder');
  return response.json();
}

// bit-4i's walls are always low, which hide the least (a project decision), so a saved view never changes them.
const START_VIEW = DEFAULT_VIEW;

function savedView() {
  try {
    return JSON.parse(localStorage.getItem(VIEW_STORAGE_KEY)) ?? {};
  } catch {
    return {};
  }
}

function keepViewAcrossReloads(viewer) {
  let timer = null;
  const flush = () => {
    if (timer === null) return;
    clearTimeout(timer);
    timer = null;
    localStorage.setItem(VIEW_STORAGE_KEY, JSON.stringify(viewer.serializeView()));
  };
  window.addEventListener('pagehide', flush);
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(flush, VIEW_SAVE_MS);
  };
  viewer.events.addEventListener('viewchange', save);
}

// ?crowd=30 fills the map with that many invented agents.
const MOST_CROWD = 40;
const NOT_FOUND = 404;

/** ?agents=1: the server's agents; none when it has none. ?crowd=N, and ?debug&demo=1 for a server without agents, draw invented ones (debug aids). */
function startAgents(viewer, map, api) {
  const crowd = Math.max(0, Math.min(MOST_CROWD, Math.floor(Number(query.get('crowd')) || 0)));
  const agents = installAgents(viewer, map, { agents: demoCrowd(crowd) });
  if (crowd) installDemoTalks(viewer, agents);
  // The map does not wait for the list: the agents come in when it answers. A server without a list (404) or with an
  // empty one, or a list that failed or timed out, shows no creatures: they are the agents' avatars and nothing else.
  else api.getAgents().catch(error => { if (error.status === NOT_FOUND) return []; throw error; }).then(listed => {
    agents.setAgents(listed);
    if (agents.list().length || !isDebug || !query.has('demo')) return;
    agents.setAgents(DEMO_AGENTS);
    installDemoTalks(viewer, agents);
  }, error => console.warn('agents list unavailable:', error.message));
  return agents;
}

/**
 * Starts the map and reports completed startup stages to an optional loading screen.
 * @param {{ onStage?: (stage: 'map' | 'assets' | 'scene' | 'ready') => void }} [options]
 */
export async function start({ onStage } = {}) {
  const api = createApi();
  const buildId = import.meta.env?.BIT4I_BUILD_ID;
  // A page still waiting for its map may be of a version the server no longer has: with nothing open, it reloads without asking.
  let isOpen = false;
  const early = buildId && setTimeout(() => watchVersion(buildId, id => isOpen || reloadForBuild(id, { storage: sessionStorage, reload: () => location.reload() })), LONG_WAIT_MS);
  // Asked for before the models, whose many requests would keep it waiting.
  const asked = askForMap({ getMap: api.getMap, getFolder: loadLocalOffice, isServed: Boolean(buildId), buildId });
  // Organic models (not with ?organic=0) load while the map does, and before the map is built; on failure the boxes stay.
  let onStarted;
  const started = new Promise(resolve => { onStarted = resolve; });
  const onLate = () => started.then(showLateModels => showLateModels()).catch(error => console.error('organico: late models not installed', error));
  const modelsLoaded = isOrganic
    ? loadOrganicAssets(undefined, { onLate, office: asked.then(({ server, local }) => (server ?? local).office) }).catch(error => console.warn('organico: models not loaded', error)) : null;
  const { server, local } = await asked;
  const { map, office } = server ?? local;
  const { tour } = office;
  setOffice(office);
  document.title = text('pageTitle');
  const mapKey = mapHash(map);
  onStage?.('map');
  // With its pictures a TV never draws the whole office: no lawn, whose tufts are half of the building time, and no warm-up of it.
  const tvPictures = isTv ? await loadTvManifest(mapKey) : null;
  await modelsLoaded;
  onStage?.('assets');
  // The scene is built in one synchronous run: let the browser paint this stage first (a hidden tab never paints, so the wait is capped).
  if (onStage) await new Promise(resolve => { requestAnimationFrame(() => setTimeout(resolve)); setTimeout(resolve, PAINT_WAIT_MS); });

  // Pictures without an unlit version (and none at all) keep the TV as it was: every room lit, the monitors by the hours.
  const hasRoomLights = !(isTv && !tvPictures?.plain);
  // The live map carries its own walk and tour once they follow a layout the folder's don't.
  const viewer = createViewer({ container: document.getElementById('canvas-container'), map, trail: map.trail ?? tour.trail, stops: map.stops ?? tour.stops,
    isDrawing: !(isDebug && query.get('draw') === 'off'), isGrassForced: isDebug && query.get('grass') === 'on',
    isTv, hasRoomLights, hasFlicker: !isTv, ...renderOptions, hasGrass: renderOptions.hasGrass && !tvPictures }); // the TV's office is a picture: only the figures in it would blink
  const saved = isDebug ? {} : savedView();
  const view = { ...START_VIEW, ...saved, wallMode: START_VIEW.wallMode };
  if (!saved.lightMode && typeof saved.isNight !== 'boolean') view.lightMode = 'auto';
  // ?hour=19:30 shows the map at that hour (light, lamps, monitors), without debug.
  if (query.has('hour')) view.lightMode = query.get('hour');
  viewer.applyView(view);
  let characters, receptionist, colleagues, staff, visitors, mugs, roomLights, doors, agents, game;
  const peopleOnFoot = () => [...receptionist.walkers(), ...colleagues.walkers(), ...staff.walkers(), ...visitors.walkers()];
  doors = installDoors(viewer, map, { getWalkers: () => [
    ...[characters.cleaner].filter(w => w.visible).map(w => w.position), ...peopleOnFoot(),
    ...(agents?.walkers() ?? []), ...(game?.walkers() ?? [])
  ] });
  const pins = clockPins(query, isTv);
  const clock = startMapClock({
    location: server?.location, pins, getMode: () => viewer.lightMode,
    getWeather: server && api.getWeather, onTick: viewer.updateClock
  });
  // The figures follow the shown time too; a chosen hour starts there and then runs on.
  const loadedAt = Date.now();
  let modeSince = loadedAt;
  viewer.events.addEventListener('lightmode', () => { modeSince = Date.now(); clock.refresh(); });
  const getTime = () => (viewer.lightMode === 'auto'
    ? new Date(pins.time ? +pins.time + Date.now() - loadedAt : Date.now())
    : new Date(+shownTime(viewer.lightMode, pins.time ?? new Date()) + Date.now() - modeSince));
  characters = installCharacters(viewer, map, { getTime, forceActive: isDebug && query.get('characters') === 'on' });
  mugs = installOfficeMugs(viewer, map, { walkersOf: peopleOnFoot });
  receptionist = installReceptionist(viewer, map, { getTime, mugs });
  colleagues = installColleagues(viewer, map, { getTime, mugs });
  staff = installOfficeStaff(viewer, map, { getTime, mugs });
  visitors = installVisitors(viewer, map, { getTime, crowd: staff.crowd });
  if (isCapture) viewer.registry.setScreensOn(true);
  else if (hasRoomLights) roomLights = installRoomLights(viewer, map, { getTime, walkersOf: peopleOnFoot, canSwapScreens: !isTv });
  const showAgents = query.get('agents') === '1';
  agents = showAgents ? startAgents(viewer, map, api) : null;
  if (!isDebug && !isTv) keepViewAcrossReloads(viewer);
  // A signed-in player's own creature waits by the elevator while their agent is not in the office; once per browser
  // session it rides up first. A link to the player's own agent (?follow=me) keeps the view for that agent.
  const creature = server?.game?.creature;
  const player = !isDebug && !isTv && server?.game ? arriveAsPlayer(viewer, map, {
    creature, isRiding: !!creature && !query.has('follow') && takeFirstArrival(globalThis.sessionStorage)
  }) : undefined;

  const walkGrid = isDebug && query.has('grid')
    ? installWalkGrid(viewer, map) : null;
  // Filming the map again would cost a browser without a GPU whole frames: ?debug&screen=on forces it.
  // Nor on a TV, whose browser is as slow.
  const mapScreen = (!isTv && !isSoftwareRenderer(viewer.rig.renderer)) || (isDebug && query.get('screen') === 'on')
    ? installMapScreen(viewer, map) : null;
  if (tvPictures) installTvOffice(viewer, tvPictures);
  else await viewer.precompileShaders(mapScreen?.warmUp, characters ? [characters.cleaner, characters.drone] : [],
    // ?debug&warmup=<ms>: offline renders in software GL block the thread for longer than a player's budget.
    isDebug ? Number(query.get('warmup')) || undefined : undefined)
    .catch(error => console.warn('Render warm-up unavailable', error));
  viewer.watchCanvasTextures();

  const viewPanel = createViewPanel(viewer, { hasUnsavedWork: () => !!editor?.store.hasUnsavedChanges, adminLink: !!server?.canEdit && !!server.adminLink,
    guide: { isAvailable: () => !!game?.canGuide(), open: () => game.openGuide() } });
  let editor = null;
  const followMap = next => {
    walkGrid?.mapChanged(next);
    characters?.mapChanged(next);
    receptionist?.mapChanged(next);
    colleagues?.mapChanged(next);
    staff?.mapChanged(next);
    visitors?.mapChanged(next);
    mugs?.mapChanged(next);
    roomLights?.mapChanged(next);
    game?.mapChanged(next);
    agents?.mapChanged(next);
    mapScreen?.mapChanged(next);
    doors?.mapChanged(next);
    viewer.watchCanvasTextures();
  };
  if (server?.canEdit) {
    editor = installEditor(viewer, {
      api, map: server.map, rev: server.rev, viewPanel, adminLink: server.adminLink,
      onMapChange(next) {
        viewer.mapChanged(next);
        followMap(next);
      }
    });
  } else {
    document.getElementById('ui-root').append(h('header', { class: 'top-bar' },
      h('button', { class: 'round-btn', type: 'button', 'aria-label': text('view'), onClick: () => viewPanel.open() }, icon('layers')),
      !server && h('div', { class: 'status-chip' }, h('span', { class: 'status-glyph', dataset: { state: 'readonly' } }), h('span', { class: 'status-text' }, text('readOnly')))));
  }
  if (server) {
    if (server.game) game = installGame(viewer, map, server.game, { isTv, player, isFramingAgent: !isDebug, isEditor: !!editor });
    if (game || !editor) api.subscribe(event => {
      if (!editor && (event.type === 'hello' || event.type === 'map') && event.rev > server.rev) {
        location.reload();
      } else if (event.type === 'game' || event.type === 'hello') game?.refresh();
    });
  }

  const visibleAgents = agents ?? (isTv && isDebug && query.get('tvdemo') === '1' ? createTvDemo(viewer, map) : undefined);
  if (isTv) {
    const chessNow = () => game?.chessNow() ?? null;
    installTv(viewer, visibleAgents, receptionist, chessNow, ids => game?.filmed(ids) ?? null);
    installTvStats(viewer);
    showTvQr();
    // A new graphics context has none of the office's pictures, and nobody can reload a TV: without this it stays black.
    viewer.rig.renderer.domElement.addEventListener('webglcontextrestored', () => location.reload());
    installTvLight(viewer, visibleAgents, { still: createTvStill(), isBusy: () => !!receptionist?.walkers().length || !!chessNow(), namesNow: () => game?.names() ?? [], ...(isDebug && tvIntervals(query)) });
  }

  if (isDebug) {
    /** @type {any} */ (window).__dbg = {
      scene: viewer.scene,
      renderer: viewer.rig.renderer,
      controls: viewer.rig.controls,
      get pixelsPerMetre() { return viewer.rig.pixelArt?.pixelsPerMetre; },
      get activeCamera() { return viewer.rig.camera; },
      viewer,
      ...(characters && { characters }),
      ...(walkGrid && { walkGrid }),
      ...(visibleAgents && { agents: visibleAgents }),
      ...(mapScreen && { mapScreen }),
      editor,
      tvOffice: { createTileReader, hideLive, mapKey, projectedBounds },
      advance: advanceFrames(viewer.events, dt => viewer.rig.step(dt))
    };
  }

  isOpen = true;
  clearTimeout(early);
  if (buildId && /^https?:$/.test(location.protocol)) {
    // Nobody can press a button on a TV: it reloads by itself.
    watchVersion(buildId, id => isTv
      ? reloadForBuild(id, { storage: sessionStorage, reload: () => location.reload() })
      : toast(text('updateAvailable'), {
      persistent: true,
      action: {
        label: text('update'),
        run() {
          if (editor?.hasUnsavedChanges && !window.confirm(text('updateConfirm'))) return;
          location.reload();
        }
      }
    }));
  }
  onStage?.('scene');
  // startPerformance renders the first frame synchronously through viewer.start().
  startPerformance(viewer, {
    showOverlay, isDebug, dprCap: renderOptions.dprCap, getModelLoads: getCompletedModelLoads
  });
  while (tvPictures && viewer.rig.pixelArt.backdrop?.isAwaited) await new Promise(resolve => { setTimeout(resolve, PICTURE_POLL_MS); });
  onStage?.('ready');

  // Models slower than the deadline: the boxes on screen give way to them, on the map as it is now.
  onStarted(() => {
    const current = editor?.store.map ?? map;
    viewer.installModels(current);
    followMap(current);
    editor?.selection.refresh();
  });
}

/**
 * Debug only: advance(seconds) moves time on for everything driven by the viewer's frames (the TV, the agents,
 * the camera's zoom glides)
 * in steps of FRAME_STEP_SECONDS, without waiting for real frames. A browser without a GPU draws few frames, and
 * those listeners count at most 0.1 s per frame. The real frames that follow carry the same offset, so time
 * never goes back.
 */
const FRAME_STEP_SECONDS = 0.1;
function advanceFrames(events, stepRig) {
  const dispatch = events.dispatchEvent.bind(events);
  let offset = 0, last = 0;
  events.dispatchEvent = event => {
    if (event.type === 'frame') last = (event = { ...event, elapsed: event.elapsed + offset }).elapsed;
    return dispatch(event);
  };
  return seconds => {
    for (let done = 0; done < seconds; done += FRAME_STEP_SECONDS) {
      offset += FRAME_STEP_SECONDS;
      last += FRAME_STEP_SECONDS;
      stepRig(FRAME_STEP_SECONDS);
      dispatch({ type: 'frame', elapsed: last });
    }
  };
}
