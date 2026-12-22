// The office's mugs and the steam over them: ONE instanced mesh for every mug (on a desk or in a hand) and ONE for all the steam
// (over the mugs that still steam and over the coffee machine while somebody stands at it). The mugs are written when one changes
// and the steam twice a second at most, except a mug in a hand, which the walker moves on its own pose ticks. A person's day
// says what their mug does (mug-day.js); this only draws it.
import * as THREE from 'three';
import { coffeeSpotsOf } from '../shared/coffee-spots.js';
import { workersOf } from '../shared/office-workers.js';
import { MAT } from '../scene/materials.js';
import { createVapour } from './vapour.js';

const STEAM_UPDATE_SECONDS = 0.5;
const WISP_RISE = 0.35, ROOF_RISE = 0.8; // metres a wisp climbs, and the roof's puff
const PUFFS_PER_MUG = 2;
export const MUG = { radius: 0.065, height: 0.13 }; // chunky, as the people's heads are: a true one is a single art pixel
const MUG_COLOURS = ['#c9b8a0', '#8fa3ad', '#b58b7a']; // muted: chosen by owner
const AT_MACHINE = 1.2; // metres from its place: somebody stands at it
const MACHINE_STEAM_OVER = 0.05; // metres over its top
const IN_HAND = { up: 0.03 };
const MUG_SPARE = 8; // the three colleagues, and room for a few more people when the map is edited
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

// More people than the map had when this was made (an edit): they have no mug.
const NO_SLOT = { setSpot() {}, show() {}, hand() {} };
const hide = (mesh, index) => mesh.setMatrixAt(index, HIDDEN);

/**
 * @param {any} viewer
 * @param {any} initialMap
 * @param {{ capacity?: number, walkersOf?: () => { x: number, z: number }[] }} options how many people may have a mug (the map's people and a few more); the people on foot
 */
export function installOfficeMugs(viewer, initialMap, { capacity = workersOf(initialMap).length + MUG_SPARE, walkersOf = () => [] }) {
  const { scene, events } = viewer, motion = matchMedia('(prefers-reduced-motion: reduce)');
  const geometry = new THREE.CylinderGeometry(MUG.radius, MUG.radius * 0.85, MUG.height, 8).translate(0, MUG.height / 2, 0);
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Array(geometry.attributes.position.count * 3).fill(1), 3));
  const mugs = new THREE.InstancedMesh(geometry, MAT.person, capacity * 2);
  mugs.name = 'office-mugs';
  mugs.frustumCulled = false;
  mugs.count = 0;
  scene.add(mugs);

  const common = { time: { value: 0 }, density: { value: 12 }, camRight: { value: new THREE.Vector3(1, 0, 0) }, camUp: { value: new THREE.Vector3(0, 1, 0) }, tint: { value: new THREE.Color('#ffffff') } };
  const sources = capacity + 4; // every mug, and a few machines
  const phases = new Float32Array(sources * PUFFS_PER_MUG), kinds = new Float32Array(sources * PUFFS_PER_MUG);
  phases.forEach((_, i) => { phases[i] = (i % PUFFS_PER_MUG + 0.5) / PUFFS_PER_MUG; });
  const steam = createVapour(common, phases, kinds, WISP_RISE / ROOF_RISE);
  steam.name = 'office-steam';
  steam.frustumCulled = false;
  steam.count = 0;
  scene.add(steam);

  const slots = [], desk = new THREE.Matrix4(), hand = new THREE.Matrix4(), shown = new Float32Array(sources * 3);
  let machines = [], steamed = 0, lastAt = -Infinity;

  function writeSteam(points, count) {
    let isSame = count === steamed;
    for (let i = 0; i < count * 3 && isSame; i++) isSame = shown[i] === points[i];
    if (isSame) return;
    steamed = count;
    shown.set(points.subarray(0, count * 3));
    for (let i = 0; i < count; i++) {
      for (let k = 0; k < PUFFS_PER_MUG; k++) steam.setMatrixAt(i * PUFFS_PER_MUG + k, desk.makeTranslation(points[i * 3], points[i * 3 + 1], points[i * 3 + 2] + k * 0.002));
    }
    steam.count = count * PUFFS_PER_MUG;
    steam.instanceMatrix.needsUpdate = true;
  }

  const points = new Float32Array(sources * 3);
  function update() {
    let count = 0;
    const add = (x, y, z) => { if (count < sources) { points[count * 3] = x; points[count * 3 + 1] = y; points[count * 3 + 2] = z; count++; } };
    for (const { spot, isSteaming } of slots) if (isSteaming && spot) add(spot.x, spot.y + MUG.height, spot.z);
    const walkers = walkersOf();
    for (const { x, z, face, top } of machines) if (walkers.some(walker => Math.hypot(walker.x - x, walker.z - z) < AT_MACHINE)) add(face.x, top + MACHINE_STEAM_OVER, face.z);
    writeSteam(points, count);
  }

  events.addEventListener('frame', ({ elapsed }) => {
    common.time.value = motion.matches ? 0 : elapsed;
    common.density.value = viewer.rig?.pixelArt?.displayedArtPerMetre ?? common.density.value;
    const camera = viewer.rig?.camera;
    if (camera) {
      common.camRight.value.setFromMatrixColumn(camera.matrixWorld, 0);
      common.camUp.value.setFromMatrixColumn(camera.matrixWorld, 1);
    }
    const daylight = viewer.clockState?.daylight ?? 1;
    common.tint.value.setScalar(0.5 + 0.5 * daylight);
    if (elapsed - lastAt < STEAM_UPDATE_SECONDS) return;
    lastAt = elapsed;
    update();
  });

  function mapChanged(next) {
    machines = coffeeSpotsOf(next).filter(({ kind }) => kind === 'machine');
  }
  mapChanged(initialMap);

  return {
    mapChanged,
    mugs,
    steam,
    /** A place for one person's two mugs: the one on their desk and the one in their hand. */
    slot(id = String(slots.length)) {
      if (slots.length >= capacity) return NO_SLOT;
      const index = slots.length * 2, colour = new THREE.Color(MUG_COLOURS[slots.length % MUG_COLOURS.length]);
      mugs.setColorAt(index, colour);
      mugs.setColorAt(index + 1, colour);
      hide(mugs, index);
      hide(mugs, index + 1);
      mugs.count = (slots.length + 1) * 2;
      mugs.instanceMatrix.needsUpdate = true;
      if (mugs.instanceColor) mugs.instanceColor.needsUpdate = true;
      const slot = { id, spot: null, isSteaming: false, isOnDesk: false, isInHand: false };
      slots.push(slot);
      return {
        /** Where their desk mug stands ({ x, y, z }), or null when there is no desk top. */
        setSpot(spot) {
          Object.assign(slot, { spot, isOnDesk: false, isSteaming: false });
          hide(mugs, index);
          mugs.instanceMatrix.needsUpdate = true;
        },
        /** What their mug does now (mug-day.js); written only when it changed. */
        show({ isOnDesk, isSteaming }) {
          const isOn = isOnDesk && slot.spot !== null;
          if (isOn === slot.isOnDesk && isSteaming === slot.isSteaming) return;
          slot.isOnDesk = isOn;
          slot.isSteaming = isSteaming;
          if (isOn) mugs.setMatrixAt(index, desk.makeTranslation(slot.spot.x, slot.spot.y, slot.spot.z)); else hide(mugs, index);
          mugs.instanceMatrix.needsUpdate = true;
        },
        /** Puts the mug in a hand (the hand bone's world matrix elements) or takes it away (null): on the walker's own pose ticks. */
        hand(elements) {
          if (!elements && !slot.isInHand) return;
          slot.isInHand = Boolean(elements);
          if (elements) mugs.setMatrixAt(index + 1, hand.makeTranslation(elements[12], elements[13] + IN_HAND.up, elements[14])); else hide(mugs, index + 1);
          mugs.instanceMatrix.needsUpdate = true;
        }
      };
    },
    /** For the tests: the steam sources written now. */
    get steamed() { return steamed; }
  };
}
