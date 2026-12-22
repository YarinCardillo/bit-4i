// People passing through (visit-day.js): they come up by the elevator, stand a few minutes at two to four places of the
// office (the reception first, then a table, the coffee machine, the roof), and go down again. Some come with
// somebody, who walks a few seconds behind and stands facing them. They are drawn by the staff's crowd. Their day is a
// pure function of the date and the map, like the staff's: every screen sees the same people. A way is searched when
// first needed, one a frame over all the people (office-person.js); but for the way out of the elevator, not for somebody out
// of the TV's view.
import * as THREE from 'three';
import people from '../data/people.json' with { type: 'json' };
import { MAT } from '../scene/materials.js';
import { organicAssets } from '../scene/organic.js';
import { visitPlacesOf } from '../scene/visit-places.js';
import { LANDING, LIFT_DOOR, RIDE_SECONDS, cabinPoint, cornerPoint, doorPoint } from '../shared/elevator.js';
import { civilMinute } from '../shared/office-location.js';
import { officeLookOf } from '../shared/office-people.js';
import { findPath, hasClearWay } from '../shared/walk-grid.js';
import { VISITOR_BODIES, visitAt, visitsOf } from '../shared/visit-day.js';
import { createVisitSpots } from '../shared/visit-spots.js';
import { visitWalk } from '../shared/visit-walk.js';
import { createHuman } from './human.js';
import { TURN_PER_STEP, UNSEEN_HZ, createStep, takeTurn } from './office-person.js';
import { TWOS_HZ, createTwos } from './twos.js';

const MOST_STILL = 5; // bodies shown when nobody walks: they have a place of their own at the reception
const PREFETCH_SECONDS = 20, WAIT = Symbol('wait');
const MOST_LATE = 600; // seconds a visit may run over its plan, for the walks
const AT_DOOR = 0.5, ARRIVING_WINDOW = 20, MOST_PLANS = 30; // seconds a ride up may be late, and plans kept
const STANDING = { activity: 'standing', seated: 0 }, WALKING = { activity: 'walking', seated: 0 }, RIDING = { activity: 'riding', seated: 0 };

const secondsOfDay = time => {
  const civil = civilMinute(time);
  return { date: civil.slice(0, 10), seconds: (Number(civil.slice(11, 13)) * 60 + Number(civil.slice(14))) * 60 + time.getUTCSeconds() + time.getUTCMilliseconds() / 1000 };
};

// The places no way leads to, learnt when a visitor asks for one: the next do not search for it again. An edit makes new places.
const lost = new WeakSet();

/** The places of a party's leader (or of their partner): one of each kind asked for, none where the map has no such place, it is full or no way leads to it; a pair stand facing each other. */
function placesFor(leader, stands, isFollower) {
  const own = stands.get(isFollower ? leader.partner : leader.id), other = leader.partner === null ? null : stands.get(isFollower ? leader.id : leader.partner);
  return leader.stops.flatMap((stop, i) => {
    const stand = own?.[i];
    if (!stand || lost.has(stand.place)) return [];
    const towards = other ? other[i] : stand.place.face;
    return [{ x: stand.x, z: stand.z, heading: Math.atan2(towards.x - stand.x, towards.z - stand.z), seconds: stop.seconds, place: stand.place }];
  });
}

/**
 * Install on the default look's frame loop, after the staff.
 * @param {any} viewer
 * @param {any} initialMap
 * @param {{ getTime?: () => Date, crowd: ReturnType<typeof import('./crowd.js').createCrowd> }} options the instant the map shows, and the staff's crowd
 */
export function installVisitors(viewer, initialMap, { getTime = () => new Date(), crowd }) {
  const { scene, events } = viewer;
  let map = initialMap, plansOf = new Map(), standsOf = new Map(), spots = null;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const visitors = [], probe = new THREE.Vector3();
  const isInView = ({ x, z }) => viewer.isInView?.(probe.set(x, 0, z)) ?? true;

  function placeOf(body) {
    const look = officeLookOf({ kind: 'person', id: `visitor-${body}` });
    const gltf = organicAssets()?.people?.[`person_${look.model}`];
    if (!gltf) return null;
    const human = createHuman({ gltf, material: MAT.person, name: `visitor-${body}`, recolour: look.recolour, crowd });
    human.root.visible = false;
    scene.add(human.root);
    return { human, speed: people[look.model].walkSpeed };
  }

  /** Where everybody of a day stands (visit-spots.js), for the way they move now: shared out once a day and a map. */
  function standsFor(date, here) {
    const key = `${date} ${motion.matches}`;
    if (!standsOf.has(key)) {
      if (standsOf.size > MOST_PLANS) standsOf.delete(standsOf.keys().next().value); // the oldest
      spots ??= createVisitSpots(here);
      standsOf.set(key, spots.standsOf(date, { isStill: motion.matches, includes: visit => !motion.matches || visit.body < MOST_STILL }));
    }
    return standsOf.get(key);
  }

  /** The legs of a party's leader, found one at a time as they are needed. */
  function planOf(visit, here) {
    const leader = visit.isFollower ? visit.partner : visit.id, key = `${visit.date} ${leader} ${motion.matches}`;
    if (!plansOf.has(key)) {
      if (plansOf.size > MOST_PLANS) plansOf.delete(plansOf.keys().next().value); // the oldest
      const mine = visitsOf(visit.date)[leader], stands = standsFor(visit.date, here), stops = placesFor(mine, stands, false);
      const theirs = mine.partner === null ? [...stops] : placesFor(mine, stands, true);
      plansOf.set(key, { stops, theirs, legs: Array(stops.length + 1).fill(undefined), theirLegs: Array(stops.length + 1).fill(undefined) });
    }
    return plansOf.get(key);
  }

  /** The next leg not yet found; the pair share it. A stop no way leads to is left out. */
  function findLeg({ stops, theirs, legs, theirLegs }, index, { grid }) {
    const isLast = index === stops.length, from = index === 0 ? LANDING : stops[index - 1], to = isLast ? LANDING : stops[index];
    const path = (isLast || !lost.has(to.place)) && findPath(grid, from, to);
    if (!path && !isLast) {
      lost.add(to.place);
      for (const list of [stops, theirs, legs, theirLegs]) list.splice(index, 1);
      return;
    }
    const leg = [...(index === 0 ? [cabinPoint('B1'), doorPoint('B1'), cornerPoint('B1')] : []), ...(path || [from, to]), ...(isLast ? [cornerPoint('B1'), doorPoint('B1')] : [])];
    legs[index] = leg;
    // The second of a pair walks the same way from their own place to their own, by way of the first's where something stands between.
    const own = index === 0 ? [...leg] : [theirs[index - 1], ...(leg.length > 1 && hasClearWay(grid, theirs[index - 1], leg[1]) ? leg.slice(1) : leg)];
    if (!isLast) {
      if (hasClearWay(grid, own.at(-2), theirs[index])) own.pop();
      own.push(theirs[index]);
    }
    theirLegs[index] = own;
  }

  function install(body) {
    const made = placeOf(body);
    if (!made) return null;
    const { human, speed } = made, twos = createTwos(UNSEEN_HZ), takeStep = createStep(viewer);
    let isRiding = false, hasRidden = false, hasLeft = false, wasShown = false, waited = 0, steppedAt = 0, lapse = 0, key = '', activity = 'away', hasPosed = false;

    function ride(direction) {
      isRiding = true;
      viewer.figureSpace?.remove(human.root);
      viewer.elevator.ride({ kind: 'bot', direction, figure: human.root, onDone() {
        isRiding = false;
        if (direction === 'down') { hasLeft = true; human.root.visible = false; human.setSeen(false); return; }
        const { date, seconds } = secondsOfDay(getTime()), visit = visitAt(date, body, seconds);
        hasRidden = true;
        if (visit) waited = Math.max(0, seconds - visit.arrive - RIDE_SECONDS);
      } });
    }

    function hide() {
      if (!human.root.visible) return;
      human.root.visible = false;
      viewer.figureSpace?.remove(human.root);
      human.setSeen(false);
    }

    function step(elapsed) {
      const { date, seconds } = secondsOfDay(getTime()), visit = visitAt(date, body, seconds);
      const visitKey = `${date} ${visit?.id}`;
      if (visitKey !== key) {
        if (isRiding) viewer.elevator.cancel(human.root); // the clock was moved
        key = visitKey;
        hasRidden = hasLeft = isRiding = wasShown = false;
        waited = 0;
      }
      const since = visit ? seconds - visit.arrive : 0;
      if (isRiding) return;
      if (!visit || since > visit.stay + MOST_LATE || hasLeft) return hide();
      if (motion.matches) { // nobody walks: they are there while the visit lasts, no more than have a place of their own at the reception
        if (body >= MOST_STILL) return hide();
        const { stops, theirs } = planOf(visit, visitPlacesOf(map, viewer.registry.blocks)), [first] = visit.isFollower ? theirs : stops;
        hasRidden = true;
        return first && since < visit.stay ? { ...first, activity: 'standing' } : hide();
      }
      if (!hasRidden) {
        // Somebody who is already in when the page opens does not ride up, nor does one nobody would see ride.
        if (since >= ARRIVING_WINDOW || !viewer.elevator || !isInView(cabinPoint('B1'))) hasRidden = true;
        else return ride('up');
      }
      const here = visitPlacesOf(map, viewer.registry.blocks), plan = planOf(visit, here);
      const legs = visit.isFollower ? plan.theirLegs : plan.legs, stops = visit.isFollower ? plan.theirs : plan.stops, walked = Math.max(0, since - RIDE_SECONDS - waited);
      let state = visitWalk(legs, stops, speed, walked);
      // The next way is found while they stand, a turn at a time, so that nobody waits for it on their feet.
      for (let ahead = visitWalk(legs, stops, speed, walked + PREFETCH_SECONDS); state.needs >= 0 || ahead.needs >= 0; ahead = visitWalk(legs, stops, speed, walked + PREFETCH_SECONDS)) {
        const needs = state.needs >= 0 ? state.needs : ahead.needs, isWatched = needs === 0 || isInView(plan.stops[needs - 1]) || (human.root.visible && isInView(human.root.position));
        if (!isWatched || !takeTurn(events, elapsed)) {
          if (state.needs < 0) return state;
          if (!human.root.visible) return hide();
          if (isWatched) waited += lapse; // they set off when their turn comes, not further on
          return WAIT;
        }
        findLeg(plan, needs, here);
        state = visitWalk(legs, stops, speed, walked);
        if (ahead.needs >= 0 && state.needs < 0) break;
      }
      // Nobody is seen for the first time at the door on their way out.
      if (state.activity === 'done' && !wasShown) { hasLeft = true; return hide(); }
      wasShown = true;
      return state;
    }

    function place(state) {
      const { root } = human;
      if (!root.visible) { root.visible = true; }
      const turn = state.heading - root.rotation.y;
      if (motion.matches) {
        viewer.figureSpace?.remove(root);
        root.rotation.y = state.heading;
        root.position.set(state.x, 0, state.z);
        return;
      }
      root.rotation.y += Math.max(-TURN_PER_STEP, Math.min(TURN_PER_STEP, Math.atan2(Math.sin(turn), Math.cos(turn))));
      root.position.set(state.x, 0, state.z);
      waited += takeStep(root, lapse);
    }

    return {
      /** One frame. */
      frame(elapsed) {
        if (document.hidden) return;
        if (isRiding && human.root.visible) human.settle(); // the elevator moves them on every frame
        // Each body on its own beat: all on one, they would ask for the frame's one search together and wait for one another.
        const held = twos.advance(elapsed + body / VISITOR_BODIES / UNSEEN_HZ, isRiding || (human.root.visible && isInView(human.root.position)) ? TWOS_HZ : UNSEEN_HZ);
        if (held === null) return;
        lapse = elapsed - steppedAt;
        steppedAt = elapsed;
        const state = step(elapsed);
        if (state === WAIT) return;
        if (isRiding) { activity = 'riding'; human.pose(RIDING, held); human.settle(); return; }
        if (!state) { activity = 'away'; return; }
        const { x, z } = human.root.position;
        if (state.activity === 'done') {
          if (!isRiding && Math.hypot(x - LIFT_DOOR.x, z - LIFT_DOOR.z) < AT_DOOR && viewer.elevator) return ride('down');
          if (!viewer.elevator) { hasLeft = true; return hide(); }
        }
        activity = state.activity;
        const isSeen = !hasPosed || (viewer.isInView?.(human.root.position) ?? true);
        hasPosed = true;
        human.setSeen(isSeen);
        if (isSeen) human.pose(state.activity === 'standing' ? STANDING : WALKING, motion.matches ? 0 : held);
        place(state.activity === 'done' ? { ...state, heading: Math.atan2(LIFT_DOOR.x - x, LIFT_DOOR.z - z) } : state);
        if (isSeen) human.settle();
      },
      isOut: () => human.root.visible && !isRiding && activity !== 'away',
      position: human.root.position,
      cancel() {
        if (isRiding) viewer.elevator.cancel(human.root);
        isRiding = false;
        human.root.visible = false;
        viewer.figureSpace?.remove(human.root);
      },
      get activity() { return activity; }
    };
  }

  // The models may arrive after the page: the visitors are made when they have. They come by the elevator: without one nobody does.
  function ensure() {
    if (visitors.length || !LANDING) return;
    for (let body = 0; body < VISITOR_BODIES; body++) {
      const visitor = install(body);
      if (visitor) visitors.push(visitor);
    }
  }
  ensure();
  events.addEventListener('frame', ({ elapsed }) => { for (const visitor of visitors) visitor.frame(elapsed); });

  return {
    mapChanged(next) {
      map = next;
      plansOf = new Map();
      standsOf = new Map();
      spots = null;
      visitors.forEach(visitor => visitor.cancel());
      ensure();
    },
    /** Where they are while they walk or stand, for the doors and the lights. */
    walkers: () => visitors.filter(visitor => visitor.isOut()).map(visitor => visitor.position)
  };
}
