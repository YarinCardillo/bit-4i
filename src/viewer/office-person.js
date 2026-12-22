// A person of the office at their desk, getting up for a break, and coming and going by the elevator: a skinned Blender
// person drawn in place of the placed figure, whose block stays as the pick target (an invented worker has none: they sit
// on a chair, office-workers.js). Their day is a pure function of the map and the time (receptionist-day.js), so every
// viewer and the TV see the same thing. The receptionist (receptionist.js), the colleagues (colleagues.js) and the staff
// (office-staff.js) are the roles.
import * as THREE from 'three';
import people from '../data/people.json' with { type: 'json' };
import { MAT } from '../scene/materials.js';
import { organicAssets } from '../scene/organic.js';
import { FIGURE_PERSON_RADIUS } from '../shared/agent-look.js';
import { LIFT_DOOR, RIDE_SECONDS } from '../shared/elevator.js';
import { mugOf, STEAM_SECONDS } from '../shared/mug-day.js';
import { mugSpotOf } from '../shared/mug-spot.js';
import { breakSeconds, partOfDay, dayState, startBackSeconds } from '../shared/receptionist-day.js';
import { createHuman } from './human.js';
import { TWOS_HZ, createTwos } from './twos.js';

const SEAT_TOP = 0.48; // the chair's cushion
const BEHIND_FIGURE = 0.1; // the placed figure sat this far ahead of the chair's centre
const AT_DOOR = 0.5; // metres
export const TURN_PER_STEP = 2 * Math.PI / TWOS_HZ; // one turn per second, as the other walkers

const STANDING = { activity: 'standing', seated: 0 };
/** How often somebody who sits is posed: typing needs no more. Who walks is posed at TWOS_HZ. */
export const SEATED_HZ = 5;
/** How often somebody the TV cannot see is looked after: enough to be where they should when the view comes to them. */
export const UNSEEN_HZ = 2;

// What a walk can last at most, in seconds, before the map's longest way is done: a part of the day whose end is past
// its bound needs no route at all (the person sits or is gone), so a page opened at 11:00 finds none.
// shortcut: sized for offices/demo (test: office-day), a map with longer ways shows its walkers seated late; raise it then.
export const MAX_WALK_SECONDS = 150;
const DEFER = Symbol('defer');
const ROUNDING = 1e-6; // seconds past the ride: a hair short of its end they would be riding still, with no place to be

// One route search per frame over all the people of a viewer: the others wait for the next frame.
const searchedAt = new WeakMap();
export const takeTurn = (events, elapsed) => searchedAt.get(events) === elapsed ? false : (searchedAt.set(events, elapsed), true);

const PATIENCE = 1.5; // seconds
const FARTHEST_STEP = 1; // metres: past it somebody is put where they are by now (the TV's view has just come to them), and waits for nobody
/**
 * Takes a step already written to a figure's position: whoever is in the way is waited for a moment, then squeezed past,
 * or two who meet in a corridor would wait for each other for ever. Returns the seconds lost,
 * out of `lapse`, the seconds since the step before.
 * @param {any} viewer
 */
export function createStep(viewer) {
  let blocked = 0;
  return (root, lapse) => {
    const { x, y, z } = root.position;
    if (!viewer.figureSpace || viewer.figureSpace.place(root)) {
      blocked = 0;
      return 0;
    }
    blocked += lapse;
    if (root.visible && blocked < PATIENCE && Math.hypot(x - root.position.x, z - root.position.z) < FARTHEST_STEP) return lapse;
    viewer.figureSpace.remove(root);
    root.visible = true;
    root.position.set(x, y, z);
    return 0;
  };
}

const towards = (value, target, step) => value + Math.max(-step, Math.min(step, target - value));

/**
 * @typedef {object} Role
 * @property {string} [key] the model's key in people.json (the model is person_<key>)
 * @property {{ name: string, seatHeight: number, seatForward: number, walkSpeed: number }} [own] a model of the office with its measures, instead of `key`
 * @property {string} name the figure's name in the scene
 * @property {(entry: any) => boolean} [matches] which placed person is this one (or `entryOf`)
 * @property {Record<string, string>} [recolour] colours for the model's skin, hair, top and bottom materials
 * @property {ReturnType<typeof import('./crowd.js').createCrowd> } [crowd] draws them in one mesh with the others (crowd.js)
 * @property {number} [hz] how often they are posed (twos.js) while they sit or stand still; the walkers are posed at TWOS_HZ
 * @property {number} [phase] seconds their steps are offset by, so that a crowd is not all posed on one frame
 * @property {(map: any) => any} [entryOf] the map entry they sit at, when `matches` cannot find it: { id, chairId } for an
 *   invented worker, who sits on the chair block `chairId` and has no block of their own
 * @property {number | ((part: { date: string, start: number }) => number)} [standSeconds] the longest they stand at the end of a break (of the break at `part`)
 * @property {(date: string, start: number) => boolean} [isCoffee] whether the break that starts then is for a coffee: it ends with a mug on the desk
 * @property {{ slot: (id: string) => any }} [mugs] where their mug is drawn (office-mugs.js)
 * @property {(date: string) => { start: number, end: number, breaks: number[], lunch?: { out: number, back: number }, offset?: number } | null} hoursOf
 * @property {(map: any, blocks: THREE.Object3D[], seat: { x: number, z: number }, turn: number) => any} [routesOf] their ways from the chair:
 *   toLift, floorAt, and what `breakOf` needs
 * @property {(ways: any, part: { date: string, start: number }) => { routes: any, stand?: { seconds: number, activity: 'smoking' | 'standing' } }} [breakOf]
 *   the way and the stand of the break that starts at `part`
 * @property {(options: { scene: THREE.Scene, camera: any, material: THREE.Material, root: THREE.Object3D }) => any} [createCigarette]
 */

/**
 * Install on the default look's frame loop. Without the model nothing is drawn.
 * @param {any} viewer
 * @param {any} initialMap
 * @param {Role} role
 * @param {{ getTime?: () => Date }} [options] the instant the map shows
 */
export function installOfficePerson(viewer, initialMap, role, { getTime = () => new Date() } = {}) {
  const { registry, scene, events } = viewer;
  const { seatHeight, seatForward, walkSpeed } = role.own ?? people[role.key], model = role.own?.name ?? `person_${role.key}`;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const twos = createTwos(role.hz), takeStep = createStep(viewer);
  const stands = ({ date, start }) => typeof role.standSeconds === 'function' ? role.standSeconds({ date, start }) : role.standSeconds ?? 0;
  // A coffee's steam is told from the walk back: the way stays known until it has stopped.
  const boundOf = (name, part) => name === 'arrival' ? RIDE_SECONDS + MAX_WALK_SECONDS : name === 'departure' ? MAX_WALK_SECONDS
    : 2 * MAX_WALK_SECONDS + stands(part) + (mugSlot && role.isCoffee?.(part.date, part.start) ? STEAM_SECONDS : 0);
  const mugSlot = role.mugs?.slot(role.name), current = { name: 'away', date: '', start: 0, elapsed: 0 };
  const trip = { key: '', isKnown: false, returnAt: 0, backAt: 0 };
  const isCoffeeAt = start => role.isCoffee(current.date, start);
  let person = null, block = null, isStanding = false, isOnChair = false, map = initialMap;
  // Their routes, found when first needed after an edit (`searched` says which); seconds they are behind the clock (they waited for someone or for the lift).
  let ways, waited = 0, steppedAt = 0, lapse = 0, isRiding = false, hasPosed = false, activity, part, rodeIn;
  const searched = new Set();

  function createPerson() {
    const human = createHuman({ gltf: organicAssets().people[model], material: MAT.person, name: role.name, recolour: role.recolour, crowd: role.crowd });
    scene.add(human.root);
    return { ...human, cigarette: role.createCigarette?.({ scene, camera: viewer.rig?.camera, material: MAT.person, root: human.root }) };
  }

  function seat() {
    block.updateWorldMatrix(true, false);
    if (isStanding) return new THREE.Vector3().applyMatrix4(block.matrixWorld);
    return new THREE.Vector3(0, SEAT_TOP - seatHeight, seatForward - (isOnChair ? 0 : BEHIND_FIGURE)).applyMatrix4(block.matrixWorld);
  }

  /** Their state now, or DEFER when a route must be found and another person found one in this frame. */
  function currentState(frame) {
    const now = partOfDay(getTime(), role.hoursOf), { name, elapsed } = now;
    const key = `${name}${now.start} ${now.date}`;
    if (key !== part) {
      waited = 0;
      rodeIn = undefined;
    }
    part = key;
    if (now.date !== current.date) searched.clear(); // a break goes elsewhere every day
    Object.assign(current, { name, date: now.date, start: now.start, elapsed: elapsed - waited });
    const unrouted = () => dayState(name, elapsed - waited, {}, walkSpeed);
    if (motion.matches || name === 'away' || elapsed - waited > boundOf(name, now) || (name === 'departure' && activity === 'away')) return unrouted();
    const need = name === 'break' ? key : 'lift';
    if (!searched.has(need)) {
      // Out of the TV's view nobody needs a way until they come into view.
      if (!(viewer.isInView?.(seat()) ?? true)) return name === 'departure' ? null : unrouted();
      if (!takeTurn(events, frame)) {
        if (name === 'arrival') waited = elapsed; // they come when their turn does, by the elevator
        return DEFER;
      }
    }
    const { x, z } = seat();
    ways ??= role.routesOf?.(map, registry.blocks, { x, z }, block.rotation.y);
    const { routes, stand } = name === 'break' ? role.breakOf(ways, now) : { routes: { toLift: viewer.elevator && ways.toLift } };
    if (name === 'break') {
      trip.key = key;
      trip.isKnown = Boolean(routes.toStop);
      if (trip.isKnown) [trip.returnAt, trip.backAt] = [startBackSeconds(routes.toStop, stand, walkSpeed), breakSeconds(routes.toStop, stand, walkSpeed)];
    }
    searched.add(need);
    return dayState(name, elapsed - waited, routes, walkSpeed, stand);
  }

  /** The elevator places them until the ride is over. */
  function ride(direction) {
    isRiding = true;
    viewer.figureSpace?.remove(person.root);
    viewer.elevator.ride({ kind: 'bot', direction, figure: person.root, onDone() {
      isRiding = false;
      const { name, elapsed } = partOfDay(getTime(), role.hoursOf);
      if (name === 'arrival') { waited = elapsed - RIDE_SECONDS - ROUNDING; rodeIn = part; } // the walk starts now, whatever the clock's rounding says
    } });
  }

  function place(state) {
    const { root } = person, chair = seat();
    root.visible = state?.activity !== 'away';
    if (!root.visible) {
      viewer.figureSpace?.remove(root);
      return;
    }
    if (!state) {
      viewer.figureSpace?.remove(root);
      root.position.copy(chair);
      root.rotation.y = block.rotation.y;
      return;
    }
    const heading = state.activity === 'rising' ? block.rotation.y
      : state.activity === 'smoking' ? Math.atan2(ways.ashtray.x - state.x, ways.ashtray.z - state.z) : state.heading;
    const turn = heading - root.rotation.y;
    root.rotation.y += towards(0, Math.atan2(Math.sin(turn), Math.cos(turn)), TURN_PER_STEP);
    root.position.set(state.x, THREE.MathUtils.lerp(ways.floorAt(state), chair.y, state.seated), state.z);
    // By the chair the map still reserves their own place, so the others are asked only once they have left it.
    const isClearOfChair = Math.hypot(state.x - chair.x, state.z - chair.z) > 2 * FIGURE_PERSON_RADIUS;
    if (isClearOfChair) waited += takeStep(root, lapse);
  }

  function mapChanged(next) {
    map = next;
    ways = undefined;
    searched.clear();
    const entry = organicAssets()?.people?.[model] && (role.entryOf ? role.entryOf(map) : map.zones.flatMap(zone => zone.blocks).find(role.matches));
    block = entry ? registry.byId.get(entry.chairId ?? entry.id) ?? null : null;
    isOnChair = Boolean(entry?.chairId);
    isStanding = Boolean(entry) && !entry.seated;
    if (block) person ??= createPerson();
    if (mugSlot) {
      block?.updateWorldMatrix(true, false);
      mugSlot.setSpot(block && !isStanding ? mugSpotOf(map, { x: block.matrixWorld.elements[12], z: block.matrixWorld.elements[14] }, block.rotation.y, entry.id) : null);
      mugSlot.hand(null);
    }
    if (person && !block) {
      person.root.visible = false;
      if (isRiding) viewer.elevator.cancel(person.root);
      isRiding = false;
      viewer.figureSpace?.remove(person.root);
      person.cigarette?.hide();
    }
    twos.reset();
  }

  mapChanged(initialMap);
  events.addEventListener('frame', ({ elapsed }) => {
    if (!block || document.hidden) return;
    if (isRiding && role.crowd) person.settle(); // the elevator moves the figure on every frame, and a crowd's bones follow only `settle`
    const isStill = !isRiding && (activity == null || activity === 'away');
    const isUnseen = hasPosed && !isRiding && viewer.isInView && !viewer.isInView(person.root.position);
    const held = twos.advance(elapsed + (role.phase ?? 0), isUnseen ? UNSEEN_HZ : isStill ? role.hz : TWOS_HZ);
    if (held === null) return;
    lapse = elapsed - steppedAt;
    steppedAt = elapsed;
    const found = currentState(elapsed);
    if (found === DEFER) return twos.reset();
    // Somebody on their feet where the block stands, or just up from a chair they never sat in, is not rising.
    const state = isStanding && found?.activity === 'rising' ? { ...found, activity: 'standing', seated: 0 } : found;
    if (!isRiding && state?.activity === 'riding' && rodeIn !== part) ride('up');
    const { x, z } = person.root.position;
    const hasReachedLift = viewer.elevator && activity === 'walking' && state?.activity === 'away' && Math.hypot(x - LIFT_DOOR.x, z - LIFT_DOOR.z) < AT_DOOR;
    if (!isRiding && hasReachedLift) ride('down');
    activity = state?.activity;
    if (!state || activity === 'away') waited = 0;
    person.isOut = Boolean(state);
    // Out of the TV's view, and while they are away, nobody is posed. The first pose is always made: it is the one that seats them.
    const isSeen = isRiding || !hasPosed || (activity !== 'away' && (viewer.isInView?.(person.root.position) ?? true));
    hasPosed = true;
    person.setSeen(isSeen);
    if (isSeen) person.pose(isRiding ? { activity: 'riding', seated: 0 } : state ?? (isStanding ? STANDING : null), motion.matches ? 0 : held);
    if (!isRiding) place(state);
    if (isSeen && role.crowd) person.settle();
    if (mugSlot) {
      const mug = mugOf({ hours: role.hoursOf(current.date), part: current, isCoffee: isCoffeeAt, trip: trip.key === part && trip.isKnown ? trip : null });
      mugSlot.show(mug);
      mugSlot.hand(isSeen && !isRiding && mug.isInHand && person.hand ? person.hand.matrixWorld.elements : null);
    }
    if (isSeen && state?.activity === 'smoking') {
      person.root.updateMatrixWorld(true);
      person.cigarette.update(state.seconds);
    } else person.cigarette?.hide();
  });
  return {
    mapChanged,
    /** Where they are while they walk, for the doors on their way. */
    walkers: () => person?.root.visible && person.isOut ? [person.root.position] : [],
    /** Where they are on a break, from getting up to sitting down again, or null. */
    breakAt: () => person?.root.visible && person.isOut && part?.startsWith('break') ? person.root.position : null,
    /** Where they stand smoking, or null. */
    smokingAt: () => person?.root.visible && activity === 'smoking' ? person.root.position : null
  };
}
