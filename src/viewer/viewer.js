// The viewer: builds the scene from data and runs the render loop. It owns no interface:
// the UI calls its setters and listens to viewer.events ('viewchange', 'wallmodechange',
// 'tourchange', 'frame', 'rendered').
import * as THREE from 'three';
import { createParticles } from './particles.js';
import { createFireflies } from './fireflies.js';
import { createRoof } from './roof.js';
import { createFigureSpace } from './figure-space.js';
import { createTwos } from './twos.js';
import { buildMap } from '../scene/map.js';
import { createToonMaterials } from '../scene/toon.js';
import { BOLLARD, STREET_LAMP } from '../scene/light-profile.js';
import { installFaces } from '../scene/germoglio-face.js';
import { createLocalLights, LIGHT_GAIN, localSource } from '../scene/local-lights.js';
import { MAT } from '../scene/materials.js';
import { MATERIAL_CLASSES, createTimePalettes } from '../scene/time-palettes.js';
import { tiledBoxGeo, useMetricTiling } from '../scene/parts.js';
import { applyVividPalette, recolourGround, recolourVividPalette, vividGroundColor } from '../scene/vivid-palette.js';
import { recolourOrganic, tintOrganic } from '../scene/organic.js';
import { christmasTreeGain, setChristmasTreeDaylight } from '../scene/organic-models/green.js';
import { getSaturation, setSaturation as setSaturationAmount } from '../scene/saturation.js';
import { createCameraRig } from './camera-rig.js';
import { precompileScene, visitSceneTextures } from './precompile.js';
import { nightGrade } from './grade.js';
import { createHalos, haloSources, LAMP_COLOURS, screenLightCentres } from './halos.js';
import { createRayDust } from './ray-dust.js';
import { createSunbeams, MIN_ELEVATION, sunBeamsOf } from './sunbeams.js';
import { setRidgeLight } from './outline.js';
import { createLighting } from './lighting.js';
import { CEILING_SWITCH_MINUTES, createIndoorCheck, lightPointOf, lightPoints } from '../shared/light-points.js';
import { indoorFloorRects } from '../shared/floor-footprints.js';
import { createElevator } from './elevator.js';
import { PAVILION } from '../shared/elevator.js';
import { roofScenery } from '../scene/roof-props.js';
import { roofProps } from '../scene/roof-footprints.js';
import { solidsOfBlocks } from '../scene/roof-zones.js';
import { createFootprints } from './trail.js';
import { routeOnFreeCells } from '../shared/tour-route.js';
import { createTour } from './tour.js';
import { TOUR_STOPS_ENABLED } from '../shared/tour-flag.js';
import { applyView, serializeView } from './view-state.js';

const WALL_HEIGHTS = { low: 1.25, mid: 2.15, high: 2.95 };
const FALLBACK_WALL_MODE = 'low';
const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'];
const MAX_FRAME_SECONDS = 0.05;
const MAX_TV_FRAME_SECONDS = 0.1; // a TV draws every 50 ms: the usual limit would cut short about half of its frames
const SCREEN_FRAME_BUDGET_MS = 8;
const SCREEN_LIGHT_REACH = 1.5;
const DESK_LIGHT_REACH = 1.2;
const DESK_LIGHT_COLOUR = '#ffdaa4';
const DESK_LIGHT_ENERGY = 2.1;
const BOLLARD_MAX_HEIGHT = 1.2;
const outdoorLamp = height => height < BOLLARD_MAX_HEIGHT ? BOLLARD : STREET_LAMP;
const VIEW_MARGIN_METRES = 3; // a person's height and what the view moves between two steps
const WARMUP_NIGHT_ELEVATION = -15;
// Windows and floors may be edited, so the sunbeams are laid out again this often.
const SUN_REFRESH_SECONDS = 1;
const LIGHT_MODE = /^(auto|day|night|([01]\d|2[0-3]):[0-5]\d)$/;

// A browser drawing without a GPU (SwiftShader, or a blocklisted driver) skips the grass tufts:
// tens of thousands of instances would cost it whole frames, while the lawn texture stays.
export function isSoftwareRenderer(renderer) {
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  const name = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : '';
  return /swiftshader|llvmpipe|software/i.test(name);
}

/**
 * @param {{ container: HTMLElement, map: any, trail: any[], stops: any[],
 *   isDrawing?: boolean, hasSunbeams?: boolean, isSmooth?: boolean,
 *   hasGrass?: boolean, isGrassForced?: boolean, hasFlicker?: boolean, dprCap?: number, isTv?: boolean, hasRoomLights?: boolean }} data
 *   isDrawing false runs frame updates without drawing.
 *   isSmooth false presents the pixel-art frame directly for performance comparisons.
 */
export function createViewer({ container, map, trail, stops, isDrawing = true,
  hasSunbeams = true, isSmooth = true, hasGrass = true, isGrassForced = false, hasFlicker = true, dprCap, isTv = false, hasRoomLights = false }) {
  const scene = new THREE.Scene();
  const figureSpace = createFigureSpace(map);
  /** @type {THREE.EventDispatcher<any>} */
  const events = new THREE.EventDispatcher();
  const rig = createCameraRig(container, scene, { isSmooth, dprCap, isTv });
  let classifyIndoor = createIndoorCheck(indoorFloorRects(map));
  const isIndoors = pos => classifyIndoor(pos);
  const clock = new THREE.Clock();
  let lampLights = lightPoints(map, isIndoors);
  const lighting = createLighting(scene, [], { isFlat: true });
  const fireflies = createFireflies(scene);
  const localLights = rig.renderer.capabilities.isWebGL2
    ? createLocalLights(rig.pixelArt?.outlineUniforms.nightTint, fireflies?.lightPositions) : null;
  const { toonMaterial, toonEntries, releaseMaterial } = createToonMaterials(localLights?.patch);
  applyVividPalette();
  useMetricTiling();
  const isGrassOn = hasGrass && (isGrassForced || !isSoftwareRenderer(rig.renderer));
  const elevator = PAVILION && createElevator({ scene, clock: () => clock.elapsedTime, density: () => rig.pixelArt.artPerMetre, toonMaterial });
  const registry = buildMap(scene, map, {
    isIndoors, groundColor: vividGroundColor, mapMaterial: toonMaterial,
    viewFrom: rig.viewFrom, hasGrass: isGrassOn, extraBlocks: elevator ? [elevator.footprint] : []
  });
  // The map stands on a roof: its gardens, pool and cloud sea.
  const roof = createRoof({ scene, rig, groundColor: vividGroundColor,
    mapMaterial: toonMaterial, hasGrass: isGrassOn, sunAxis: lighting.sunAxis,
    localGain: localLights?.gain, patchLocalLights: localLights?.patch, patchPoolLights: localLights?.patchPool, releaseMaterial });
  /** Rebuilds the roof if the building moved, then tells the camera where the play area is (measuring the whole building is not free, so the periodic check skips it while the roof stands). */
  function refreshPlayArea(isForced = true) {
    const isChanged = roof.refresh(registry.blocks);
    if (isForced || isChanged) rig.setBuilding(registry.worldGroup, roof.playBounds ?? undefined);
    return isChanged;
  }
  rig.setBuilding(registry.worldGroup);
  installFaces(scene, () => ({ density: rig.pixelArt.artPerMetre, night: 1 - (clockState?.daylight ?? 1) }));
  const motes = createParticles(scene);
  const halos = createHalos(scene);
  const sunbeams = hasSunbeams ? createSunbeams(scene) : null;
  const rayDust = sunbeams ? createRayDust(scene, rig.renderer) : null;
  let sun = { beams: [], axis: null, strength: 0 };
  let sunCheckedAt = -Infinity;
  // The stored route is not rewritten: points on occupied cells move at load, the legs follow the walk grid.
  const route = routeOnFreeCells(map, trail);
  const trailPath = createFootprints(scene, route.trail, stops, events, route.canStand);
  const hasTour = TOUR_STOPS_ENABLED;
  trailPath.visible = hasTour;
  const tour = createTour(rig, stops, events);
  const materialNames = new Map(Object.entries(MAT).map(([name, material]) => [material, name]));
  const timePalettes = createTimePalettes(toonEntries, source => MATERIAL_CLASSES[source.name || materialNames.get(source)], tintOrganic);

  let wallMode = 'mid';
  let pinsVisible = false;
  const viewChanged = () => events.dispatchEvent({ type: 'viewchange' });

  // OrbitControls reports a change on every frame with the orthographic camera, even at rest:
  // only a new pan or zoom is a view change (otherwise the saved view never settles).
  let lastPose = '';
  rig.controls.addEventListener('change', () => {
    const pose = [...rig.controls.target.toArray(), rig.pixelArt.pixelsPerMetre].join();
    if (pose === lastPose) return;
    lastPose = pose;
    viewChanged();
  });

  /** Cutaway walls: 'low', 'mid' or 'high'; also re-applies it after edits. */
  function setWallMode(mode) {
    wallMode = mode in WALL_HEIGHTS ? mode : FALLBACK_WALL_MODE;
    applyWallHeights();
    events.dispatchEvent({ type: 'wallmodechange' });
    viewChanged();
  }

  // Scales the walls whose height changed and recomputes their bounds.
  function applyWallHeights() {
    const height = WALL_HEIGHTS[wallMode];
    const touchedBlocks = new Set();
    registry.cutawayWalls.forEach(({ mesh, heightScale, block }) => {
      const h = height * heightScale;
      if (mesh.scale.y === h) return;
      if (mesh.material.map?.userData.tileMetres) {
        mesh.geometry = tiledBoxGeo(mesh.scale.x, h, mesh.scale.z, mesh.material.map.userData.tileMetres, mesh.userData.hasOpenEnds);
      }
      mesh.scale.y = h;
      mesh.position.y = h / 2;
      touchedBlocks.add(block);
    });
    touchedBlocks.forEach((blk) => {
      registry.batches?.invalidate(blk);
      const savedPos = blk.position.clone();
      const savedQuat = blk.quaternion.clone();
      blk.position.set(0, 0, 0);
      blk.quaternion.identity();
      blk.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(blk);
      box.getSize(blk.userData.localSize);
      box.getCenter(blk.userData.localCenter);
      blk.userData.localMinY = box.min.y;
      blk.position.copy(savedPos);
      blk.quaternion.copy(savedQuat);
      blk.updateMatrixWorld(true);
    });
  }

  let lightMode = 'auto';
  let clockState;
  let nightTint = 0;
  let isLightingDirty = false;

  let screens = [];
  let screensOn = true;
  let mapLightSources = [];
  let parkGround = map.ground;
  const world = new THREE.Vector3();

  function refreshFireflies() {
    if (!fireflies) return;
    const habitat = roof?.fireflyHabitat ?? {
      ground: parkGround,
      trees: registry.blocks.filter(block => block.userData.isTree)
        .map(block => block.position.toArray()),
      blockers: elevator ? [new THREE.Box3().setFromObject(elevator.footprint)] : []
    };
    fireflies.setHabitat({ ...habitat, solids: solidsOfBlocks(registry.blocks) });
  }

  function rebuildLocalLights() {
    localLights?.rebuild([...mapLightSources, ...(roof?.sources ?? []), ...(elevator?.sources ?? []), ...(fireflies?.sources ?? [])]);
  }

  function updateFireflies(elapsed, sunElevation) {
    if (!fireflies) return;
    const { target, displayedArtPerMetre } = rig.pixelArt;
    const gain = fireflies.update(elapsed, sunElevation, {
      quaternion: rig.camera.quaternion, density: displayedArtPerMetre, width: target.width, height: target.height
    });
    if (localLights) localLights.gain[LIGHT_GAIN.firefly] = gain;
  }

  /** Rebuild from committed map entries and the placed roof fixtures. */
  function mapChanged(next) {
    figureSpace.mapChanged(next);
    const officeFloors = indoorFloorRects(next);
    classifyIndoor = createIndoorCheck(officeFloors);
    registry.reclassifyLamps(next);
    if (roof) refreshPlayArea();
    parkGround = next.ground;
    refreshFireflies();
    rig.refreshDepthBounds();
    lampLights = lightPoints(next, isIndoors);
    screens = screenLightCentres(registry.blocks);
    if (!localLights) return;
    const ceilingSources = localLights.updateRooms(next, officeFloors);
    const fixtures = next.zones.flatMap(zone => zone.blocks.flatMap(entry => {
      const fixture = lightPointOf(entry);
      if (!fixture || !registry.byId.get(entry.id)?.children.length) return [];
      const [x, y, z, tone] = fixture;
      const isInside = classifyIndoor([x, y, z]);
      return [isInside
        ? localSource([x, y, z], DESK_LIGHT_REACH, DESK_LIGHT_COLOUR, DESK_LIGHT_ENERGY, LIGHT_GAIN.desk)
        : localSource([x, y, z], outdoorLamp(y).reach, LAMP_COLOURS[tone], outdoorLamp(y).energy, LIGHT_GAIN.lamp)];
    }));
    const displays = screens.map(({ x, y, z, color }) =>
      localSource([x, y, z], SCREEN_LIGHT_REACH, color, 0.62, LIGHT_GAIN.screen));
    const treeLights = registry.blocks.flatMap(block => (block.userData.treeLights ?? []).map(({ at, radius, color, energy }) =>
      localSource(block.localToWorld(world.fromArray(at)).toArray(), radius, color, energy, LIGHT_GAIN.tree)));
    mapLightSources = [...fixtures, ...displays, ...treeLights, ...ceilingSources];
    rebuildLocalLights();
  }

  mapChanged(map);

  /** Draws again, with the models, everything the map and the roof drew without them. */
  function installModels(next) {
    registry.installModels(next);
    roof?.invalidate();
    setWallMode(wallMode);
    mapChanged(next);
    if (clockState) updateClock(clockState);
  }

  // Desk lamps and screens come on with the ceilings, as the weather asks. The blue night grade is untouched.
  const darkMinutesOf = state => state?.officeDarkMinutes ?? 0;
  const lampWishOf = darkMinutes => darkMinutes / CEILING_SWITCH_MINUTES;

  function setLocalClock(daylight, displaysOn, tint, officeDarkMinutes) {
    setChristmasTreeDaylight(daylight);
    if (!localLights) return;
    const wish = lampWishOf(officeDarkMinutes);
    localLights.gain[LIGHT_GAIN.lamp] = tint > 0.02 ? tint : 0;
    localLights.gain[LIGHT_GAIN.desk] = Math.max(localLights.gain[LIGHT_GAIN.lamp], wish);
    localLights.gain[LIGHT_GAIN.screen] = displaysOn ? Math.max(localLights.gain[LIGHT_GAIN.lamp], wish) : 0;
    localLights.gain[LIGHT_GAIN.tree] = christmasTreeGain(daylight);
    localLights.officeDarkMinutes.value = officeDarkMinutes;
  }

  // Light, lamps and monitors all follow the time the clock publishes (the shown time).
  function updateClock(state) {
    clockState = state;
    isLightingDirty = true;
    lighting.setClock(state, 'auto');
    motes?.update(clock.elapsedTime, state.daylight, sun);
    screensOn = state.isOfficeHours || state.sunElevation <= 0;
    if (!hasRoomLights) registry.setScreensOn(screensOn);
    timePalettes?.apply(state.sunElevation);
    const { tint, vignette } = nightGrade(state.daylight);
    nightTint = tint;
    setLocalClock(state.daylight, screensOn || hasRoomLights, tint, darkMinutesOf(state));
    roof?.update(0, state, false);
    rig.pixelArt.outlineUniforms.nightTint.value = tint;
    rig.pixelArt.outlineUniforms.vignette.value = vignette;
  }

  /** 'auto' (real time), 'day', 'night' or a chosen hour 'HH:MM'; the clock republishes. */
  function setLightMode(mode) {
    if (!LIGHT_MODE.test(mode)) return;
    lightMode = mode;
    events.dispatchEvent({ type: 'lightmode' });
    viewChanged();
  }

  /** Percent more HSL saturation on the shared materials, the ground and the tufts (0 is the palette as drawn). */
  function setSaturation(percent) {
    setSaturationAmount(percent);
    recolourVividPalette();
    recolourOrganic();
    recolourGround(toonEntries());
    scene.getObjectByName('grass')?.userData.recolour();
    scene.getObjectByName('verde')?.userData.recolour();
    if (clockState) timePalettes.apply(clockState.sunElevation);
    viewChanged();
  }

  function setNight(night) {
    setLightMode(night ? 'night' : 'day');
  }

  function setTrailVisible(visible) {
    if (!hasTour) return;
    trailPath.visible = visible;
    viewChanged();
  }

  function setPinsVisible(visible) {
    if (!hasTour) return;
    pinsVisible = visible;
    viewChanged();
  }

  const projected = new THREE.Vector3();
  /** Where a world point lands on the page, in CSS pixels; visible is false behind the camera or off screen. */
  function toScreen(point, margin = 60) {
    projected.copy(point).project(rig.camera);
    const rect = rig.renderer.domElement.getBoundingClientRect();
    const x = rect.left + ((projected.x + 1) / 2) * rect.width;
    const y = rect.top + ((1 - projected.y) / 2) * rect.height;
    const visible = projected.z > -1 && projected.z < 1
      && x > -margin && x < window.innerWidth + margin && y > -margin && y < window.innerHeight + margin;
    return { x, y, visible };
  }

  // Any manual input takes the camera back from glides and the automatic tour.
  rig.renderer.domElement.addEventListener('pointerdown', () => {
    rig.cancelGlide();
    if (tour.isActive) tour.stopAutoTour();
  });

  const isTyping = (e) => e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
  window.addEventListener('keydown', (e) => {
    if (isTyping(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.code === 'Space') e.preventDefault();
    rig.keys[e.code] = true;
    if (MOVE_KEYS.includes(e.code)) {
      rig.cancelGlide();
      if (tour.isActive) tour.stopAutoTour();
    }
  });
  window.addEventListener('keyup', (e) => {
    rig.keys[e.code] = false;
  });
  // Keys held when the window loses focus would otherwise stay pressed.
  window.addEventListener('blur', () => {
    for (const key of Object.keys(rig.keys)) rig.keys[key] = false;
  });

  const motesTwos = createTwos();
  const stillMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const { renderer } = rig;
  const observedCanvases = new WeakSet();
  let isCanvas = false;

  function watchCanvasTextures() {
    visitSceneTextures(scene, texture => {
      if (!texture.isCanvasTexture || observedCanvases.has(texture)) return;
      observedCanvases.add(texture);
      const onUpdate = texture.onUpdate;
      texture.onUpdate = function (updated) {
        isCanvas = true;
        onUpdate?.call(this, updated);
      };
    });
  }

  function drawWarmup(warmScreen, extraObjects) {
    if (clockState) roof?.update(0, clockState, true);
    const hidden = [...extraObjects, elevator?.cabins, sunbeams?.mesh, rayDust?.points, halos?.mesh, scene.getObjectByName('shrine-dust')].filter(object => object && !object.visible);
    for (const object of hidden) object.visible = true;
    const culled = [];
    scene.traverseVisible(object => {
      if (object.frustumCulled) {
        culled.push(object);
        object.frustumCulled = false;
      }
    });
    try {
      rig.render(roof?.warmMirror());
      // Three r160 submits shadows before updating the light state. On the next frame the
      // shadow pass sees the preceding normals pass's light count, which can differ on the roof.
      rig.render(Boolean(roof?.layout));
      warmScreen?.();
    } finally {
      for (const object of culled) object.frustumCulled = true;
      for (const object of hidden) object.visible = false;
    }
  }

  const coverPointer = new THREE.Vector2();
  const coverRay = new THREE.Raycaster();
  const coverCharacters = [];
  let hasCoverPointer = false;
  if (roof) {
    const canvas = renderer.domElement;
    const hover = window.matchMedia('(hover: hover) and (pointer: fine)');
    canvas.addEventListener('pointermove', ({ clientX, clientY, pointerType }) => {
      hasCoverPointer = pointerType === 'mouse' && hover.matches;
      if (hasCoverPointer) coverPointer.set(clientX, clientY);
    });
    const clearHover = () => { hasCoverPointer = false; };
    canvas.addEventListener('pointerleave', clearHover);
    canvas.addEventListener('pointercancel', clearHover);
    window.addEventListener('blur', clearHover);
  }
  const coverNdc = new THREE.Vector2();
  function updateCoverFade(dt) {
    let pointer = null;
    if (hasCoverPointer) {
      const { left, top, width, height } = renderer.domElement.getBoundingClientRect();
      const x = (coverPointer.x - left) / width, y = (coverPointer.y - top) / height;
      if (x >= 0 && x <= 1 && y >= 0 && y <= 1) {
        coverRay.setFromCamera(coverNdc.set(x * 2 - 1, 1 - y * 2), rig.camera);
        pointer = coverRay.ray;
      }
    }
    coverCharacters.length = 0;
    for (const object of scene.children) if (object.visible && object.userData.isCharacter) coverCharacters.push(object.position);
    roof.updateCoverFade(pointer, coverCharacters, dt);
  }

  const seenFrom = new THREE.Vector3();
  function isNearView(position) {
    const { x, y } = seenFrom.copy(position).project(rig.camera), { right, top } = /** @type {THREE.OrthographicCamera} */ (rig.camera);
    return Math.abs(x) < 1 + VIEW_MARGIN_METRES / right && Math.abs(y) < 1 + VIEW_MARGIN_METRES / top;
  }

  let onRendered;
  let framePace = null;
  function animate(time) {
    requestAnimationFrame(animate);
    if (document.hidden) { clock.getDelta(); return; }
    const pace = time === undefined ? 'draw' : framePace?.(time) ?? 'draw';
    if (framePace) events.dispatchEvent({ type: 'animationframe' });
    if (pace === 'skip') return;
    const isFrameDrawn = isDrawing && pace === 'draw';
    const frameStarted = performance.now();
    const startedPrograms = renderer.info.programs.length;
    const startedTextures = renderer.info.memory.textures;
    const startedGeometries = renderer.info.memory.geometries;
    let isBusy = rig.isGliding || isLightingDirty;
    isLightingDirty = false;
    const dt = Math.min(isTv ? MAX_TV_FRAME_SECONDS : MAX_FRAME_SECONDS, clock.getDelta());
    const elapsed = clock.elapsedTime;

    trailPath.step();
    elevator?.step();
    if (elevator?.isRiding) isBusy = true;
    if (elevator && localLights) {
      // Each sill glows faintly all night and clearly while its cabin is up.
      for (let i = 0; i < elevator.sources.length; i++) localLights.gain[LIGHT_GAIN[`sill${i}`]] = nightTint > 0.02 ? nightTint * elevator.sillGain(i) : 0;
    }
    rig.step(dt);
    tour.step(dt, rig.isGliding);
    rig.controls.update();
    rig.updateDepth();
    registry.batches.flush();
    rig.camera.updateMatrixWorld();
    lighting.fitShadow(rig.camera, rig.controls.target, rig.pixelArt.artPerMetre);
    setRidgeLight(rig.pixelArt.outlineUniforms, rig.camera, lighting.sunAxis, lighting.sun.color);
    if (sunbeams && clockState && elapsed - sunCheckedAt >= SUN_REFRESH_SECONDS) {
      isBusy = true;
      sunCheckedAt = elapsed;
      sun = sunBeamsOf(registry.blocks, clockState, lighting.sunAxis);
      sunbeams.update(sun.beams, sun.axis, sun.strength, sun.colour, clockState.sunElevation >= MIN_ELEVATION);
      if (roof && refreshPlayArea(false)) {
        refreshFireflies();
        rebuildLocalLights();
      }
    }
    const moteTime = motesTwos.advance(elapsed);
    if (moteTime !== null) {
      if (hasFlicker && !stillMotion.matches) localLights?.flicker(moteTime);
      rayDust?.update(moteTime, sun, sun.colour);
      motes?.update(moteTime, clockState?.daylight ?? 1, sun);
      halos?.update(haloSources({ blocks: registry.blocks, lampLights, screens, screensOn: hasRoomLights || (clockState?.isOfficeHours ?? false), monitors: viewer.roomLights?.monitors }), moteTime, nightTint);
    }
    const stepsStarted = performance.now();
    events.dispatchEvent({ type: 'frame', elapsed });
    const stepsMs = performance.now() - stepsStarted;
    if (sunbeams) sunbeams.setDensity(rig.pixelArt.displayedArtPerMetre);
    if (roof?.layout) updateCoverFade(dt);
    updateFireflies(elapsed, clockState?.sunElevation ?? 0);
    // The roof's water mirror is drawn first: its draws count in the frame's total.
    rig.renderer.info.reset();
    const roofStarted = performance.now();
    const isMirrorDrawn = roof && clockState ? roof.update(elapsed, clockState, isFrameDrawn) : false;
    let isScreen = false;
    if (isFrameDrawn) {
      const logicMs = performance.now() - frameStarted, roofMs = performance.now() - roofStarted;
      rig.render(isMirrorDrawn);
      const draws = renderer.info.render.calls;
      isBusy ||= isCanvas || performance.now() - frameStarted >= SCREEN_FRAME_BUDGET_MS
        || renderer.info.programs.length !== startedPrograms
        || renderer.info.memory.textures !== startedTextures || renderer.info.memory.geometries !== startedGeometries;
      events.dispatchEvent({ type: 'rendered', elapsed, time, draws, isBusy, workMs: performance.now() - frameStarted, logicMs, stepsMs, roofMs });
      isScreen = renderer.info.render.calls > draws;
    }
    if (time !== undefined && pace === 'draw') onRendered?.(time, renderer.info.render.calls, { isScreen, isCanvas });
    isCanvas = false;
  }

  function withNightEmitters(run) {
    try {
      setLocalClock(0, !screensOn, 1, CEILING_SWITCH_MINUTES);
      updateFireflies(0, WARMUP_NIGHT_ELEVATION);
      return roof ? roof.withNight(run) : run();
    } finally {
      setLocalClock(clockState?.daylight ?? 1, screensOn || hasRoomLights, nightTint, darkMinutesOf(clockState));
      updateFireflies(0, clockState?.sunElevation ?? 0);
    }
  }

  const viewer = {
    scene,
    rig,
    registry,
    lighting,
    elevator,
    /** Squares of the roof's props, which a walking figure must go round. */
    walkProps: () => (roof?.layout ? roofProps(roofScenery(roof.layout)) : []),
    tour,
    events,
    get wallMode() { return wallMode; },
    get isNight() { return clockState?.daylight === 0; },
    get lightMode() { return lightMode; },
    get clockState() { return clockState; },
    get screensOn() { return screensOn; },
    figureSpace,
    patchLocalReceiver: localLights?.patchLambert,
    localLights,
    /** Set by installRoomLights. */
    roomLights: null,
    get saturation() { return getSaturation(); },
    setLightMode,
    setSaturation,
    updateClock,
    /** Lights the shrine for the ritual above the darkness of the sky, with a brief lift on its first answer. */
    setRitualGlow: (glow, answer = 0) => roof?.setRitualGlow(glow, answer),
    setCrowd: (count) => roof?.setCrowd(count),
    setChessMoves: (moves) => roof?.setChessMoves(moves),
    /** The middle of the garden's chess board, or null without one. */
    get chessBoard() { return roof?.layout?.spots.chess ?? null; },
    mapChanged,
    installModels,
    hasTour,
    hasGrass: isGrassOn,
    /** On a TV, whose browser cannot afford more: whether a place on the floor may show now. Elsewhere everything may. */
    isInView: position => !isTv || isNearView(position),
    get isTrailVisible() { return trailPath.visible; },
    get pinsVisible() { return pinsVisible; },
    setWallMode,
    setNight,
    setTrailVisible,
    setPinsVisible,
    toScreen,
    serializeView: () => serializeView(viewer),
    applyView: (view) => applyView(viewer, view),
    /** Prepare the default look before starting the sampler and render loop. */
    async precompileShaders(warmScreen, extraObjects = [], timeoutMs) {
      if (!isDrawing) return;
      await precompileScene(scene, rig, lighting, registry, () => screensOn,
        () => drawWarmup(warmScreen, extraObjects), { textures: localLights?.textures(), withNightEmitters, timeoutMs });
    },
    watchCanvasTextures,
    /** @param {(time: number) => 'draw' | 'update' | 'skip'} pace asked on each animation frame: draw it, only move the office, or do nothing */
    setFramePace(pace) { framePace = pace; },
    start(callback) { onRendered = callback; animate(); }
  };
  return viewer;
}
