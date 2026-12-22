// A lit cigarette in a figure's hand: the stick, an ember that glows at each draw, and smoke as small solid
// squares that rise and shrink, a thin thread from the ember and a cloud when the figure breathes out.
import * as THREE from 'three';

const LENGTH = 0.08, WIDTH = 0.022; // about one art pixel wide at the closest zoom
const EMBER_LENGTH = 0.024;
const DIM = new THREE.Color('#a33d1c'), GLOWING = new THREE.Color('#ffb347');
const PAPER = '#f4f1ea', SMOKE = '#d9dde2';
const THREAD = { every: 0.5, life: 1.6, size: 0.03, rise: 0.22, forward: 0 };
const BREATH = { every: 0.1, life: 1.8, size: 0.085, rise: 0.12, forward: 0.28 };
const SWAY = 0.03;
const MAX_PUFFS = 24; // the longest lives over the shortest intervals, with room to spare

function painted(geometry, hex) {
  const { r, g, b } = new THREE.Color(hex), count = geometry.attributes.position.count;
  return geometry.setAttribute('color', new THREE.Float32BufferAttribute(Array.from({ length: count }, () => [r, g, b]).flat(), 3));
}

/**
 * @param {{ scene: THREE.Scene, camera: THREE.Camera, material: THREE.Material, hand: THREE.Object3D, mouth: THREE.Object3D,
 *   clip: { seconds: number, draw: number[], exhale: number[] } }} options `hand` has its +Y along the cigarette;
 *   `material` is lit and tinted with the rest of the scene and reads vertex colours
 */
export function createCigarette({ scene, camera, material, hand, mouth, clip }) {
  const stick = new THREE.Mesh(painted(new THREE.BoxGeometry(WIDTH, LENGTH, WIDTH).translate(0, LENGTH / 2, 0), PAPER), material);
  const ember = new THREE.Mesh(new THREE.BoxGeometry(WIDTH, EMBER_LENGTH, WIDTH).translate(0, LENGTH + EMBER_LENGTH / 2, 0), new THREE.MeshBasicMaterial({ color: DIM }));
  stick.add(ember);
  hand.add(stick);
  // The squares face the camera but take the light of a floor, so they darken with the evening.
  const square = painted(new THREE.PlaneGeometry(1, 1), SMOKE);
  square.setAttribute('normal', new THREE.Float32BufferAttribute([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0], 3));
  const smoke = new THREE.InstancedMesh(square, material, MAX_PUFFS);
  smoke.name = 'cigarette-smoke';
  smoke.frustumCulled = false;
  smoke.userData.noOutline = ember.userData.noOutline = true;
  scene.add(smoke);

  let puffs = [], previous = null;
  const at = new THREE.Vector3(), size = new THREE.Vector3(), matrix = new THREE.Matrix4(), turn = new THREE.Quaternion();

  const isBetween = (second, /** @type {number[]} */ [start, end]) => second >= start && second < end;
  const isDue = (kind, seconds) => Math.floor(seconds / kind.every) !== Math.floor(previous / kind.every);

  function puff(kind, from, seconds) {
    const { x, z } = new THREE.Vector3(0, 0, 1).applyQuaternion(mouth.getWorldQuaternion(turn));
    puffs.push({ kind, born: seconds, from, x: x * kind.forward, z: z * kind.forward, phase: puffs.length });
  }

  function hide() {
    stick.visible = smoke.visible = false;
    puffs = [];
    previous = null;
  }

  /** @param {number} seconds since the figure took its place at the ashtray */
  function update(seconds) {
    stick.visible = smoke.visible = true;
    // The joint may be scaled by the model's export: the stick keeps its size in metres.
    stick.scale.setScalar(1).divide(hand.getWorldScale(size));
    const second = seconds % clip.seconds;
    ember.material.color.copy(isBetween(second, clip.draw) ? GLOWING : DIM);
    if (previous === null || seconds < previous) { puffs = []; previous = seconds; }
    if (isDue(THREAD, seconds)) puff(THREAD, ember.localToWorld(new THREE.Vector3(0, LENGTH + EMBER_LENGTH, 0)), seconds);
    if (isBetween(second, clip.exhale) && isDue(BREATH, seconds)) puff(BREATH, mouth.getWorldPosition(new THREE.Vector3()), seconds);
    previous = seconds;
    puffs = puffs.filter(({ kind, born }) => seconds - born < kind.life).slice(-MAX_PUFFS);
    puffs.forEach(({ kind, born, from, x, z, phase }, i) => {
      const age = seconds - born, left = 1 - age / kind.life;
      at.set(from.x + x * age + Math.sin(age * 4 + phase) * SWAY, from.y + kind.rise * age, from.z + z * age);
      smoke.setMatrixAt(i, matrix.compose(at, camera.quaternion, size.setScalar(kind.size * Math.sqrt(left))));
    });
    smoke.count = puffs.length;
    smoke.instanceMatrix.needsUpdate = true;
  }

  hide();
  return { update, hide };
}
