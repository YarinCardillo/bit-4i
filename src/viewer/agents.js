// The agents on the map: the shared schedule decides what each does, the map's places say where,
// and this file walks the figures there on the viewer's frame loop. No model is called from here.
import * as THREE from 'three';
import { createGermoglio, SEAT_LIFT } from '../scene/germoglio.js';
import { createFigureBatch } from '../scene/figure-batch.js';
import { makeWay } from '../shared/agent-crowd.js';
import { coveredAt, gaitOf, heightAt, speedFor } from '../shared/agent-gait.js';
import { agentsOf, lookOf } from '../shared/agent-look.js';
import { createAgentPlaces, withStops } from '../shared/agent-places.js';
import { workersOf } from '../shared/office-workers.js';
import { createAgentSchedule } from '../shared/agent-schedule.js';
import { captureFigurePose, createFigureSpace } from './figure-space.js';
import { createAgentLabels } from './agent-labels.js';
import { addProps, applyPose } from './agent-poses.js';
import { createTwos } from './twos.js';

const PACING = 0.6; // of the walking speed, while on the phone
const STOP_SECONDS = { pauses: 2.5, rests: 1.2 };
const EASE_RATE = 5, EASE_METRES = 0.5, LEAST_EASE = 0.15;
const PACE_REST_SECONDS = 2.5;
const TURN_RATE = 8, LIFT_RATE = 9;
const MAX_HEAD_TURN = 1.1;
const MAX_STEP_SECONDS = 0.1;
const POSE_HZ = 12; // on twos
const MOST_ASIDE = 0.5, ASIDE_SPEED = 0.9; // metres, and metres per second
const PATIENCE_SECONDS = 2, PASSING_SECONDS = 2.5; // blocked for so long, it passes through for a while
const RETRY_SECONDS = 1, STUCK_SECONDS = 8;
const ARC_REACH = 2; // metres from the partner within which a block is the partner's body, not a crowd
const GREETING_METRES = 2;
const REBUILD_MS = 100;

const angleBetween = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const headingTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z);

/**
 * @typedef {{ id: string, name: string, look: import('../shared/agent-look.js').AgentLook, job: string, walk?: string }} Agent
 * @param {any} viewer
 * @param {any} map
 * @param {{ agents: Agent[] }} options
 */
export function installAgents(viewer, map, { agents }) {
  /** @type {THREE.EventDispatcher<any>} */
  const events = new THREE.EventDispatcher();
  const space = viewer.figureSpace ?? createFigureSpace(map);
  const actors = new Map(); // id -> the figure and where it is going
  const labels = createAgentLabels(viewer);
  const schedule = createAgentSchedule({ onTask: setOff, onEvent: event => events.dispatchEvent(event) });
  const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const twos = createTwos(POSE_HZ);
  const batch = createFigureBatch(viewer.scene, viewer.patchLocalReceiver);
  let places, rebuildTimer, previous = 0, clock = 0, pairs = [];

  function usePlaces(next) {
    if (!viewer.figureSpace) space.mapChanged(next);
    places = createAgentPlaces(next, viewer.rig.viewFrom);
    places.reserve(pairs);
    const workerChairs = new Set(workersOf(next).map(({ chairId }) => chairId));
    schedule.setSeats(places.seats.filter(({ chairId }) => !workerChairs.has(chairId)));
  }

  const pointsOf = except => [...actors.values()].filter(actor => !except.includes(actor)).flatMap(({ goal, root }) => [goal ?? root.position, goal?.paceTo].filter(Boolean));

  function goalOf(actor, { kind, seatId, meeting }) {
    const from = actor.root.position, taken = pointsOf([actor]);
    if (kind === 'announce') return null; // said from where it is
    if (seatId) return places.seats.find(({ id }) => id === seatId);
    if (meeting) {
      const pair = [meeting.aId, meeting.bId].map(id => actors.get(id));
      if (!meeting.spots) places.reserve(meetingPairs());
      meeting.spots ??= places.meetingSpots(floorOf(pair[0]), floorOf(pair[1]), pointsOf(pair));
      return meeting.spots[pair.indexOf(actor)];
    }
    if (kind === 'eat' || kind === 'coffee') return places.tableFor(kind, from, taken);
    if (kind === 'calls') return places.callSpot(from, taken, Math.random);
    if (kind === 'stroll') return places.stroll(from, taken, Math.random);
    return places.standNear(floorOf(actor), taken);
  }

  const meetingPairs = () => [...new Set([...actors.keys()].map(id => schedule.taskOf(id)?.meeting?.spots).filter(Boolean))];

  // Whoever was about to walk through a pair that has just met finds another way.
  function keepClearOfPairs() {
    const next = meetingPairs(), isNew = next.some(pair => !pairs.includes(pair));
    if (!isNew && next.length === pairs.length) return;
    pairs = next;
    places.reserve(pairs);
    if (!isNew) return;
    for (const actor of actors.values()) {
      const task = schedule.taskOf(actor.id);
      if (task.isThere || !actor.route.length) continue;
      if (places.isCrossing([actor.at, ...actor.route], task.meeting?.spots)) walkTo(actor, actor.goal, task);
    }
  }

  // A seated agent, or one about to sit, gets up on the side of the chair it can walk from.
  function floorOf({ root, seat }) {
    return seat && Math.hypot(root.position.x - seat.x, root.position.z - seat.z) <= seat.reach ? seat.stand : root.position;
  }

  // Each has its own way there: straight, with a stop to look around on a stroll, resting between
  // runs, or wandering. An order or a meeting goes straight.
  function ownWay({ gait, purpose, move }, path) {
    if (purpose === 'hurry') return path;
    if (gait.pattern === 'wanders') return places.wander(path);
    if (gait.pattern === 'rests' ? move.isRun : gait.pattern === 'pauses' && purpose === 'stroll') return withStops(path, purpose === 'stroll');
    return path;
  }

  function walkTo(actor, goal, { kind, meeting, request }, detour = null) {
    const floor = floorOf(actor);
    const { stand } = goal;
    const path = detour ?? places.route(floor, stand ?? goal, meeting?.spots);
    stayPut(actor);
    actor.goal = goal;
    actor.purpose = meeting || request ? 'hurry' : kind === 'stroll' ? 'stroll' : 'work';
    actor.move = actor.gait[request?.pace ?? actor.gait.pace];
    actor.obstructedAt = null;
    actor.isArcing = false;
    actor.isDetouring = Boolean(detour);
    actor.route = [...(detour ? path : [floor, ...ownWay(actor, path)]), goal]
      .map(({ x, z, isStop = false }) => ({ x, z, isStop }));
    actor.seat = stand ? { x: goal.x, z: goal.z, stand, reach: Math.hypot(goal.x - stand.x, goal.z - stand.z) } : null;
  }

  function stayPut(actor) {
    actor.at = { x: actor.root.position.x, z: actor.root.position.z };
    actor.aside = { x: 0, z: 0 };
  }

  function setOff(id, task) {
    const actor = actors.get(id);
    const goal = goalOf(actor, task);
    if (goal) return walkTo(actor, goal, task);
    actor.route = [];
    stayPut(actor);
    if (!task.seatId) {
      actor.seat = null;
      actor.goal = { x: actor.root.position.x, z: actor.root.position.z, heading: actor.heading };
    }
    schedule.arrived(id);
  }

  function addActor({ id, name, look, walk }) {
    const figure = createGermoglio(look, undefined, { seed: id }), measurePose = captureFigurePose(figure.root);
    batch.add(figure);
    const gait = gaitOf({ id, look: lookOf(look), walk });
    viewer.scene.add(figure.root);
    actors.set(id, { id, name, look: lookOf(look), figure, root: figure.root, props: addProps(figure), measurePose, poseShape: null, isNew: true,
      goal: null, seat: null, route: [], heading: 0, lookYaw: null, greeted: null, nextPace: 0, activity: 'idle',
      gait, move: gait.walk, purpose: 'work', cycle: 0, stride: 0, ease: 0, restUntil: 0,
      at: null, aside: null, isHeld: false, blockedSince: null, passUntil: 0, isDetouring: false, isArcing: false, obstructedAt: null, stuckSince: null, retryAt: 0 });
  }

  /** @param {any} listed the whole list, as it came from the server */
  function setAgents(listed) {
    const next = agentsOf(listed);
    const ids = new Set(next.map(({ id }) => id));
    for (const [id, { figure }] of actors) {
      if (ids.has(id)) continue;
      batch.remove(figure);
      space.remove(figure.root);
      figure.dispose();
      actors.delete(id);
    }
    for (const agent of next) {
      const actor = actors.get(agent.id);
      if (!actor) {
        addActor(agent);
        // Newcomers start anywhere on the floor: their first walk ends at once.
        const { x, z } = places.stroll(null, pointsOf([actors.get(agent.id)]), Math.random);
        actors.get(agent.id).root.position.set(x, 0, z);
        continue;
      }
      const look = lookOf(agent.look);
      if (JSON.stringify(look) !== JSON.stringify(actor.look)) {
        const figure = createGermoglio(look, undefined, { seed: agent.id }), measurePose = captureFigurePose(figure.root);
        batch.add(figure);
        figure.root.position.copy(actor.root.position);
        figure.root.rotation.copy(actor.root.rotation);
        batch.remove(actor.figure);
        space.remove(actor.root);
        actor.figure.dispose();
        viewer.scene.add(figure.root);
        Object.assign(actor, { look, figure, root: figure.root, props: addProps(figure), measurePose, poseShape: null });
      }
      Object.assign(actor, { name: agent.name, gait: gaitOf({ id: agent.id, look, walk: agent.walk }) });
    }
    schedule.setAgents(next);
  }

  function clearStandNear(actor, point) {
    return places.standNear(point, pointsOf([actor]), spot => space.canPlace(actor.root, { ...spot, y: 0 }));
  }

  function arriveWithoutWalking(actor) {
    const target = actor.route.at(-1);
    if (!target) return;
    if (space.canPlace(actor.root, { ...target, y: actor.seat ? SEAT_LIFT : 0 })) actor.at = { x: target.x, z: target.z };
    else {
      const spot = clearStandNear(actor, target);
      actor.seat = null;
      if (spot) {
        actor.at = { x: spot.x, z: spot.z };
        actor.goal = spot;
      }
    }
    actor.route = [];
  }

  /** Walks along the route by the distance available this frame. */
  function follow(actor, distance) {
    const { at: position, route, root } = actor;
    while (route.length) {
      const [next] = route;
      const far = Math.hypot(next.x - position.x, next.z - position.z);
      if (far > 1e-3) actor.heading = headingTo(position, next);
      const step = Math.min(far, distance);
      const share = far ? step / far : 1;
      const x = position.x + (next.x - position.x) * share;
      const z = position.z + (next.z - position.z) * share;
      if (!space.canPlace(root, { x: x + actor.aside.x, y: root.position.y, z: z + actor.aside.z })) return false;
      position.x = x;
      position.z = z;
      distance -= step;
      if (far - step > 1e-6) return true;
      route.shift();
      if (next.isStop) {
        actor.restUntil = clock + STOP_SECONDS[actor.gait.pattern];
        return true;
      }
    }
    return true;
  }

  function reroute(actor, task) {
    if (task.isThere) return;
    actor.obstructedAt ??= clock;
    actor.stuckSince ??= clock;
    // A meeting walker lets passing figures give way first; only a block that lasts (its partner, or whoever stands at the spot) sends it round.
    if (task.meeting && clock - actor.obstructedAt < PATIENCE_SECONDS) return;
    // The walk grid's last cells can cut through the partner's body although the spot itself is clear: go round it.
    const { goal, at: position } = actor;
    const partner = task.meeting?.spots.reduce((far, spot) => Math.hypot(spot.x - goal.x, spot.z - goal.z) > Math.hypot(far.x - goal.x, far.z - goal.z) ? spot : far);
    if (partner && !actor.isArcing && Math.hypot(position.x - partner.x, position.z - partner.z) <= ARC_REACH) {
      actor.isArcing = true;
      const arc = places.arcAround(partner, position, goal);
      if (arc) actor.route = [...arc.map(point => ({ ...point, isStop: false })), actor.route.at(-1)];
      return;
    }
    if (clock < actor.retryAt) return;
    actor.retryAt = clock + RETRY_SECONDS;
    const { root } = actor;
    const canMoveMeal = (task.kind === 'eat' || task.kind === 'coffee') && clock - actor.obstructedAt >= PATIENCE_SECONDS;
    const next = places.detour(root.position, goal, space.occupied(root), canMoveMeal ? pointsOf([actor]) : null);
    if (next?.path) walkTo(actor, next.goal, task, next.path);
    // Two who meet face to face in a corridor cannot go round each other: after a while one is simply there.
    else if (clock - actor.stuckSince >= STUCK_SECONDS) arriveWithoutWalking(actor);
  }

  function distanceToStop({ at, route }) {
    let from = at, sum = 0;
    for (const point of route) {
      sum += Math.hypot(point.x - from.x, point.z - from.z);
      from = point;
      if (point.isStop) break;
    }
    return sum;
  }

  // The distance for this frame. Steppers speed up, and slow down for turns and stops; jumpers fit
  // whole jumps to the way left, so they always land where they stop.
  function advanceGait(actor, dt, speed, pace) {
    const { move: gait } = actor, left = distanceToStop(actor);
    actor.isHeld = pace < 0.1 && (gait.height === 0 || actor.cycle === 0);
    if (actor.isHeld) return 0;
    if (gait.height > 0) {
      if (actor.cycle === 0) actor.stride = left / Math.max(1, Math.round(left / gait.stride));
      const next = Math.min(1, actor.cycle + dt * speed / gait.stride);
      const distance = actor.stride * (coveredAt(gait, next) - coveredAt(gait, actor.cycle));
      actor.cycle = next < 1 ? next : 0;
      return distance;
    }
    const turn = Math.max(0.4, Math.cos(angleBetween(actor.root.rotation.y, actor.heading)));
    const wanted = Math.max(LEAST_EASE, Math.min(1, left / EASE_METRES) * turn) * pace;
    actor.ease += (wanted - actor.ease) * (1 - Math.exp(-EASE_RATE * dt));
    const distance = Math.min(left, speed * actor.ease * dt);
    actor.cycle = (actor.cycle + distance / gait.stride) % 1;
    return distance;
  }

  /** Slows down and steps aside for the others; returns the share of its speed it can keep. */
  function giveWay(actor, dt, crowd) {
    const { at, aside, root: { position } } = actor;
    let pace = 1, shift = null;
    // Getting on or off a chair, or out of patience, it just goes.
    if (clock >= actor.passUntil && places.isOpen(at)) {
      ({ pace, shift } = makeWay({ x: position.x, z: position.z, heading: actor.heading, isMoving: true }, crowd.filter(other => other.actor !== actor)));
    }
    if (pace >= 0.25) actor.blockedSince = null;
    else if (clock - (actor.blockedSince ??= clock) >= PATIENCE_SECONDS) actor.passUntil = clock + PASSING_SECONDS;
    const right = { x: -Math.cos(actor.heading), z: Math.sin(actor.heading) };
    let wanted = { x: 0, z: 0 };
    if (shift !== null) {
      const most = Math.min(MOST_ASIDE, distanceToStop(actor) / 2);
      const size = THREE.MathUtils.clamp(aside.x * right.x + aside.z * right.z + shift, -most, most);
      const room = [size, size / 2].find(metres => places.isOpen({ x: at.x + right.x * metres, z: at.z + right.z * metres })) ?? 0;
      wanted = { x: right.x * room, z: right.z * room };
    }
    const dx = wanted.x - aside.x, dz = wanted.z - aside.z, far = Math.hypot(dx, dz);
    const share = far ? Math.min(1, ASIDE_SPEED * dt / far) : 0;
    aside.x += dx * share;
    aside.z += dz * share;
    return pace;
  }

  // Back on its way before it arrives, and never into a wall around a corner.
  function placeBeside({ at, aside, route, root }) {
    const { position } = root;
    const size = Math.hypot(aside.x, aside.z), left = route.length ? Math.hypot(route.at(-1).x - at.x, route.at(-1).z - at.z) : 0;
    let share = size ? Math.min(1, left / size) : 0;
    while (share >= 0.125) {
      const point = { x: at.x + aside.x * share, y: position.y, z: at.z + aside.z * share };
      if ((!places.isOpen(at) || places.isOpen(point)) && space.canPlace(root, point)) break;
      share /= 2;
    }
    if (share < 0.125) share = 0;
    aside.x *= share;
    aside.z *= share;
    position.x = at.x + aside.x;
    position.z = at.z + aside.z;
  }

  // On the phone, a few steps one way and back.
  function pace(actor) {
    const { goal, root: { position } } = actor;
    if (!goal.paceTo || clock < actor.nextPace) return;
    const isAtStart = Math.hypot(position.x - goal.x, position.z - goal.z) < 0.05;
    actor.move = actor.gait.walk;
    actor.route = [isAtStart ? goal.paceTo : { x: goal.x, z: goal.z }];
    actor.isDetouring = false;
    actor.nextPace = Infinity;
  }

  function step(actor, dt, announcer, crowd) {
    const { id, root } = actor;
    const isStill = preference.matches;
    root.scale.setScalar(1);
    const task = schedule.taskOf(id), { isThere } = task;
    const speed = speedFor(actor.move, actor.purpose) * (isThere ? PACING : 1);
    if (isStill || actor.isNew) arriveWithoutWalking(actor);
    else if (actor.route.length && clock >= actor.restUntil) {
      const pace = actor.isDetouring ? 1 : giveWay(actor, dt, crowd);
      const distance = advanceGait(actor, dt, speed, pace);
      if (!follow(actor, distance)) reroute(actor, task);
      else if (distance) actor.stuckSince = null;
    }
    placeBeside(actor);
    if (!actor.route.length) {
      if (!isThere) schedule.arrived(id);
      if (actor.nextPace === Infinity || !isThere) actor.nextPace = clock + PACE_REST_SECONDS;
    }
    const { activity } = schedule.stateOf(id);
    if (activity === 'calls' && !isStill && !actor.route.length) pace(actor);
    const isMoving = actor.isMoving = actor.route.length > 0 && clock >= actor.restUntil && !actor.isHeld;
    if (!isMoving) actor.cycle = actor.ease = 0;
    actor.isSeated = Boolean(actor.seat) && !actor.route.length;
    if (!actor.route.length) actor.heading = actor.goal.heading;

    actor.lookYaw = null;
    if (announcer && announcer !== actor) {
      const towards = headingTo(root.position, announcer.root.position);
      // Whoever is standing around turns; the others only turn their head.
      if (!isMoving && !actor.isSeated && activity !== 'talk' && activity !== 'listen') actor.heading = towards;
      actor.lookYaw = THREE.MathUtils.clamp(angleBetween(actor.heading, towards), -MAX_HEAD_TURN, MAX_HEAD_TURN);
    }
    if (actor.greeted) {
      if (schedule.momentOf(id)?.name !== 'wave') actor.greeted = null;
      else actor.lookYaw = THREE.MathUtils.clamp(angleBetween(actor.heading, headingTo(root.position, actor.greeted.root.position)), -MAX_HEAD_TURN, MAX_HEAD_TURN);
    }
    const isInstant = isStill || actor.isNew;
    root.rotation.y += angleBetween(root.rotation.y, actor.heading) * (isInstant ? 1 : 1 - Math.exp(-TURN_RATE * dt));
    const isJumping = isMoving && actor.move.height > 0;
    const lift = isJumping ? heightAt(actor.move, actor.cycle) : actor.isSeated ? SEAT_LIFT : 0;
    root.position.y += (lift - root.position.y) * (isInstant || isJumping ? 1 : 1 - Math.exp(-LIFT_RATE * dt));
    space.place(root);
    // Batched meshes are drawn by the shared skeleton, so hide its bones as well.
    if (!root.visible) root.scale.setScalar(0);
    actor.isNew = false;
    if (activity !== actor.activity) {
      actor.activity = activity;
      events.dispatchEvent({ type: 'activity', id, activity });
    }
  }

  // Whoever is busy on the spot waves now and then at an agent walking past.
  function greetPassers() {
    for (const passer of actors.values()) {
      if (passer.activity !== 'walk') continue;
      for (const actor of actors.values()) {
        const { x, z } = actor.root.position;
        if (actor === passer || Math.hypot(passer.root.position.x - x, passer.root.position.z - z) > GREETING_METRES) continue;
        if (schedule.greet(actor.id)) actor.greeted = passer;
      }
    }
  }

  function list() {
    return [...actors.values()].map(({ id, name, look, root }) => ({ id, name, look, position: root.position, ...schedule.stateOf(id), moment: schedule.momentOf(id)?.name ?? null }));
  }

  viewer.events.addEventListener('frame', ({ elapsed }) => {
    if (document.hidden) return;
    batch.flush();
    const dt = Math.min(MAX_STEP_SECONDS, elapsed - previous);
    previous = elapsed;
    clock += dt;
    schedule.advance(clock);
    keepClearOfPairs();
    // Whoever sits is out of the way already.
    const crowd = [...actors.values()].filter(({ isSeated }) => !isSeated)
      .map(actor => ({ actor, x: actor.root.position.x, z: actor.root.position.z, heading: actor.heading, isMoving: actor.isMoving }));
    const isLoud = id => schedule.taskOf(id)?.kind === 'announce';
    const announcer = [...actors.values()].find(({ id }) => isLoud(id));
    for (const actor of actors.values()) step(actor, dt, announcer, crowd);
    const time = twos.advance(clock);
    if (time !== null && !preference.matches) greetPassers();
    for (const actor of actors.values()) {
      const { id, root, figure, props, activity, cycle, move, isMoving, isSeated, lookYaw, measurePose } = actor;
      if (!root.visible) continue;
      const pose = { activity, time: preference.matches ? 0 : time, cycle, gait: move, isMoving, isSeated, lookYaw,
        moment: preference.matches ? null : schedule.momentOf(id), dt: preference.matches ? 0 : 1 / POSE_HZ };
      if (time !== null || !actor.poseShape) {
        applyPose(figure, props, pose);
        actor.poseShape = measurePose();
      }
      let fits = space.canPlace(root, root.position, actor.poseShape);
      if (!fits) {
        // Keep the figure in its safe spot when a stretch or run would reach through a neighbour.
        applyPose(figure, props, { ...pose, activity: 'idle', time: 0, isMoving: false, lookYaw: null, moment: null });
        actor.poseShape = measurePose();
        fits = space.canPlace(root, root.position, actor.poseShape);
      }
      if (fits) space.place(root, actor.poseShape);
      else {
        space.remove(root);
        root.visible = false;
        root.scale.setScalar(0);
      }
    }
    labels.update(list().filter(({ id }) => actors.get(id).root.visible).map(agent => ({ ...agent, colour: agent.look.colour, isLoud: isLoud(agent.id) })));
  });

  usePlaces(map);
  setAgents(agents);

  return {
    list,
    events,
    meet: schedule.meet,
    order: schedule.order,
    announce: schedule.announce,
    setAgents,
    /** Where each agent stands now, for the doors that open to them. */
    walkers: () => [...actors.values()].filter(({ root }) => root.visible).map(({ root }) => root.position),
    /** Agents keep what they are doing unless their seat is gone; walkers find a new way. */
    mapChanged(next) {
      clearTimeout(rebuildTimer);
      rebuildTimer = setTimeout(() => {
        usePlaces(next);
        for (const actor of actors.values()) {
          const task = schedule.taskOf(actor.id);
          const { root } = actor;
          root.scale.setScalar(1);
          if (!space.canPlace(root, root.position)) {
            const spot = clearStandNear(actor, root.position);
            if (spot) {
              root.position.set(spot.x, 0, spot.z);
              space.place(root);
              stayPut(actor);
              actor.seat = null;
              if (task?.isThere) actor.goal = spot;
            }
          }
          if (!task || !actor.goal) continue;
          // Whoever is there already only moves off furniture put where it stands.
          if (task.isThere && (actor.seat || task.meeting || places.isOpen(actor.at))) continue;
          const goal = task.isThere ? { ...actor.goal, paceTo: undefined } : actor.goal;
          walkTo(actor, goal.stand ? goal : { ...goal, ...places.nearestOpen(goal) }, task);
        }
      }, REBUILD_MS);
    }
  };
}
