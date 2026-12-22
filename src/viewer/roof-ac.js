// The roof's air conditioning comes alive (docs/lore.md): the fans turn faster the fuller the office is, a light
// vapour rises from each fan, one unit has googly eyes, and the grill smokes at lunch. Three meshes, three draws, however
// many units: the fan blades are one instanced mesh, the vapour and smoke are one instanced billboard mesh drawn
// by a shader, the eyes one small mesh. Light leaves all of it out, and nothing is updated while the roof is out of view.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { civilMinute } from '../shared/office-location.js';
import { LUNCH_MINUTES } from '../shared/characters.js';
import { VAPOUR_RISE, createVapour } from './vapour.js';

// TODO: the office reports no capacity, so "full" is a fixed head count; use the seat count once the game exposes it.
export const FULL_OFFICE = 12;
const IDLE_SPEED = 1.2, FULL_SPEED = 6; // radians per second: under half a turn a second at most, so four blades never look like they turn back
const MAX_FRAME_SECONDS = 0.1; // a stalled tab must not jump the fans on return
// Model coordinates of tools/blender/roof_props.py ac_unit (metres, the unit's centre on the floor).
const FAN_X = 0.44, FAN_RADIUS = 0.3, FRONT_Z = 0.48; // the louvred grille's face
export const FAN_TOP = 1.345;
/** The googly eyes on the louvred front: white discs that stay readable at 24 px/m, pupils looking down and aside. */
export const EYE = { x: 0.32, height: 0.72, whiteRadius: 0.18, pupilRadius: 0.05, pupilOffset: [-0.035, -0.02] };
export { VAPOUR_RISE };
const GRILL_CHIMNEY = [0.36, 1.84, -0.18]; // the grill model's chimney cap top
const PUFFS_PER_FAN = 2, PUFFS_PER_CHIMNEY = 4;
const VIEW_MARGIN = 1.5, VIEW_HEIGHT = 4; // metres around the placements that still show a puff
const BLADE_COLOUR = '#4b545c', EYE_WHITE = '#f4f4ef', EYE_PUPIL = '#16181b';
const PUFF_DEPTH_STEP = 0.002; // metres: no two puffs share one plane, so overlapping puffs never z-fight

const hash = (n) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };

/** Fan speed in radians per second for a head count in the office. */
export function fanSpeed(crowd) {
  return IDLE_SPEED + (FULL_SPEED - IDLE_SPEED) * Math.min(1, Math.max(0, crowd) / FULL_OFFICE);
}

/** Whether the grill smokes at an instant: the office's lunch on a weekday. */
export function isGrillBreak(time) {
  const civil = civilMinute(time);
  const weekday = new Date(civil.slice(0, 10)).getUTCDay();
  const minute = Number(civil.slice(11, 13)) * 60 + Number(civil.slice(14));
  return weekday >= 1 && weekday <= 5 && minute >= LUNCH_MINUTES[0] && minute < LUNCH_MINUTES[1];
}

function paint(geometry, hex) {
  const colour = new THREE.Color(hex), { count } = geometry.attributes.position;
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [colour.r, colour.g, colour.b]).flat(), 3));
  return geometry;
}

function bladeGeometry() {
  const blades = [0, 1, 2, 3].map(k => paint(new THREE.BoxGeometry(FAN_RADIUS * 0.9, 0.012, 0.11)
    .translate(FAN_RADIUS * 0.5, 0, 0).rotateX(0.35).rotateY(k * Math.PI / 2), BLADE_COLOUR));
  return mergeGeometries(blades);
}

function eyeGeometry() {
  const { x: eyeX, height, whiteRadius, pupilRadius, pupilOffset } = EYE;
  const disc = (radius, thickness, x, y, z, hex) => paint(new THREE.CylinderGeometry(radius, radius, thickness, 12).rotateX(Math.PI / 2).translate(x, y, z), hex);
  const parts = [];
  for (const side of [-1, 1]) {
    parts.push(disc(whiteRadius, 0.04, side * eyeX, height, FRONT_Z + 0.03, EYE_WHITE));
    parts.push(disc(pupilRadius, 0.02, side * eyeX + pupilOffset[0], height + pupilOffset[1], FRONT_Z + 0.055, EYE_PUPIL));
  }
  return mergeGeometries(parts);
}

/**
 * @param {{ placements: { model: string, at: number[], rotY?: number, scale?: number | number[] }[], camera: THREE.Camera,
 *   material: THREE.Material, common: { time: { value: number }, density: { value: number }, camRight: { value: THREE.Vector3 },
 *   camUp: { value: THREE.Vector3 }, tint: { value: THREE.Color } } }} options
 */
export function createRoofAc({ placements, camera, material, common }) {
  const units = placements.filter(p => p.model === 'ac_unit');
  const grill = placements.find(p => p.model === 'grill');
  const scaleOf = (p) => typeof p.scale === 'number' ? p.scale : 1;
  const toWorld = (p, /** @type {number[]} */ [x, y, z]) => {
    const s = scaleOf(p), c = Math.cos(p.rotY ?? 0), n = Math.sin(p.rotY ?? 0);
    return new THREE.Vector3(p.at[0] + s * (c * x + n * z), p.at[1] + s * y, p.at[2] + s * (c * z - n * x));
  };

  // Fans: one instance each, turning about its own axis, started at its own angle.
  const fanCentres = units.flatMap(p => [-FAN_X, FAN_X].map(x => ({ p, at: toWorld(p, [x, FAN_TOP, 0]) })));
  const fans = new THREE.InstancedMesh(bladeGeometry(), material, fanCentres.length);
  fans.name = 'roof-ac-fans';
  fans.userData.angle = 0;
  const offsets = fanCentres.map((_, i) => hash(i + 7) * Math.PI);
  const turn = new THREE.Object3D();
  function setFans(angle) {
    fanCentres.forEach(({ p, at }, i) => {
      turn.position.copy(at);
      turn.rotation.set(0, angle + offsets[i], 0);
      turn.scale.setScalar(scaleOf(p));
      turn.updateMatrix();
      fans.setMatrixAt(i, turn.matrix);
    });
    fans.instanceMatrix.needsUpdate = true;
  }
  setFans(0);

  // Vapour over every fan, then the grill's smoke: the first acCount instances show always, the rest at lunch.
  const sources = [
    ...fanCentres.flatMap(({ at }) => Array.from({ length: PUFFS_PER_FAN }, () => ({ at, kind: 0 }))),
    ...(grill ? Array.from({ length: PUFFS_PER_CHIMNEY }, () => ({ at: toWorld(grill, GRILL_CHIMNEY), kind: 1 })) : []),
  ];
  const acCount = fanCentres.length * PUFFS_PER_FAN;
  const phases = new Float32Array(sources.length), kinds = new Float32Array(sources.length);
  sources.forEach(({ kind }, i) => {
    // Puffs of one source are spread along their life; sources start apart.
    const siblings = kind ? PUFFS_PER_CHIMNEY : PUFFS_PER_FAN, inSource = i - (kind ? acCount : Math.floor(i / PUFFS_PER_FAN) * PUFFS_PER_FAN);
    phases[i] = (inSource + 0.5 * hash(i + 3)) / siblings; // evenly spaced, so a plume never bunches into one blob
    kinds[i] = kind;
  });
  const vapour = createVapour(common, phases, kinds);
  vapour.name = 'roof-ac-vapour';
  const place = new THREE.Matrix4();
  sources.forEach(({ at }, i) => vapour.setMatrixAt(i, place.makeTranslation(at.x, at.y, at.z + i * PUFF_DEPTH_STEP)));
  vapour.count = acCount;

  // The eyes: on the front of the unit nearest the camera's side, south row, east end.
  const eyed = units.reduce((best, p) => !best || p.at[2] > best.at[2] + 0.5 || (Math.abs(p.at[2] - best.at[2]) <= 0.5 && p.at[0] > best.at[0]) ? p : best, null);
  const eyes = eyed && new THREE.Mesh(eyeGeometry(), material);
  if (eyes) {
    eyes.name = 'roof-ac-eyes';
    eyes.position.fromArray(eyed.at);
    eyes.rotation.y = eyed.rotY ?? 0;
    eyes.scale.setScalar(scaleOf(eyed));
  }

  const frustum = new THREE.Frustum(), viewProjection = new THREE.Matrix4();
  const areas = [...units, ...(grill ? [grill] : [])].map(p => new THREE.Box3(
    new THREE.Vector3(p.at[0] - VIEW_MARGIN, p.at[1], p.at[2] - VIEW_MARGIN), new THREE.Vector3(p.at[0] + VIEW_MARGIN, p.at[1] + VIEW_HEIGHT, p.at[2] + VIEW_MARGIN)));
  // The puffs rise in the shader: the vapour's bounds are the areas of its sources.
  const boundsOf = boxes => boxes.reduce((all, box) => all.union(box), new THREE.Box3()).getBoundingSphere(new THREE.Sphere());
  const overUnits = boundsOf(areas.slice(0, units.length)), overAll = boundsOf(areas);
  vapour.boundingSphere = overUnits;
  const isInView = () => {
    viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(viewProjection);
    return areas.some(box => frustum.intersectsBox(box));
  };

  let last = 0, angle = 0;
  return {
    fans, vapour, objects: [fans, vapour, ...(eyes ? [eyes] : [])],
    /**
     * @param {{ elapsed: number, crowd: number, isBreak: boolean, isStill: boolean }} frame
     * @returns {boolean} whether anything was updated
     */
    update({ elapsed, crowd, isBreak, isStill }) {
      const dt = Math.min(MAX_FRAME_SECONDS, Math.max(0, elapsed - last));
      last = elapsed;
      if (!isInView()) return false;
      vapour.count = isBreak ? sources.length : acCount;
      vapour.boundingSphere = isBreak ? overAll : overUnits;
      if (isStill) return true;
      angle = (angle + fanSpeed(crowd) * dt) % (2 * Math.PI);
      fans.userData.angle = angle;
      setFans(angle);
      return true;
    },
  };
}
