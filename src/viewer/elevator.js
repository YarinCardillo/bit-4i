// The spawn elevator's pavilion and rides (where and how shafts are allocated: src/shared/elevator.js).
// Two still draws: the opaque parts (plinth, roof, hatches), and the glass, which is pixel art: whole art pixels
// of tone and one line of light on a transparent pane, so it merges and needs no sorting. The three cabins are one
// instanced mesh, drawn only while a ride uses one.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { boxFaceGeometry, exposedBoxFaces } from '../scene/box-faces.js';
import { boxGeo } from '../scene/materials.js';
import { LIGHT_GAIN, localSource } from '../scene/local-lights.js';
import {
  CABIN_FRONT_INSET, CABIN_HEIGHT, PAVILION, RIDE_SECONDS, SHAFT_DEPTH, SHAFT_WIDTH, SHAFTS, WALL,
  cabinPoint, canSink, createShaftAllocator, doorPoint, rideState, sillLightAt
} from '../shared/elevator.js';

const ROOF_SLAB = 0.05, ROOF_PLATE = 0.012, ROOF_RIM = 0.05;
// The grass keeps clear of a block under 12 m2 (or flat), so the still parts must stay small: 4.3 m x 2.5 m now.
const PLINTH_TOP = 0, PLINTH_THICKNESS = 0.12, PLINTH_MARGIN = 0.1;
const CABIN_SHELL = 0.05;
const DOOR_TRAVEL = SHAFT_WIDTH / 2 - 0.05; // each door leaf slides this far apart
const CABIN_FLOOR_Y = 0.02;
const PIT_DEPTH = CABIN_HEIGHT + 0.15; // from the surface down to a cabin's floor: the roof stays under the plinth
const ENTER_SECONDS = 0.4; // a bot walks in from the doors before a ride down
const LINGER_SECONDS = 0.3; // an open cabin waits for its passenger to step out, then sinks at double speed
// A sill is a faint landmark light all night (quieter than a lawn lamp, energy 2.4) and a clear cool spill during a ride.
const SILL_LIGHT_REACH = 4, SILL_LIGHT_ENERGY = 1.9, IDLE_SILL_GAIN = 0.1, LAMP_COOL = '#9fc8ff';
const NORTH = Math.PI; // a figure's heading is atan2(dx, dz): into the cabin is towards -z
// Glass pixels: a streak every STREAK_EVERY pixels along the diagonal, one pixel of light then TONE_PIXELS of tone.
const STREAK_EVERY = 40, TONE_PIXELS = 3;
const GLEAM = '0.82, 0.93, 1.0';

const COLOUR = {
  plinth: '#a9b6c4', hatch: '#59677a', sill: '#eef4ff', rim: '#2e3948', plate: '#8996a5', seam: '#6a7788',
  cabin: '#d6e4f4', lamp: '#fff4d6', glass: '#86bde6', door: '#e6eef8'
};

const plane = new THREE.PlaneGeometry(1, 1);
const matrixOf = (size, at, turn = 0) => new THREE.Matrix4().compose(
  new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(0, turn, 0)), new THREE.Vector3(...size));

// One piece of geometry with the attributes every piece shares: colour, the glass pane's size and metre
// coordinates (aFace), and flags (aFlags): glass, which way a door leaf slides, and lit.
function piece(geometry, matrix, colour, { glass = false, side = 0, isLit = false, size = [0, 0] } = {}) {
  const part = geometry.clone().applyMatrix4(matrix);
  const count = part.attributes.position.count, tone = new THREE.Color(colour);
  const tones = new Float32Array(count * 3), face = new Float32Array(count * 4), flags = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    tones.set(tone.toArray(), i * 3);
    if (glass) face.set([part.attributes.uv.getX(i) * size[0], part.attributes.uv.getY(i) * size[1], ...size], i * 4);
    flags.set([Number(glass), side, Number(isLit)], i * 3);
  }
  part.setAttribute('color', new THREE.BufferAttribute(tones, 3));
  part.setAttribute('aFace', new THREE.BufferAttribute(face, 4));
  part.setAttribute('aFlags', new THREE.BufferAttribute(flags, 3));
  return part;
}

const box = (size, at, colour, options) => piece(boxGeo, matrixOf(size, at), colour, options);
// A pane in the plane z = at[2] (turn 0) or x = at[0] (turn PI / 2), width w along it.
const pane = (w, h, at, turn, colour, options = {}) => piece(plane, matrixOf([w, h, 1], at, turn), colour, { glass: true, size: [w, h], ...options });

// The one material of every part. Vertex colours carry the tones; glass faces keep only their pixels.
// Named for its own palette class (src/scene/time-palettes.js): dark and blue-grey at night.
function pixelMaterial(toonMaterial, density) {
  const material = toonMaterial(new THREE.MeshLambertMaterial({ color: '#ffffff', name: 'elevatorPavilion' }));
  material.vertexColors = true;
  material.side = THREE.DoubleSide;
  const patchShared = material.onBeforeCompile, sharedKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    patchShared(shader, renderer);
    shader.uniforms.density = density;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute vec4 aFace;
attribute vec3 aFlags;
#ifdef USE_INSTANCING
attribute float aDoors;
#endif
varying vec4 vFace;
varying vec3 vFlags;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vFace = aFace;
vFlags = aFlags;
#ifdef USE_INSTANCING
transformed.x += aFlags.y * aDoors * ${DOOR_TRAVEL.toFixed(3)};
#endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform float density;
varying vec4 vFace;
varying vec3 vFlags;`)
      .replace('#include <color_fragment>', `#include <color_fragment>
if (vFlags.x > 0.5) {
  vec2 cell = floor(vFace.xy * density), last = floor(vFace.zw * density) - 1.0;
  float streak = mod(cell.x + cell.y, ${STREAK_EVERY.toFixed(1)});
  // Three tones on a clear pane: a line of light along the top and both sides, a gleam, a sparse dither.
  bool isEdge = cell.y >= last.y || cell.x < 1.0 || cell.x >= last.x;
  bool isGleam = streak < 1.0 || (streak >= 4.0 && streak < 5.0);
  bool isTone = streak < ${(1 + TONE_PIXELS).toFixed(1)} || (mod(cell.x, 4.0) < 1.0 && mod(cell.y, 4.0) < 1.0);
  if (!(isEdge || isGleam || isTone)) discard;
  if (isEdge || isGleam) diffuseColor.rgb = vec3(${GLEAM});
}`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (vFlags.z > 0.5) totalEmissiveRadiance = diffuseColor.rgb;`);
  };
  material.customProgramCacheKey = () => sharedKey.call(material) + ':elevator-pixel';
  return material;
}

function stillGeometry() {
  const { cx, cz, width, depth, height } = PAVILION;
  const west = cx - width / 2, east = cx + width / 2, north = cz - depth / 2, south = cz + depth / 2;
  const transom = height - CABIN_HEIGHT - 0.1;
  const solid = ([w, h, d], [x, y, z], colour, options = {}) =>
    ({ x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2, z0: z - d / 2, z1: z + d / 2, colour, options });
  const solids = [
    solid([width + PLINTH_MARGIN, PLINTH_THICKNESS, depth + PLINTH_MARGIN], [cx, PLINTH_TOP - PLINTH_THICKNESS / 2, cz], COLOUR.plinth),
    // A thin dark slab with a lighter plate on it: the dark shows as a rim, not a white slab.
    solid([width + 2 * ROOF_RIM + 0.02, ROOF_SLAB, depth + 2 * ROOF_RIM + 0.02], [cx, height + ROOF_SLAB / 2, cz], COLOUR.rim),
    solid([width + 0.02, ROOF_PLATE, depth + 0.02], [cx, height + ROOF_SLAB + ROOF_PLATE / 2, cz], COLOUR.plate),
    ...[1 / 3, 2 / 3].map(t => solid([0.03, 0.006, depth + 0.02], [west + width * t, height + ROOF_SLAB + ROOF_PLATE, cz], COLOUR.seam)),
    // Each shaft shows a hatch where its cabin waits below, and a lit sill along its doors.
    ...SHAFTS.flatMap(shaft => [
      solid([SHAFT_WIDTH - 0.1, 0.02, SHAFT_DEPTH - 0.1], [shaft.x, 0.01, cabinPoint(shaft.id).z], COLOUR.hatch),
      solid([SHAFT_WIDTH - 0.2, 0.03, 0.05], [shaft.x, 0.015, south - CABIN_FRONT_INSET + 0.06], COLOUR.sill, { isLit: true })
    ])
  ];
  // The park or rooftop closes the underside of the plinth.
  const opaque = exposedBoxFaces(solids).map((faces, index) => {
    const { colour, options } = solids[index];
    const visible = index === 0 ? faces.filter(face => face.axis !== 'y' || face.sign > 0) : faces;
    return piece(boxFaceGeometry(visible), new THREE.Matrix4(), colour, options);
  });
  const glass = [
    pane(depth, height, [west, height / 2, cz], Math.PI / 2, COLOUR.glass),
    pane(depth, height, [east, height / 2, cz], Math.PI / 2, COLOUR.glass),
    pane(width, height, [cx, height / 2, north], 0, COLOUR.glass),
    // The south face keeps a transom over the cabin doors; each partition is a pane.
    pane(width, transom, [cx, CABIN_HEIGHT + 0.1 + transom / 2, south], 0, COLOUR.glass),
    ...SHAFTS.slice(1).map(shaft => pane(depth, height, [shaft.x - SHAFT_WIDTH / 2 - WALL / 2, height / 2, cz], Math.PI / 2, COLOUR.glass))
  ];
  return { opaque: mergeGeometries(opaque), glass: mergeGeometries(glass) };
}

// A cabin in its own coordinates (floor centre at the origin); the door leaves slide by the instance's aDoors.
// The shell is one set of exposed faces, so no two faces share a plane; the door leaves stand between floor and roof.
function cabinGeometry() {
  const half = SHAFT_WIDTH / 2, leaf = half - CABIN_SHELL, leafHeight = CABIN_HEIGHT - CABIN_SHELL * 1.5;
  const solid = ([w, h, d], [x, y, z]) => ({ x0: x - w / 2, x1: x + w / 2, y0: y - h / 2, y1: y + h / 2, z0: z - d / 2, z1: z + d / 2 });
  const shell = [
    solid([SHAFT_WIDTH, CABIN_SHELL, SHAFT_DEPTH], [0, CABIN_SHELL / 2, 0]),
    solid([SHAFT_WIDTH, CABIN_SHELL, SHAFT_DEPTH], [0, CABIN_HEIGHT, 0]),
    solid([SHAFT_WIDTH, CABIN_HEIGHT, CABIN_SHELL], [0, CABIN_HEIGHT / 2, -SHAFT_DEPTH / 2 + CABIN_SHELL / 2]),
    solid([CABIN_SHELL, CABIN_HEIGHT, SHAFT_DEPTH], [-half + CABIN_SHELL / 2, CABIN_HEIGHT / 2, 0]),
    solid([CABIN_SHELL, CABIN_HEIGHT, SHAFT_DEPTH], [half - CABIN_SHELL / 2, CABIN_HEIGHT / 2, 0])
  ];
  return mergeGeometries([
    ...exposedBoxFaces(shell).map(faces => piece(boxFaceGeometry(faces), new THREE.Matrix4(), COLOUR.cabin, { isLit: true })),
    box([SHAFT_WIDTH - 0.3, 0.03, SHAFT_DEPTH - 0.3], [0, CABIN_HEIGHT - CABIN_SHELL, 0], COLOUR.lamp, { isLit: true }),
    ...[-1, 1].map(side => pane(leaf, leafHeight, [side * leaf / 2, CABIN_SHELL + leafHeight / 2, SHAFT_DEPTH / 2], 0, COLOUR.door, { side, isLit: true }))
  ]);
}

/**
 * The pavilion in the scene. `footprint` is the still part, to keep grass and tufts off it.
 * @param {{ scene: THREE.Scene, clock: () => number, density: () => number, toonMaterial: (source: THREE.Material) => any }} options
 *   clock: seconds, the time of every ride; density: art pixels per metre now, which sizes the glass pixels;
 *   toonMaterial: the viewer's, which carries its local-light patch
 */
export function createElevator({ scene, clock, density, toonMaterial }) {
  const pixels = { value: density() };
  const material = pixelMaterial(toonMaterial, pixels);
  const still = stillGeometry();
  const footprint = new THREE.Group();
  footprint.name = 'elevator-pavilion';
  const solid = new THREE.Mesh(still.opaque, material);
  solid.receiveShadow = true; // it casts no shadow: that pass would cost one more draw
  const glass = new THREE.Mesh(still.glass, material);
  glass.userData.noOutline = true; // the outline pass sees whole panes, not their pixels
  footprint.add(solid, glass);

  const lifts = new THREE.InstancedMesh(cabinGeometry(), material, SHAFTS.length);
  const doors = new THREE.InstancedBufferAttribute(new Float32Array(SHAFTS.length), 1);
  lifts.geometry.setAttribute('aDoors', doors);
  lifts.userData.noOutline = true;
  lifts.frustumCulled = false;
  lifts.receiveShadow = true;
  lifts.visible = false;
  scene.add(footprint, lifts);

  const shown = new Set(); // shaft ids whose cabin is up
  const matrix = new THREE.Matrix4(), hidden = new THREE.Matrix4().makeScale(0, 0, 0);
  const indexOf = id => SHAFTS.findIndex(shaft => shaft.id === id);
  lifts.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  for (let i = 0; i < SHAFTS.length; i++) lifts.setMatrixAt(i, hidden);

  function poseCabin(id, { lift, doors: open }) {
    const i = indexOf(id), at = cabinPoint(id), y = CABIN_FLOOR_Y - PIT_DEPTH * (1 - lift);
    lifts.setMatrixAt(i, matrix.makeTranslation(at.x, y, at.z));
    doors.setX(i, open);
    shown.add(id);
    lifts.visible = true;
    lifts.instanceMatrix.needsUpdate = doors.needsUpdate = true;
    return y;
  }

  function hideCabin(id) {
    lifts.setMatrixAt(indexOf(id), hidden);
    shown.delete(id);
    lifts.visible = shown.size > 0;
    lifts.instanceMatrix.needsUpdate = true;
  }

  const allocator = createShaftAllocator();
  const rides = new Set();
  // Bot rides wait here for B1: each starts only when the one before has handed the shaft back.
  const queue = [];

  function startQueued(now) {
    const next = queue[0];
    if (!next || [...rides].some(ride => ride.shaft === next.shaft)) return false;
    queue.shift();
    next.startAt = now;
    rides.add(next);
    return true;
  }

  function seat(ride, state, from) {
    const y = poseCabin(ride.shaft.id, state), inside = cabinPoint(ride.shaft.id);
    ride.figure.visible = true;
    ride.figure.position.set(from?.x ?? inside.x, y, from?.z ?? inside.z);
  }

  function stepUp(ride, t, now) {
    if (t < RIDE_SECONDS) return seat(ride, rideState(t, 'up'));
    if (!ride.isReleased) {
      seat(ride, { lift: 1, doors: 1 });
      ride.isReleased = true;
      ride.figure.rotation.y = 0;
      ride.onDone();
    } else poseCabin(ride.shaft.id, { lift: 1, doors: 1 });
    // The open cabin waits until nobody stands in its shaft (the passenger walks out past the sill), then sinks back
    // into the pit; someone stepping back in holds it again. A passenger who is hidden walks out no more.
    const after = t - RIDE_SECONDS - LINGER_SECONDS, dt = now - (ride.lastAt ?? now);
    ride.lastAt = now;
    if (after > 0 && (!ride.figure.visible || canSink(ride.shaft.id, [ride.figure.position]))) ride.sunk = (ride.sunk ?? 0) + dt;
    const sunk = ride.sunk ?? 0;
    if (sunk * 2 >= RIDE_SECONDS) {
      hideCabin(ride.shaft.id);
      rides.delete(ride);
    } else if (sunk > 0) poseCabin(ride.shaft.id, rideState(sunk * 2, 'down'));
  }

  function stepDown(ride, t) {
    const state = t < ENTER_SECONDS ? { lift: 1, doors: 1 } : rideState(t - ENTER_SECONDS, 'down');
    const from = doorPoint(ride.shaft.id), to = cabinPoint(ride.shaft.id);
    const walked = Math.min(1, t / ENTER_SECONDS);
    seat(ride, state, { x: from.x + (to.x - from.x) * walked, z: from.z + (to.z - from.z) * walked });
    ride.figure.rotation.y = NORTH;
    if (t >= ENTER_SECONDS + RIDE_SECONDS) {
      hideCabin(ride.shaft.id);
      rides.delete(ride);
      ride.onDone();
    }
  }

  function step() {
    pixels.value = density();
    const now = clock();
    for (const ride of [...rides]) {
      if (now < ride.startAt) continue;
      (ride.direction === 'up' ? stepUp : stepDown)(ride, now - ride.startAt, now);
    }
    startQueued(now);
  }

  // A tap: every ride jumps to its end.
  function skip() {
    const now = clock();
    for (const ride of rides) ride.startAt = Math.min(ride.startAt, now) - (ride.direction === 'up' ? RIDE_SECONDS : ENTER_SECONDS + RIDE_SECONDS);
    step();
  }
  window.addEventListener('pointerdown', () => { if (rides.size) skip(); });

  return {
    footprint,
    /** The cabin mesh, hidden between rides: the shader warm-up draws it once. */
    cabins: lifts,
    /** One cool light per shaft sill, for the local-light grid; each is lit by its own gain channel while its cabin is up. */
    sources: SHAFTS.map(({ id }, i) => localSource(sillLightAt(id), SILL_LIGHT_REACH, LAMP_COOL, SILL_LIGHT_ENERGY, LIGHT_GAIN[`sill${i}`])),
    /** How strong sill i shines against its night level: 1 while its cabin is up, a faint fixed share otherwise. */
    sillGain: i => (shown.has(SHAFTS[i].id) ? 1 : IDLE_SILL_GAIN),
    /** Where the camera frames a ride. */
    centre: new THREE.Vector3(PAVILION.cx, 0, PAVILION.cz),
    get isRiding() { return rides.size > 0; },
    step,
    skip,

    /**
     * Starts a ride for a figure already in the scene. A ride up shows the figure inside the cabin until onDone,
     * which is called when it may walk out; a ride down starts with the figure at the doors and ends with onDone,
     * after which the figure should be removed. The figure waits unseen (up) or where it stands (down) for its turn.
     * @param {{ kind: 'player' | 'bot', direction: 'up' | 'down', figure: THREE.Object3D, onDone: () => void }} ride
     * @returns {{ shaft: { id: string }, wait: number }} the shaft, and the seconds until the ride starts
     *   (Infinity for a bot queued behind another ride: its onDone says when it is done)
     */
    ride({ kind, direction, figure, onDone }) {
      const now = clock();
      if (direction === 'up') figure.visible = false;
      if (kind === 'bot') {
        const shaft = SHAFTS.find(candidate => candidate.kind === 'bot');
        const waiting = { shaft, startAt: Infinity, direction, figure, onDone, isReleased: false };
        queue.push(waiting);
        startQueued(now);
        return { shaft, wait: queue.includes(waiting) ? Infinity : 0 };
      }
      const { shaft, startAt } = allocator.request(kind, now);
      rides.add({ shaft, startAt, direction, figure, onDone, isReleased: false });
      return { shaft, wait: startAt - now };
    },

    /** Drops the figure's ride (its figure is leaving the scene): a ride not yet released ends, a released one lets its cabin sink. */
    cancel(figure) {
      const waiting = queue.findIndex(ride => ride.figure === figure);
      if (waiting >= 0) queue.splice(waiting, 1);
      for (const ride of rides) {
        if (ride.figure !== figure) continue;
        if (ride.isReleased) ride.figure = new THREE.Object3D();
        else {
          hideCabin(ride.shaft.id);
          rides.delete(ride);
        }
      }
      startQueued(clock());
    }
  };
}
