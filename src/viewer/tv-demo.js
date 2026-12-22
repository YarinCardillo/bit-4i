// ?tv=1&debug&tvdemo=1: two stand-in agents that meet, talk and announce in a loop, so TV mode
// can be seen without the real ones. It follows the Agents contract only as far as TV mode reads it.
import * as THREE from 'three';
import { createGermoglio } from '../scene/germoglio.js';
import { gaitOf } from '../shared/agent-gait.js';
import { addProps, applyPose } from './agent-poses.js';
import { createTwos } from './twos.js';
import { text } from '../ui/strings.js';
import { buildWalkGrid, findPath, snapToGrid } from '../shared/walk-grid.js';

const WALK_SPEED = 1.4, GAP = 1.2;
const MAX_STEP_SECONDS = 0.1; // as the real agents count time
const LINE_SECONDS = 6;
const POSE_HZ = 12;
const CAST = [
  { id: 'demo-a', name: 'Pixel', look: { species: 'cat', colour: '#ff7a66', accessory: 'headphones' } },
  { id: 'demo-b', name: 'Moka', look: { species: 'frog', colour: '#8fd17f', accessory: 'scarf' } }
];
const LINES = ['tv-demo-line-1', 'tv-demo-line-2', 'tv-demo-line-3', 'tv-demo-line-4'].map(text);

/** The point this many metres along a path. */
function along(path, metres) {
  for (let i = 1; i < path.length; i++) {
    const length = Math.hypot(path[i].x - path[i - 1].x, path[i].z - path[i - 1].z);
    if (metres <= length) {
      const t = metres / length;
      return { x: path[i - 1].x + (path[i].x - path[i - 1].x) * t, z: path[i - 1].z + (path[i].z - path[i - 1].z) * t };
    }
    metres -= length;
  }
  return path.at(-1);
}
const lengthOf = path => path.slice(1).reduce((sum, p, i) => sum + Math.hypot(p.x - path[i].x, p.z - path[i].z), 0);

/** The longest walk between two of the map's stops. */
function longestWalk(grid, stops) {
  const points = stops.map(({ target }) => snapToGrid(grid, target)).filter(Boolean);
  return points.flatMap((from, i) => points.slice(i + 1).map(to => findPath(grid, from, to))).filter(Boolean)
    .reduce((best, path) => (lengthOf(path) > lengthOf(best) ? path : best), [{ x: 0, z: 0 }, { x: 12, z: 0 }]);
}

export function createTvDemo(viewer, map) {
  /** @type {THREE.EventDispatcher<any>} */
  const events = new THREE.EventDispatcher();
  const walk = longestWalk(buildWalkGrid(map), viewer.tour.stops);
  const middle = lengthOf(walk) / 2, reach = Math.min(8, middle);
  let halfGap = Math.min(reach, GAP / 2);
  while (halfGap < reach) {
    const a = along(walk, middle - halfGap), b = along(walk, middle + halfGap);
    if (Math.hypot(a.x - b.x, a.z - b.z) >= GAP - 1e-6) break;
    halfGap = Math.min(reach, halfGap + GAP / 4);
  }
  const route = [-reach, reach].map(offset => along(walk, middle + offset));
  const cast = CAST.map((agent, i) => {
    const figure = createGermoglio(agent.look, undefined, { seed: agent.id });
    figure.root.position.set(route[i].x, 0, route[i].z);
    viewer.scene.add(figure.root);
    viewer.figureSpace.place(figure.root);
    return { ...agent, figure, props: addProps(figure), gait: gaitOf(agent).walk, position: figure.root.position, activity: 'code', partnerId: null, text: null };
  });
  const [a, b] = cast;
  const pair = { aId: a.id, bId: b.id };
  const waits = [];
  const twos = createTwos(POSE_HZ);
  let elapsed = 0, previous = null;

  const wait = seconds => new Promise(resolve => { waits.push({ at: elapsed + seconds, resolve }); });
  const face = (agent, to) => { agent.figure.root.rotation.y = Math.atan2(to.x - agent.position.x, to.z - agent.position.z); };

  /** Both walk along the route, each to this many metres from its middle. */
  async function go(from, to) {
    const progress = cast.map(() => 0), metres = Math.abs(to - from);
    for (const agent of cast) agent.activity = 'walk';
    while (progress.some(distance => distance < metres)) {
      const start = elapsed;
      await wait(0);
      cast.forEach((agent, i) => {
        const distance = Math.min(metres, progress[i] + (elapsed - start) * WALK_SPEED);
        const offset = from + Math.sign(to - from) * distance;
        const next = along(walk, middle + (i ? offset : -offset));
        if (next.x !== agent.position.x || next.z !== agent.position.z) face(agent, next);
        agent.position.set(next.x, 0, next.z);
        if (viewer.figureSpace.place(agent.figure.root)) progress[i] = distance;
      });
    }
  }

  async function play() {
    while (true) {
      await wait(3);
      events.dispatchEvent({ type: 'meetstart', ...pair });
      a.partnerId = b.id;
      b.partnerId = a.id;
      await go(reach, halfGap);
      face(a, b.position);
      face(b, a.position);
      for (const agent of cast) agent.activity = 'listen';
      await wait(2);
      for (const [i, words] of LINES.entries()) {
        const [from, to] = i % 2 ? [b, a] : [a, b];
        Object.assign(from, { activity: 'talk', text: words });
        to.activity = 'listen';
        events.dispatchEvent({ type: 'line', fromId: from.id, toId: to.id, text: words, seconds: LINE_SECONDS });
        await wait(LINE_SECONDS);
        from.text = null;
      }
      events.dispatchEvent({ type: 'meetend', ...pair });
      for (const agent of cast) agent.partnerId = null;
      await go(halfGap, reach);
      a.activity = 'code';
      b.activity = 'calls';
      await wait(4);
      events.dispatchEvent({ type: 'announce', fromId: b.id, text: text('tv-demo-news') });
      await wait(65);
    }
  }

  viewer.events.addEventListener('frame', event => {
    elapsed += Math.min(MAX_STEP_SECONDS, event.elapsed - (previous ?? event.elapsed));
    previous = event.elapsed;
    const time = twos.advance(elapsed);
    if (time !== null) {
      for (const { figure, props, gait, activity } of cast) {
        const isMoving = activity === 'walk';
        applyPose(figure, props, { activity, time, cycle: (time * WALK_SPEED / gait.stride) % 1, gait, isMoving, isSeated: false, lookYaw: null, dt: 1 / POSE_HZ });
      }
    }
    for (const due of waits.filter(({ at }) => at <= elapsed)) {
      waits.splice(waits.indexOf(due), 1);
      due.resolve();
    }
  });
  play();
  return { list: () => cast, events };
}
