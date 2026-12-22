import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Box3, BoxGeometry, EventDispatcher, Group, Mesh, Scene, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { office, map, officeTime } from '../support/office.js';
import { createAgentPlaces } from '../../src/shared/agent-places.js';
import { CART_RADIUS, characterStates, resolveStop } from '../../src/shared/characters.js';
import { isShownPerson } from '../../src/shared/office-people.js';
import { createFigureSpace } from '../../src/viewer/figure-space.js';
import { MAP_VIEW_DIRECTION } from '../../src/shared/map-view.js';
import { buildWalkGrid, findPath } from '../../src/shared/walk-grid.js';

const { receptionist, stops: places, cleaner, drone: { loops } } = office.people;
const routes = { stops: places, ...cleaner, loops };

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { matchMedia: () => ({ matches: false }) };
const { BUILDERS } = await import('../../src/scene/kind-builders.js');
const { loadCreatures } = await import('../../src/scene/agent-figure.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');
const { CLEANER_SHAPE, installCharacters } = await import('../../src/viewer/characters.js');
useMetricTiling();

const people = map.zones.flatMap(zone => zone.blocks).filter(isShownPerson);
const ROUND_DATES = ['2026-12-14', '2026-12-15'];
const WALK_TIMESTEP_MS = 25;

function boundsOf(box, { x, y = 0, z, heading = 0 }) {
  const cos = Math.cos(heading), sin = Math.sin(heading);
  const localX = (box.min.x + box.max.x) / 2, localZ = (box.min.z + box.max.z) / 2;
  return { x: x + cos * localX + sin * localZ, z: z - sin * localX + cos * localZ,
    bottom: y + box.min.y, top: y + box.max.y, cos, sin,
    halfX: (box.max.x - box.min.x) / 2, halfZ: (box.max.z - box.min.z) / 2 };
}

function penetration(a, b) {
  const x = b.x - a.x, z = b.z - a.z;
  if (Math.abs(x) > 2 || Math.abs(z) > 2 || b.bottom >= a.top || a.bottom >= b.top) return 0;
  const reach = ({ cos, sin, halfX, halfZ }, u, v) =>
    halfX * Math.abs(u * cos - v * sin) + halfZ * Math.abs(u * sin + v * cos);
  return Math.min(...[[a.cos, -a.sin], [a.sin, a.cos], [b.cos, -b.sin], [b.sin, b.cos]]
    .map(([u, v]) => reach(a, u, v) + reach(b, u, v) - Math.abs(u * x + v * z)));
}

function standingPenetration({ x, z, radius }, target) {
  if (target.bottom >= 1.65 || target.top <= 0) return 0;
  const dx = x - target.x, dz = z - target.z;
  const across = Math.max(0, Math.abs(dx * target.cos - dz * target.sin) - target.halfX);
  const along = Math.max(0, Math.abs(dx * target.sin + dz * target.cos) - target.halfZ);
  return radius - Math.hypot(across, along);
}

function poseOf(group) {
  return { x: group.position.x, y: group.position.y, z: group.position.z, heading: group.rotation.y };
}

test('every cleaner circuit, drone flight and agent stand cell clears the placed figures', async t => {
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async function (url) {
    return this.parseAsync(Uint8Array.from(await readFile(new URL(`../../public/${url}`, import.meta.url))).buffer, '');
  });
  await loadCreatures();

  const placed = people.map(entry => {
    const group = new Group();
    BUILDERS.person(group, entry);
    const local = new Box3().setFromObject(group, true);
    const [x, y, z] = entry.pos;
    return { id: entry.id, bounds: boundsOf(local, { x, y, z, heading: (entry.rot ?? 0) * Math.PI / 180 }) };
  });
  assert.ok(placed.length > 0, 'use the bundled placed figures');
  const collisions = new Map();
  function check(shape, pose, label, instant) {
    for (const { id, bounds } of placed) {
      const depth = shape.radius === undefined ? penetration(shape, bounds) : standingPenetration(shape, bounds);
      if (depth <= 1e-6) continue;
      const key = `${label} / ${id}`, previous = collisions.get(key);
      if (!previous || depth > previous.depth) collisions.set(key, { depth, pose, instant });
    }
  }

  const grid = buildWalkGrid(map), cleanerGrid = buildWalkGrid(map, { personRadius: CART_RADIUS });
  const firstStops = { round: new Set(), lunch: new Set() };
  const flightLengths = new Set();
  for (const date of ROUND_DATES) {
    for (const [label, start, names] of [['round', '07:30:00', routes.round], ['lunch', '13:15:00', routes.lunch], ['flight', '10:00:00', []]]) {
      const scene = new Scene(), events = new EventDispatcher(), viewerMap = structuredClone(map);
      let time, elapsed = 0;
      const { cleaner, drone } = installCharacters({ scene, events }, viewerMap, { getTime: () => time });
      const shapes = [
        ['cleaner', cleaner, new Box3(new Vector3(-CLEANER_SHAPE[0].radius, 0, -CLEANER_SHAPE[0].radius), new Vector3(CLEANER_SHAPE[0].radius, CLEANER_SHAPE[0].top, CLEANER_SHAPE[0].radius))],
        ['cart', cleaner, new Box3().setFromObject(cleaner.getObjectByName('cart'), true)],
        ['drone', drone, new Box3().setFromObject(drone, true)]
      ];
      const began = +officeTime(start, date);
      const stops = names.map(name => resolveStop(map, cleanerGrid, routes.stops[name]));
      const visited = new Set();
      let first, hasWalked = false, didReturn = false, cruiseHeading;
      for (let ms = 0; ms <= 900_000; ms += WALK_TIMESTEP_MS) {
        time = new Date(began + ms);
        const states = characterStates(map, time, { revision: 1 });
        if (label === 'flight') {
          if (ms && states.drone.activity === 'docked') {
            assert.notEqual(cruiseHeading, undefined, 'the drone completed its flight');
            flightLengths.add(ms);
            break;
          }
          if (states.drone.y === 2.1) cruiseHeading ??= states.drone.heading;
        }
        const state = states.cleaner;
        if (state?.activity === 'walking') hasWalked = true;
        if (state?.activity === 'paused') {
          first ??= state;
          if (hasWalked && state.x === first.x && state.z === first.z) {
            didReturn = true;
            break;
          }
          visited.add(`${state.x},${state.z}`);
        }
        elapsed += WALK_TIMESTEP_MS / 1000;
        events.dispatchEvent({ type: 'frame', elapsed });
        for (const [part, group, box] of shapes) {
          const planned = states[part === 'cart' ? 'cleaner' : part];
          if (!planned) continue;
          check(boundsOf(box, planned), planned, `${label} ${part}`, +time);
          const rendered = poseOf(group);
          assert.equal(group.visible, true, `${part} remains visible at ${time.toISOString()}`);
          check(boundsOf(box, rendered), rendered, `${label} ${part} rendered`, +time);
        }
      }
      if (label !== 'flight') {
        assert.ok(didReturn, `${date} ${label} completes a full lap`);
        assert.deepEqual(visited, new Set(stops.map(({ x, z }) => `${x},${z}`)), `${date} ${label} visits every stop`);
        firstStops[label].add(`${first.x},${first.z}`);
      }
    }
  }

  assert.equal(firstStops.round.size, 2, 'both round orders are covered');
  assert.equal(firstStops.lunch.size, 2, 'both lunch orders are covered');
  assert.equal(flightLengths.size, 2, 'both flight loops are covered');

  const places = createAgentPlaces(map, { x: 1, z: 1 });
  for (const seat of places.seats) {
    const steps = Math.max(1, Math.ceil(Math.hypot(seat.x - seat.stand.x, seat.z - seat.stand.z) / 0.025));
    for (let i = 0; i <= steps; i++) {
      const point = { x: seat.x + (seat.stand.x - seat.x) * i / steps, z: seat.z + (seat.stand.z - seat.z) * i / steps };
      const shape = { ...point, radius: 0.5 };
      check(shape, point, `seat ${seat.id.split(',')[0]}`);
    }
  }
  for (let row = 0; row < grid.height; row++) {
    for (let col = 0; col < grid.width; col++) {
      const point = { x: grid.minX + (col + 0.5) * grid.cell, z: grid.minZ + (row + 0.5) * grid.cell };
      if (!places.isOpen(point)) continue;
      const shape = { ...point, radius: 0.5 };
      check(shape, point, 'agent stand cell');
    }
  }
  assert.equal(collisions.size, 0, [...collisions].map(([key, { depth, pose, instant }]) =>
    `${key} (${pose.x.toFixed(3)}, ${pose.z.toFixed(3)}) ${instant ? new Date(instant).toISOString() : ''} ${depth.toFixed(3)} m`).join('\n'));
});

test('a moving cart waits outside a standing figure and can continue when the figure leaves', () => {
  const space = createFigureSpace({ zones: [] });
  const scene = new Scene(), walker = new Group(), cleaner = new Group(), drone = new Group();
  scene.add(walker, cleaner, drone);
  const cart = [{ radius: 0.32, lead: 0.55, top: 1.07 }];
  const droneBounds = [{ radius: 0.37, bottom: -0.07, top: 0.07 }];
  assert.ok(space.place(walker));
  cleaner.position.z = -2;
  assert.ok(space.place(cleaner, cart));
  cleaner.position.z = -1;
  assert.equal(space.place(cleaner, cart), false);
  assert.equal(cleaner.position.z, -2);
  drone.position.y = 2.1;
  assert.ok(space.place(drone, droneBounds));
  drone.position.y = 0.85;
  assert.equal(space.place(drone, droneBounds), false);
  assert.equal(drone.position.y, 2.1);
  walker.position.x = 2;
  assert.ok(space.place(walker));
  cleaner.position.z = -1;
  assert.ok(space.place(cleaner, cart));
  assert.equal(cleaner.position.z, -1);
});

test('the cleaning route waits for a standing walker instead of skipping past it', () => {
  const anchors = routes.lunch.map((name, i) => {
    const { block, offset } = routes.stops[name];
    return { kind: 'monitor', id: block, pos: [i * 4 - 2 - offset[0], 0, -offset[1]] };
  });
  const floor = { kind: 'custom', pos: [0, 0, 0], isFloor: true, parts: [{ at: [0, 0, 0], size: [10, 0.1, 10] }] };
  const layout = { zones: [{ blocks: [floor, ...anchors] }] };
  const scene = new Scene(), events = new EventDispatcher(), figureSpace = createFigureSpace(layout);
  const walker = new Group();
  scene.add(walker);
  assert.ok(figureSpace.place(walker));
  const began = +officeTime('13:15:00', '2026-12-15');
  let time;
  const { cleaner } = installCharacters({ scene, events, figureSpace }, layout, { getTime: () => time });
  function step(ms) {
    time = new Date(began + ms);
    events.dispatchEvent({ type: 'frame', elapsed: ms / 1000 });
  }
  step(0);
  const side = Math.sign(cleaner.position.x);
  for (let ms = 100; ms <= 50_000; ms += 100) {
    step(ms);
    assert.ok(cleaner.visible && Math.sign(cleaner.position.x) === side);
  }
  const waiting = cleaner.position.x;
  assert.ok(Math.abs(waiting) < 1.95, 'the cleaner approached the occupied lane');
  walker.removeFromParent();
  for (let ms = 50_100; ms <= 53_000; ms += 100) step(ms);
  assert.equal(Math.sign(cleaner.position.x), -side, 'the cleaner completed the blocked path');
});

test('clearance rejects a posed limb outside the usual standing radius', async () => {
  const { captureFigurePose } = await import('../../src/viewer/figure-space.js');
  const person = { id: receptionist.block, kind: 'person', seated: true, pos: [1, 0, 0] };
  const space = createFigureSpace({ zones: [{ blocks: [person] }] });
  const scene = new Scene(), figure = new Group(), arm = new Group();
  scene.add(figure);
  figure.add(arm);
  const mesh = new Mesh(new BoxGeometry(0.1, 0.1, 0.4));
  mesh.position.z = 0.3;
  arm.position.set(0.3, 0.7, 0);
  arm.add(mesh);
  const measure = captureFigurePose(figure);
  mesh.removeFromParent(); // the batched actor keeps its joints after taking out the meshes
  assert.ok(space.canPlace(figure, figure.position));
  arm.rotation.y = Math.PI / 2;
  assert.equal(space.canPlace(figure, figure.position, measure()), false);
  arm.rotation.y = 0;
  assert.ok(space.canPlace(figure, figure.position, measure()));
});

test('TV walkers can meet where their route turns a corner', async () => {
  const { createTvDemo } = await import('../../src/viewer/tv-demo.js');
  const corner = { kind: 'custom', pos: [0, 0, 0], isFloor: true,
    parts: [{ at: [-7, 0, 0], size: [15.6, 0.1, 1.6] }, { at: [0, 0, 7], size: [1.6, 0.1, 15.6] }] };
  const map = { zones: [{ blocks: [corner] }] };
  const scene = new Scene(), events = new EventDispatcher(), figureSpace = createFigureSpace(map);
  const stops = [{ target: { x: -12.123, z: 0.03 } }, { target: { x: -0.03, z: 12.123 } }];
  const demo = createTvDemo({ scene, events, figureSpace, tour: { stops } }, map);
  let lines = 0;
  demo.events.addEventListener('line', () => lines++);
  for (let i = 0; i < 600; i++) {
    events.dispatchEvent({ type: 'frame', elapsed: i * 0.025 });
    await Promise.resolve();
  }
  assert.ok(lines > 0, 'both figures finish the approach and begin talking');
});

test('a live agent takes a new stand when an edited person occupies its old stand', async t => {
  const element = () => ({ append() {}, setAttribute() {}, remove() {}, classList: { toggle() {} },
    style: { setProperty() {} }, getContext() { return { fillRect() {}, strokeRect() {} }; } });
  t.mock.method(globalThis.document, 'createElement', element);
  globalThis.document.getElementById = element;
  globalThis.innerWidth = 1126;
  globalThis.innerHeight = 760;
  t.after(() => {
    delete globalThis.document.getElementById;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  });
  const { installAgents } = await import('../../src/viewer/agents.js');
  const layout = { zones: [{ blocks: [{ kind: 'custom', pos: [0, 0, 0], isFloor: true,
    parts: [{ at: [0, 0, 0], size: [16, 0.05, 12] }] }] }] };
  const scene = new Scene(), events = new EventDispatcher();
  const viewer = { scene, events, rig: { viewFrom: { x: -1, z: 1 } }, toScreen: () => ({ visible: false, x: 0, y: 0 }) };
  const office = installAgents(viewer, layout, { agents: [{ id: 'a', name: 'A', walk: 'steady', job: 'calls' }] });
  events.dispatchEvent({ type: 'frame', elapsed: 0.02 });
  const { x, z } = office.list()[0].position;
  layout.zones[0].blocks.push({ id: receptionist.block, kind: 'person', seated: true, pos: [x, 0, z] });
  office.mapChanged(layout);
  await new Promise(resolve => setTimeout(resolve, 150));
  for (let i = 2; i < 80; i++) events.dispatchEvent({ type: 'frame', elapsed: i * 0.025 });
  const [walker] = office.walkers();
  assert.ok(walker && Math.hypot(walker.x - x, walker.z - z) >= 0.5);
});

test('game walkers pass on open floor, approach a host, and clear a blocked departure', async t => {
  const matchMedia = () => ({ matches: false, addEventListener() {} });
  const element = () => ({ append() {}, remove() {}, addEventListener() {}, setAttribute() {},
    classList: { contains: () => false }, style: { setProperty() {} }, getContext: () => ({ fillRect() {}, strokeRect() {} }) });
  t.mock.method(globalThis.document, 'createElement', element);
  Object.assign(globalThis.document, { body: element(), getElementById: element, addEventListener() {} });
  globalThis.matchMedia = matchMedia;
  globalThis.innerWidth = 1126;
  globalThis.innerHeight = 760;
  t.after(() => {
    for (const key of ['body', 'getElementById', 'addEventListener']) delete globalThis.document[key];
    delete globalThis.matchMedia;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  });
  const { createGameScene } = await import('../../src/viewer/game-scene.js');
  const { default: theme } = await import('../../src/data/startup-theme.json', { with: { type: 'json' } });
  const layout = { zones: [{ blocks: [{ kind: 'custom', pos: [0, 0, 0], isFloor: true,
    parts: [{ at: [0, 0, 0], size: [16, 0.1, 16] }] }] }] };
  const makeOffice = () => {
    const scene = new Scene(), events = new EventDispatcher(), figureSpace = createFigureSpace(layout);
    let time = 0;
    const viewer = { scene, events, figureSpace, rig: { camera: { position: scene.position }, renderer: { domElement: element() } },
      registry: { blocks: [], setScreensOn() {} }, toScreen: () => ({ visible: false }), setRitualGlow() {}, setCrowd() {}, setChessMoves() {} };
    const game = createGameScene(viewer, layout, { theme, zone: 'UTC', now: () => time });
    return { scene, update: (creatures, log = []) => game.update({ creatures, events: log }),
      walk() { for (let i = 0; i < 500; i++) { time += 16; events.dispatchEvent({ type: 'frame' }); } } };
  };
  const actor = (agentId, xs, options = {}) => ({ agentId, agentName: agentId, titleKey: 'garage',
    equippedBySlot: {}, script: { kind: 'work', route: xs.map(x => ({ x, z: 0 })), startedAt: 0 }, ...options });
  const first = makeOffice();
  first.update([actor('a', [-2, 2]), actor('b', [2, -2])]);
  first.walk();
  assert.equal(first.scene.getObjectByName('agent:a').position.x, 2);
  assert.equal(first.scene.getObjectByName('agent:b').position.x, -2);

  const second = makeOffice();
  const host = actor('host', [0], { equippedBySlot: { head: 'stripedBeanie' } });
  const visit = actor('visit', [], { script: { kind: 'visit', targetId: 'host', route: [{ x: 2, z: 0 }, { x: 1, z: 0 }], startedAt: 0 } });
  second.update([host, visit]);
  second.walk();
  const visitor = second.scene.getObjectByName('agent:visit');
  const gap = Math.hypot(visitor.position.x, visitor.position.z);
  assert.ok(gap > 1.01 && gap < 1.4);
  assert.ok(Math.abs(Math.cos(visitor.rotation.y) * visitor.position.z + Math.sin(visitor.rotation.y) * visitor.position.x + gap) < 1e-6);
  second.update([host, { ...visit, script: null }], [{ kind: 'departure', agents: ['visit'], place: { point: { x: 0, z: 0 } }, at: 8000 }]);
  second.walk();
  assert.equal(second.scene.getObjectByName('agent:visit'), undefined);
});

test('reduced-motion agents settle immediately even when another figure blocks the normal route', async t => {
  const matchMedia = () => ({ matches: true });
  const element = () => ({ append() {}, setAttribute() {}, remove() {}, classList: { toggle() {} },
    style: { setProperty() {} }, getContext() { return { fillRect() {}, strokeRect() {} }; } });
  t.mock.method(globalThis.window, 'matchMedia', matchMedia);
  t.mock.method(globalThis.document, 'createElement', element);
  globalThis.document.getElementById = element;
  globalThis.innerWidth = 1126;
  globalThis.innerHeight = 760;
  t.after(() => {
    delete globalThis.document.getElementById;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  });
  const { installAgents } = await import('../../src/viewer/agents.js');
  const { DEMO_AGENTS, installDemoTalks } = await import('../../src/viewer/agents-demo.js');
  let random = 8;
  t.mock.method(Math, 'random', () => ((random = (Math.imul(random, 1664525) + 1013904223) >>> 0) / 2 ** 32));
  const scene = new Scene(), events = new EventDispatcher();
  const viewer = { scene, events, rig: { viewFrom: { x: -1, z: 1 } }, toScreen: () => ({ visible: false, x: 0, y: 0 }) };
  const agents = installAgents(viewer, map, { agents: DEMO_AGENTS });
  installDemoTalks(viewer, agents);
  for (let frame = 1; frame <= 1200; frame++) {
    events.dispatchEvent({ type: 'frame', elapsed: frame * 0.05 });
    await Promise.resolve();
    for (const { activity, position } of agents.list()) {
      assert.notEqual(activity, 'walk');
      assert.ok(position.y === 0 || position.y === 0.19);
    }
  }
});

async function demoOffice(t, seed) {
  const overlay = new Set();
  const element = () => ({ append() {}, setAttribute() {}, remove() { overlay.delete(this); }, classList: { toggle() {} },
    offsetWidth: 40, offsetHeight: 20,
    style: { setProperty() {} }, getContext() { return { fillRect() {}, strokeRect() {} }; } });
  t.mock.method(globalThis.document, 'createElement', element);
  globalThis.document.getElementById = () => ({ append: (...elements) => elements.forEach(item => overlay.add(item)) });
  globalThis.innerWidth = 1126;
  globalThis.innerHeight = 760;
  t.after(() => {
    delete globalThis.document.getElementById;
    delete globalThis.innerWidth;
    delete globalThis.innerHeight;
  });
  t.mock.method(GLTFLoader.prototype, 'loadAsync', async function (url) {
    return this.parseAsync(Uint8Array.from(await readFile(new URL(`../../public/${url}`, import.meta.url))).buffer, '');
  });
  await loadCreatures();
  const { installAgents } = await import('../../src/viewer/agents.js');
  const { DEMO_AGENTS, installDemoTalks } = await import('../../src/viewer/agents-demo.js');
  let random = seed;
  t.mock.method(Math, 'random', () => ((random = (Math.imul(random, 1664525) + 1013904223) >>> 0) / 2 ** 32));
  const scene = new Scene(), events = new EventDispatcher(), figureSpace = createFigureSpace(map);
  const [x, , z] = MAP_VIEW_DIRECTION, viewFrom = { x, z };
  const viewer = { scene, events, figureSpace, rig: { viewFrom }, toScreen: point => ({ visible: true, x: 563 + point.x * 10, y: 380 + point.z * 10 }) };
  const agents = installAgents(viewer, map, { agents: DEMO_AGENTS });
  installDemoTalks(viewer, agents);
  const step = frame => events.dispatchEvent({ type: 'frame', elapsed: frame * 0.05 });
  return { agents, overlay, step, viewFrom };
}

test('a meeting shows both lines from the same spots after its walkers pass another pair', async t => {
  const { agents, overlay, step } = await demoOffice(t, 22);
  step(1);
  const [, , speaker, partner] = agents.list();
  const lines = ['<b>Hello</b>', 'Hello to you'], places = [];
  agents.events.addEventListener('line', ({ fromId, toId, text }) => {
    if (![speaker.id, partner.id].includes(fromId) || ![speaker.id, partner.id].includes(toId)) return;
    places.push({ text, positions: [speaker.position, partner.position].map(({ x, z }) => ({ x, z })) });
  });
  let isOver = false;
  agents.meet(speaker.id, partner.id).then(async meeting => {
    await meeting.say(speaker.id, lines[0]);
    await meeting.say(partner.id, lines[1]);
    agents.events.addEventListener('meetend', ({ aId, bId }) => {
      if (aId === speaker.id && bId === partner.id) isOver = true;
    });
    meeting.end();
  });
  let sawBubble = false;
  for (let frame = 2; frame <= 2401 && !isOver; frame++) {
    step(frame);
    sawBubble ||= [...overlay].some(element => element.className === 'agent-bubble' && !element.hidden
      && element.style.visibility !== 'hidden' && element.textContent === lines[0]);
    for (let turn = 0; turn < 5; turn++) await null;
  }
  assert.ok(sawBubble, 'the first speaker reaches the meeting and shows its line');
  assert.ok(isOver, 'the conversation ends after both lines');
  assert.deepEqual(places.map(({ text }) => text), lines);
  assert.deepEqual(places[1].positions, places[0].positions);
});

test('an agent ordered to run and eat detours around an occupied route on the bundled map', async t => {
  const { agents, step, viewFrom } = await demoOffice(t, 2);
  for (let frame = 1; frame <= 10; frame++) step(frame);
  const eatingAgent = () => agents.list()[1];
  const places = createAgentPlaces(map, viewFrom);
  const start = places.nearestOpen(eatingAgent().position);
  const grid = buildWalkGrid(map), taken = [start];
  const meal = places.tableFor('eat', start, taken);
  for (let i = 0; i < agents.list().length; i++) {
    const spot = places.tableFor('eat', start, taken);
    for (const from of [start, ...places.seats.map(({ stand }) => stand)]) {
      assert.deepEqual(findPath(grid, from, spot)?.at(-1), spot, 'the placed figures leave a route to each meal spot');
    }
    taken.push(spot);
  }

  let finished = false, ate;
  agents.order(eatingAgent().id, 'eat', { pace: 'run' }).then(() => { finished = true; });
  for (let frame = 11; frame <= 2410 && !finished; frame++) {
    step(frame);
    if (eatingAgent().activity === 'eat') ate ??= eatingAgent().position.clone();
    for (let turn = 0; turn < 5; turn++) await null;
  }
  assert.ok(ate, 'the agent leaves the blocked route and starts eating');
  assert.ok(Math.hypot(ate.x - meal.x, ate.z - meal.z) < 1.5, 'the detour reaches the kitchen');
  assert.ok(finished, 'the eat order completes');
});
