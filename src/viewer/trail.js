// The walkthrough path of the tour, drawn as footprints.
import * as THREE from 'three';
import { OBB } from 'three/addons/math/OBB.js';
import { boxGeo } from '../scene/materials.js';

const STRIDE_METRES = 0.62;
const FOOT_SIDE_METRES = 0.1;
/** @type {[number, number, number]} */
const FOOT_SIZE = [0.11, 0.01, 0.24]; // width, height, length in metres
const FOOT_Y = 0.045; // above every floor top, below anything standing on it
const INK = '#121010';
const WALKED_OPACITY = 0.5;
const AHEAD_OPACITY = 0.16;

const secondsOf = (ts) => {
  const [minutes, seconds] = ts.split(':').map(Number);
  return minutes * 60 + seconds;
};

/**
 * The same walk drawn as footprints: one every stride, left and right, still on the floor.
 * During the tour the prints up to the current stop are darker: the part already walked.
 * @param {THREE.Scene} scene
 * @param {{ t: string, at: number[], isBreak?: boolean }[]} waypoints (isBreak: the leg into this point is not drawn)
 * @param {{ ts: string }[]} stops tour stops, in order
 * @param {THREE.EventDispatcher<any>} events the viewer's events ('tourchange')
 * @param {(x: number, z: number) => boolean} [canStand] whether a print may be drawn at a floor position
 */
export function createFootprints(scene, waypoints, stops, events, canStand = () => true) {
  const group = new THREE.Group();
  scene.add(group);

  const walked = new THREE.MeshBasicMaterial({ color: INK, transparent: true, opacity: WALKED_OPACITY, depthWrite: false });
  const ahead = walked.clone();
  ahead.opacity = AHEAD_OPACITY;

  // The prints follow the route's own segments (no spline that could cut a corner), one every stride
  // by cumulative length; a print whose final position is off the floor is skipped.
  const points = waypoints.map((w) => new THREE.Vector3(...w.at));
  const cumulative = [0];
  for (let i = 1; i < points.length; i++) cumulative.push(cumulative[i - 1] + (waypoints[i].isBreak ? 0 : points[i].distanceTo(points[i - 1])));
  const stride = Math.floor(cumulative.at(-1) / STRIDE_METRES);
  const matrices = [], footprints = [];
  const unitFoot = new OBB(new THREE.Vector3(), new THREE.Vector3(0.5, 0.5, 0.5));
  const seconds = [];
  const print = new THREE.Object3D();
  print.scale.set(...FOOT_SIZE);
  let k = 0;
  for (let i = 0; i < stride; i++) {
    const distance = (i + 0.5) * STRIDE_METRES;
    while (cumulative[k + 1] < distance) k++;
    const length = cumulative[k + 1] - cumulative[k];
    const along = points[k + 1].clone().sub(points[k]).setY(0).normalize();
    if (!length || !along.lengthSq()) continue;
    const fraction = (distance - cumulative[k]) / length;
    const at = points[k].clone().lerp(points[k + 1], fraction);
    const side = new THREE.Vector3(-along.z, 0, along.x).multiplyScalar(i % 2 ? FOOT_SIDE_METRES : -FOOT_SIDE_METRES);
    if (!canStand(at.x + side.x, at.z + side.z)) continue;
    print.position.set(at.x + side.x, FOOT_Y, at.z + side.z);
    print.rotation.y = Math.atan2(along.x, along.z);
    print.updateMatrix();
    // Retain the first print at a crossing, so it darkens when the route first passes that spot.
    const footprint = unitFoot.clone().applyMatrix4(print.matrix);
    if (footprints.some(previous => footprint.intersectsOBB(previous))) continue;
    footprints.push(footprint);
    matrices.push(print.matrix.clone());
    // Tour time of this print, between the two waypoints around it.
    seconds.push(THREE.MathUtils.lerp(secondsOf(waypoints[k].t), secondsOf(waypoints[k + 1].t), fraction));
  }

  const count = matrices.length;
  const past = new THREE.InstancedMesh(boxGeo, walked, count);
  const future = new THREE.InstancedMesh(boxGeo, ahead, count);
  past.name = 'tour-footprints-walked';
  future.name = 'tour-footprints-ahead';
  group.add(past, future);
  matrices.forEach((matrix, i) => {
    past.setMatrixAt(i, matrix);
    future.setMatrixAt(count - 1 - i, matrix);
  });

  past.computeBoundingSphere();
  future.boundingSphere = past.boundingSphere.clone();
  future.visible = false;

  events.addEventListener('tourchange', ({ index }) => {
    const until = index < 0 ? Infinity : secondsOf(stops[index].ts);
    const firstAhead = seconds.findIndex(time => time > until);
    past.count = firstAhead < 0 ? count : firstAhead;
    future.count = count - past.count;
    past.visible = past.count > 0;
    future.visible = future.count > 0;
  });

  return {
    get visible() { return group.visible; },
    set visible(value) { group.visible = value; },
    step() {}
  };
}
