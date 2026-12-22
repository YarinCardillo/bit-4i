import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MAT } from '../scene/materials.js';
import { organicAssets } from '../scene/organic.js';
import { addPart } from '../scene/parts.js';
import { CART_LEAD, CART_LENGTH, CART_WIDTH, DRONE_SHAPE, characterStates } from '../shared/characters.js';
import { FIGURE_PERSON_RADIUS } from '../shared/agent-look.js';
import { createFigureSpace } from './figure-space.js';
import { createHuman } from './human.js';
import { createSpring } from './spring.js';
import { createTwos } from './twos.js';

// She is one of the office people's models (people.json) in work clothes: the materials of her top and trousers recoloured.
const CLEANER_MODEL = 'person_ponytail';
const WORK_CLOTHES = { top: '#98cee2', bottom: '#394552' };
const CLEANER_BODY = { radius: FIGURE_PERSON_RADIUS * 0.92, top: 1.7 };
/** The body and the cart she pushes, as the figure space measures them. */
export const CLEANER_SHAPE = [
  CLEANER_BODY,
  { radius: Math.hypot(CART_WIDTH / 2, CART_LENGTH / 2), lead: CART_LEAD, top: 1.07 }
];
const CLOCK_JUMP_MS = 1000;

function cleanerFigure() {
  const cleaner = new THREE.Group(), cart = new THREE.Group();
  cleaner.name = 'cleaner';
  cleaner.userData.isCharacter = true;
  cart.name = 'cart';
  cart.position.z = CART_LEAD;
  addPart(cart, MAT.greyMetal, CART_WIDTH, 0.08, CART_LENGTH, 0, 0.14, 0);
  addPart(cart, MAT.binYellow, 0.32, 0.3, 0.26, 0, 0.33, 0.1);
  addPart(cart, MAT.chairBlack, 0.3, 0.46, 0.18, 0, 0.41, -0.13);
  addPart(cart, MAT.greyMetal, 0.04, 0.9, 0.04, 0.16, 0.62, 0.12);
  for (const x of [-0.16, 0.16]) {
    addPart(cart, MAT.greyMetal, 0.035, 0.65, 0.035, x, 0.48, -0.22);
    for (const z of [-0.18, 0.18]) addPart(cart, MAT.chairBlack, 0.08, 0.12, 0.1, x, 0.06, z);
  }
  addPart(cart, MAT.greyMetal, 0.35, 0.04, 0.04, 0, 0.8, -0.22);
  cleaner.add(cart);
  return cleaner;
}

/** She is added once the models are loaded: until then, or without them, only her cart is drawn. */
function dressCleaner(cleaner) {
  const gltf = organicAssets()?.people?.[CLEANER_MODEL];
  if (!gltf || cleaner.userData.human) return;
  const human = createHuman({ gltf, material: MAT.person, name: 'cleaner-person', recolour: WORK_CLOTHES });
  cleaner.userData.human = human;
  cleaner.add(human.root);
}

function droneFigure() {
  const drone = new THREE.Group();
  drone.name = 'drone';
  addPart(drone, MAT.whiteFurn, 0.26, 0.14, 0.32);
  for (const z of [-0.12, 0.12]) {
    addPart(drone, MAT.greyMetal, 0.48, 0.04, 0.045, 0, 0.02, z);
    for (const x of [-0.23, 0.23]) {
      addPart(drone, MAT.darkMetal, 0.19, 0.025, 0.06, x, 0.055, z);
    }
  }
  const lamp = new THREE.MeshBasicMaterial({ color: '#b7f5e1' });
  addPart(drone, lamp, 0.09, 0.045, 0.02, 0, 0, 0.16, false);
  mergeByMaterial(drone);
  return drone;
}

/** One mesh per material in place of the group's parts: fewer draws, the same look. */
function mergeByMaterial(group) {
  const parts = [...group.children];
  group.clear();
  for (const material of new Set(parts.map(part => part.material))) {
    const own = parts.filter(part => part.material === material);
    for (const part of own) part.updateMatrix();
    const mesh = new THREE.Mesh(mergeGeometries(own.map(part => part.geometry.clone().applyMatrix4(part.matrix))), material);
    Object.assign(mesh, { castShadow: own[0].castShadow, receiveShadow: true });
    group.add(mesh);
  }
}

// Starting values from t3ssel8r's notes: the body anticipates and settles (zeta 0.5, r -2), the
// turn is critically damped. The frequencies are high so a walker keeps to its path within a few
// centimetres; the spring only gives weight to starts, stops and corners.
const BODY_SPRING = { f: 6, zeta: 0.5, r: -2 };
const TURN_SPRING = { f: 2.5, zeta: 1, r: 0 };
const springs = new WeakMap();

function place(group, state, dt, reducedMotion, space, shape, hasBodySpring = true) {
  const wasVisible = group.visible;
  group.visible = Boolean(state);
  if (!state) return true;
  group.userData.activity = state.activity;
  const at = [state.x, state.y, state.z];
  if (!springs.has(group)) {
    springs.set(group, { body: hasBodySpring ? createSpring(BODY_SPRING, at) : null,
      turn: createSpring(TURN_SPRING, [state.heading]) });
  }
  const { body, turn } = springs.get(group);
  if (!wasVisible || reducedMotion) {
    body?.reset(at);
    turn.reset([state.heading]);
  } else {
    // Whatever else turned the figure is the truth: carry on from there.
    if (turn.value[0] !== group.rotation.y) turn.reset([group.rotation.y]);
    const heading = turn.value[0];
    const delta = state.heading - heading;
    const [next] = turn.update(dt, [heading + Math.atan2(Math.sin(delta), Math.cos(delta))]);
    // A turn stays under one revolution per second, as before the spring.
    const limit = 2 * Math.PI * dt;
    if (Math.abs(next - heading) > limit) turn.reset([heading + Math.sign(next - heading) * limit]);
    body?.update(dt, at);
  }
  // Keep the flight's fractional position through projection onto the snapped art grid.
  group.position.set(...(body?.value ?? at));
  group.rotation.y = turn.value[0];
  if (space.place(group, shape)) return true;
  // A spring can cut a corner. Retry the point on the route before making the figure wait.
  group.position.set(...at);
  group.rotation.y = state.heading;
  const isPlaced = space.place(group, shape);
  if (group.visible) {
    body?.reset(group.position.toArray());
    turn.reset([group.rotation.y]);
  }
  return isPlaced;
}

/**
 * Install the figures on the default viewer's existing frame loop. getTime() gives the instant the
 * map shows; without it, time (or now) advanced by the frame clock.
 * @param {any} viewer
 * @param {any} initialMap
 * @param {{ time?: Date, getTime?: () => Date, forceActive?: boolean }} [options]
 */
export function installCharacters(viewer, initialMap, { time, getTime, forceActive = false } = {}) {
  const cleaner = cleanerFigure(), drone = droneFigure();
  const space = viewer.figureSpace ?? createFigureSpace(initialMap);
  cleaner.visible = drone.visible = false;
  viewer.scene.add(cleaner, drone);
  const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  let map = initialMap, revision = Symbol(), previousFrame = 0, previousStep = 0, previousTime, previousStepTime, idleMinute;
  let cleanerDelay = 0, droneDelay = 0;
  const twos = createTwos();
  function step({ elapsed }) {
    if (document.hidden) return;
    const held = twos.advance(elapsed);
    const now = getTime ? +getTime() : time ? +time + elapsed * 1000 : Date.now();
    const minute = Math.floor(now / 60000);
    if (minute === idleMinute && !forceActive && !preference.matches) return;
    const delta = now - (previousTime ?? now);
    const isClockJump = delta < 0 || delta > CLOCK_JUMP_MS;
    const reducedMotion = preference.matches;
    if (isClockJump || reducedMotion) cleanerDelay = droneDelay = 0;
    const options = { forceActive, reducedMotion, revision };
    const states = characterStates(map, new Date(now), options);
    const droneState = states.drone && droneDelay ? characterStates(map, new Date(now - droneDelay), options).drone : states.drone;
    // The drone flies on every frame; the cleaner walks on the held steps.
    const droneFits = place(drone, droneState, elapsed - previousFrame, reducedMotion || isClockJump, space, DRONE_SHAPE, false);
    previousFrame = elapsed;
    previousTime = now;
    if (!states.drone || reducedMotion) droneDelay = 0;
    else if (!droneFits && !isClockJump) droneDelay += delta;
    if (held !== null) {
      const cleanerState = states.cleaner && cleanerDelay ? characterStates(map, new Date(now - cleanerDelay), options).cleaner : states.cleaner;
      dressCleaner(cleaner);
      const cleanerFits = place(cleaner, cleanerState, elapsed - previousStep, reducedMotion || isClockJump, space, CLEANER_SHAPE);
      cleaner.userData.human?.pose(cleanerState ?? { activity: 'paused' }, reducedMotion ? 0 : held);
      // Keep retrying the blocked step, so an occupied lane cannot be skipped by the office clock.
      if (!states.cleaner || reducedMotion) cleanerDelay = 0;
      else if (!cleanerFits && !isClockJump) cleanerDelay += now - (previousStepTime ?? now);
      previousStepTime = now;
      // The cleaner parts the grass tufts as she walks by them.
      if (viewer.hasGrass) viewer.scene.getObjectByName('grass')?.userData.setPushers(cleaner.visible ? [cleaner.position] : []);
      previousStep = elapsed;
    }
    const isDocked = droneState?.activity === 'docked' && drone.visible && drone.position.distanceToSquared(droneState) < 1e-6;
    if (isDocked && states.drone?.activity === 'docked') droneDelay = 0;
    idleMinute = !reducedMotion && !cleaner.visible && !states.cleaner && !droneDelay && isDocked ? minute : undefined;
  }
  viewer.events.addEventListener('frame', step);
  function mapChanged(next) {
    revision = Symbol();
    twos.reset();
    map = next;
    if (!viewer.figureSpace) space.mapChanged(next);
    idleMinute = undefined;
    cleanerDelay = droneDelay = 0;
  }
  return { cleaner, drone, mapChanged };
}
