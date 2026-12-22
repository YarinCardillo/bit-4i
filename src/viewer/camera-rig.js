// Renderer, the near-isometric camera (a narrow perspective), the pixel-art low-resolution
// pipeline, camera glides and keyboard flight (WASD, arrows, Space/C, Q/E).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { MAP_VIEW_DIRECTION } from '../shared/map-view.js';
import { createGlideSpring } from './spring.js';
import { createPixelArt, installStepZoom, MIN_DENSITY, overviewDensity, stepDensity } from './pixel-art.js';
import { createViewportPan } from './viewport-pan.js';

// A face's view-space up component above which it counts as a top lip (tops sit near 0.75 here).
const TOP_LIP_MIN_UP = 0.6;
/** The fixed direction from the target to the camera; batching sorts and merges glass along it. */
export const VIEW_FROM = Object.freeze(new THREE.Vector3(...MAP_VIEW_DIRECTION).normalize());

const DEFAULT_NEAR = 0.4;
const DEFAULT_FAR = 300;
const DEPTH_PADDING = 2; // covers the pixel snap and small shader-driven displacements

/**
 * Fit the depth interval to the scene's height slab. Orthographic rays are parallel, so only
 * the top and bottom of the view contribute to the range, even when panning away from the roof.
 * @param {THREE.OrthographicCamera} camera
 * @param {{ min: number, max: number }} height
 */
export function fitMapDepth(camera, { min, max }) {
  camera.updateMatrixWorld();
  const [, , , , , upY, , , , towardY] = camera.matrixWorld.elements;
  if (towardY <= 0 || !Number.isFinite(min) || !Number.isFinite(max)) return;
  const bottomY = camera.position.y + upY * camera.bottom;
  const topY = camera.position.y + upY * camera.top;
  const near = Math.max(DEFAULT_NEAR, (bottomY - max) / towardY - DEPTH_PADDING);
  const far = Math.max(near + DEPTH_PADDING, (topY - min) / towardY + DEPTH_PADDING);
  if (camera.near === near && camera.far === far) return;
  camera.near = near;
  camera.far = far;
  camera.updateProjectionMatrix();
}

// Release inertia: velocity from the last stretch of the drag, exponential decay, stops below a
// speed in art pixels per second (about half a second from a fast swipe).
const FLICK_WINDOW_MS = 80;
const FLICK_DECAY_SECONDS = 0.12;
const FLICK_STOP_ART_PX_PER_SECOND = 20;
// A press that moves less than this is a tap, not a drag of the map.
const DRAG_SLOP_PX = 6;
const FOLLOW_GLIDE_SECONDS = 0.45;
// A followed point farther than this (first sight, a hop) is reached with a glide, not a cut.
const FOLLOW_JUMP_METRES = 1.5;

/** @type {[number, number, number]} */
const HOME_POSITION = [-22, 42, 46];
/** @type {[number, number, number]} */
const HOME_TARGET = [0, 1, 0]; // until the building is measured

/**
 * @param {HTMLElement} container element that receives the canvas
 * @param {THREE.Scene} scene
 * @param {{ isSmooth?: boolean, dprCap?: number, isTv?: boolean }} [passes] rendering options
 */
export function createCameraRig(container, scene, passes = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.BasicShadowMap; // Crisp pixel-art hard shadows
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  const angleOffset = VIEW_FROM.clone().setLength(70);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, DEFAULT_NEAR, DEFAULT_FAR);
  camera.position.set(...HOME_POSITION);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(...HOME_TARGET);
  // With pixel art the pan is ours (1:1 under the finger, inertia on release): no damping.
  controls.enableDamping = false;
  controls.dampingFactor = 0.09;
  controls.maxPolarAngle = Math.PI * 0.485;
  controls.minDistance = 3.5;
  controls.maxDistance = 135;
  // Touch works like a map: one finger pans along the floor, two fingers pinch and turn.
  controls.touches = { ONE: /** @type {any} */ (-1), TWO: THREE.TOUCH.DOLLY_ROTATE };
  // The mouse the same way: left drag pans, right drag turns (OrbitControls turns on Shift + left).
  controls.mouseButtons = { LEFT: /** @type {any} */ (-1), MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
  controls.screenSpacePanning = false;
  // Fit the initial or restored view at the same angle used when panning and zooming.
  camera.position.copy(controls.target).add(angleOffset);
  controls.enableRotate = false;
  controls.enableZoom = false;
  controls.enablePan = false; // the map's drag and pinch handlers own translation and zoom
  controls.update();
  const pixelArt = createPixelArt(renderer, container, camera, undefined, passes);
  // As in t3ssel8r's scenes, light edges sit on the top lips of ledges, not on vertical corners.
  pixelArt.outlineUniforms.minRidgeUp.value = TOP_LIP_MIN_UP;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const bounds = new THREE.Box3();
  const nextBounds = new THREE.Box3();
  const footprint = new THREE.Box3();
  const nextFootprint = new THREE.Box3();
  const viewportPan = createViewportPan();
  const nextTarget = new THREE.Vector3();
  const depthBounds = new THREE.Box3();
  const updateDepth = () => {
    if (camera instanceof THREE.OrthographicCamera) {
      fitMapDepth(camera, { min: depthBounds.min.y, max: depthBounds.max.y });
    }
  };
  function setPose(target) {
    controls.target.copy(target);
    if (!bounds.isEmpty()) viewportPan.constrain(controls.target);
    camera.position.copy(controls.target).add(angleOffset);
    controls.update();
    camera.updateMatrixWorld();
  }
  const widest = () => bounds.isEmpty() ? MIN_DENSITY : overviewDensity(bounds, camera,
    { width: pixelArt.viewport.width / pixelArt.fine, height: pixelArt.viewport.height / pixelArt.fine });
  function zoom(direction) {
    cancelGlide();
    const minimum = widest();
    const next = stepDensity(pixelArt.pixelsPerMetre, direction, minimum);
    // At the farthest step the zoom simply stops; it no longer glides to the building's centre.
    if (next === pixelArt.pixelsPerMetre) return;
    pixelArt.setDensity(next, !motion.matches);
    controls.dispatchEvent({ type: 'change' });
  }

  function applyPixelResolution() {
    return pixelArt.resize();
  }
  window.addEventListener('resize', applyPixelResolution);

  // Smooth camera glide (damped spring) towards a destination; any manual input cancels it.
  let camAnim = null;

  function startGlide(endPos, endTarget, duration, density = pixelArt.startDensity) {
    endPos = endTarget.clone().add(angleOffset);
    pixelArt.setDensity(density, !motion.matches);
    if (motion.matches) { cancelGlide(); setPose(endTarget); return; }
    flick = null;
    camAnim = {
      startPos: camera.position.clone(),
      startTarget: controls.target.clone(),
      endPos,
      endTarget,
      spring: createGlideSpring(duration)
    };
  }

  // Follow: the view centre stays on a moving point until a manual pan or another glide.
  let followed = null; // { getPoint, onEnd, isNew }
  const followTarget = new THREE.Vector3();

  function unfollow() {
    const ended = followed;
    followed = null;
    ended?.onEnd();
  }

  function follow(getPoint, onEnd) {
    unfollow();
    followed = { getPoint, onEnd, isNew: true };
  }

  function stepFollow() {
    const point = followed.getPoint();
    if (!point) return;
    viewportPan.constrain(followTarget.copy(point).setY(0));
    if (camAnim) {
      camAnim.endTarget.copy(followTarget);
      camAnim.endPos.copy(followTarget).add(angleOffset);
    } else if (followed.isNew || followTarget.distanceTo(controls.target) > FOLLOW_JUMP_METRES) {
      startGlide(null, followTarget.clone(), FOLLOW_GLIDE_SECONDS, pixelArt.pixelsPerMetre);
    } else setPose(followTarget);
    followed.isNew = false;
  }

  function glideTo(endPos, endTarget, duration, density) {
    unfollow();
    startGlide(endPos, endTarget, duration, density);
  }

  const middle = () => bounds.isEmpty() ? new THREE.Vector3(...HOME_TARGET) : bounds.getCenter(new THREE.Vector3());

  function glideHome() {
    glideTo(null, middle(), 0.45, widest());
  }

  function cancelGlide() {
    camAnim = null;
    flick = null;
  }

  // One finger or the left mouse button drags the map: the floor point under the pointer stays
  // under it (no damping); on release a short inertia carries on with the last speed.
  const raycaster = new THREE.Raycaster();
  const floorPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0));
  const canvas = renderer.domElement;
  let drag = null; // { id, anchor, travelled, samples: [{ t, p }] }
  let flick = null; // world velocity in metres per second

  function floorUnder(event) {
    const rect = canvas.getBoundingClientRect();
    raycaster.setFromCamera(new THREE.Vector2(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1), camera);
    return raycaster.ray.intersectPlane(floorPlane, new THREE.Vector3());
  }

  function panBy(delta) {
    if (!bounds.isEmpty()) {
      viewportPan.constrain(nextTarget.copy(controls.target), delta);
      delta.copy(nextTarget).sub(controls.target);
    }
    camera.position.add(delta);
    controls.target.add(delta);
    camera.updateMatrixWorld();
  }

  // While the editor edits, a plain drag belongs to its selection rectangle: the map then pans
  // with the middle button or Space + drag (two fingers on a phone, as always).
  let isPlainDragPanning = true;
  /** Whether this press drags the map in the current mode. */
  function startsPan(e) {
    if (!controls.enabled) return false;
    if (e.pointerType !== 'mouse') return isPlainDragPanning;
    if (e.shiftKey || e.ctrlKey || e.metaKey) return false;
    return isPlainDragPanning ? e.button === 0 : e.button === 1 || (e.button === 0 && Boolean(keys['Space']));
  }

  canvas.addEventListener('pointerdown', (e) => {
    flick = null;
    if (drag) { drag = null; return; } // a second finger hands off to the pinch gesture
    if (e.pointerType === 'touch' && !e.isPrimary) return;
    if (!startsPan(e)) return;
    camera.updateMatrixWorld();
    floorPlane.constant = -controls.target.y;
    const anchor = floorUnder(e);
    if (!anchor) return;
    drag = { id: e.pointerId, x: e.clientX, y: e.clientY, anchor, travelled: new THREE.Vector3(), samples: [{ t: e.timeStamp, p: new THREE.Vector3() }] };
    canvas.setPointerCapture(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.id || !controls.enabled) return;
    const hit = floorUnder(e);
    if (!hit) return;
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > DRAG_SLOP_PX) unfollow();
    const delta = drag.anchor.clone().sub(hit);
    panBy(delta);
    drag.anchor.copy(hit).add(delta); // consume resisted travel, so reversing the drag releases the edge
    drag.travelled.add(delta);
    drag.samples.push({ t: e.timeStamp, p: drag.travelled.clone() });
  });
  function releaseDrag(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const { samples } = drag;
    drag = null;
    const cutoff = e.timeStamp - FLICK_WINDOW_MS;
    const last = samples.at(-1);
    const base = samples.findLast((s) => s.t < cutoff) ?? samples[0];
    if (e.type !== 'pointerup' || motion.matches || last.t < cutoff || last.t <= base.t) return;
    flick = last.p.clone().sub(base.p).divideScalar((last.t - base.t) / 1000);
  }
  canvas.addEventListener('pointerup', releaseDrag);
  canvas.addEventListener('pointercancel', releaseDrag);

  function stepFlick(dt) {
    panBy(flick.clone().multiplyScalar(dt));
    flick.multiplyScalar(Math.exp(-dt / FLICK_DECAY_SECONDS));
    if (flick.length() * pixelArt.pixelsPerMetre < FLICK_STOP_ART_PX_PER_SECOND) flick = null;
  }

  renderer.domElement.addEventListener('wheel', () => {
    camAnim = null;
  }, { passive: true });

  if (pixelArt) installStepZoom(canvas, controls, zoom, (previous, current) => {
    floorPlane.constant = -controls.target.y;
    const before = floorUnder(previous), after = floorUnder(current);
    if (before && after) panBy(before.sub(after));
  });

  // Keyboard flight
  const keys = {};
  const fwdVec = new THREE.Vector3();
  const rightVec = new THREE.Vector3();
  const upAxis = new THREE.Vector3(0, 1, 0);

  function updateKeyboardNavigation(dt) {
    const moveSpeed = (keys['ShiftLeft'] || keys['ShiftRight'] ? 24 : 13) * dt;

    camera.getWorldDirection(fwdVec);
    fwdVec.y = 0;
    if (fwdVec.lengthSq() < 0.0001) fwdVec.set(0, 0, -1);
    fwdVec.normalize();

    rightVec.crossVectors(fwdVec, upAxis).normalize();

    let moved = false;
    const delta = new THREE.Vector3();

    if (keys['KeyW'] || keys['ArrowUp']) { delta.addScaledVector(fwdVec, moveSpeed); moved = true; }
    if (keys['KeyS'] || keys['ArrowDown']) { delta.addScaledVector(fwdVec, -moveSpeed); moved = true; }
    if (keys['KeyD'] || keys['ArrowRight']) { delta.addScaledVector(rightVec, moveSpeed); moved = true; }
    if (keys['KeyA'] || keys['ArrowLeft']) { delta.addScaledVector(rightVec, -moveSpeed); moved = true; }

    if (moved) {
      unfollow();
      panBy(delta);
      // Clamp target elevation softly so user never gets lost underground
      if (controls.target.y < 0.2) {
        const diff = 0.2 - controls.target.y;
        controls.target.y += diff;
        camera.position.y += diff;
      }
    }
  }

  /** Advances the glide, or keyboard flight when no glide is running. */
  function step(dt) {
    pixelArt.step(dt, motion.matches);
    if (camAnim) {
      const [progress] = camAnim.spring.update(dt, [1]);
      const isDone = motion.matches || camAnim.spring.isAtRest([1]);
      const ease = isDone ? 1 : progress;
      camera.position.lerpVectors(camAnim.startPos, camAnim.endPos, ease);
      controls.target.lerpVectors(camAnim.startTarget, camAnim.endTarget, ease);
      if (isDone) camAnim = null;
    } else {
      if (flick) stepFlick(dt);
      updateKeyboardNavigation(dt);
    }
    if (followed) stepFollow();
    if (!bounds.isEmpty()) {
      viewportPan.constrain(nextTarget.copy(controls.target));
      camera.position.add(nextTarget.sub(controls.target));
      controls.target.add(nextTarget);
    }
  }

  return {
    renderer,
    controls,
    /** Unit vector toward the camera; fixed while pixel art disables rotation. */
    viewFrom: angleOffset.clone().normalize(),
    camera,
    keys,
    startsPan,
    get isPlainDragPanning() { return isPlainDragPanning; },
    set isPlainDragPanning(value) {
      isPlainDragPanning = value;
      controls.touches.TWO = value ? THREE.TOUCH.DOLLY_ROTATE : THREE.TOUCH.DOLLY_PAN; // Modifica: two fingers pan
      controls.mouseButtons.MIDDLE = value ? THREE.MOUSE.DOLLY : /** @type {any} */ (-1); // in Modifica the middle button only pans (above)
    },
    pixelArt,
    zoom,
    setPose,
    get overviewDensity() { return widest(); },
    /** The office sets the overview; the office plus the roof footprint bound where the view centre can go. */
    setBuilding(group, roofBounds) {
      nextBounds.setFromObject(group);
      nextFootprint.copy(nextBounds);
      if (roofBounds) nextFootprint.union(roofBounds);
      if (bounds.equals(nextBounds) && footprint.equals(nextFootprint)) return;
      bounds.copy(nextBounds);
      footprint.copy(nextFootprint);
      viewportPan.setBounds(footprint);
    },
    refreshDepthBounds() {
      depthBounds.setFromObject(scene);
      updateDepth();
    },
    updateDepth,
    get pixelScale() { return pixelArt.k; },
    get isGliding() { return camAnim !== null; },
    applyPixelResolution,
    glideTo,
    glideHome,
    /** The middle of the building, on its floor. */
    get middle() { return middle().setY(0); },
    get isFollowing() { return followed !== null; },
    follow,
    unfollow,
    cancelGlide,
    step,
    render(keepCounts = false) { pixelArt.render(scene, keepCounts); }
  };
}
