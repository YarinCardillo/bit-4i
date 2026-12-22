// TV mode's camera: frames people in the part of the screen the text leaves free. One spring
// carries the view, so a new subject bends the glide instead of restarting it.
import * as THREE from 'three';
import { VIEW_FROM } from './camera-rig.js';
import { MIN_DENSITY, ZOOM_STEPS } from './pixel-art.js';
import { createSpring } from './spring.js';

/** A glide and its zoom take about this long. */
export const GLIDE_SECONDS = 2;
const GLIDE_SPRING = { f: 1 / GLIDE_SECONDS, zeta: 1, r: 0 };
const AGENT_HEIGHT = 1.6;
const TARGET_Y = 1;
// Shares of the screen the subjects may fill; the rest is for the bars, the text and some air.
const FILL_WIDTH = 0.7, FILL_HEIGHT = 0.42;
const TOP_BAR_FRACTION = 0.05; // matches .tv-screen's bar height
const FILL_TEXT_GAP = 0.9;
// With reduced motion the view holds still until its subject has gone this far.
const STILL_METRES = 3;

/** The box around people standing at points, along the camera's right and up axes, in metres. */
export function frameOf(points, camera) {
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const xs = points.map(({ x, z }) => right.x * x + right.z * z);
  const ys = points.flatMap(({ x, z }) => [0, AGENT_HEIGHT].map(y => up.x * x + up.y * y + up.z * z));
  const left = Math.min(...xs), low = Math.min(...ys);
  const width = Math.max(...xs) - left, height = Math.max(...ys) - low;
  return { width: width + 1, height, x: left + width / 2, y: low + height / 2, right, up };
}

/** The closest zoom step that shows the whole frame; size in art pixels at one step pixel each. */
export function fitStep({ width, height }, size, fillHeight = FILL_HEIGHT) {
  const fit = Math.min(size.width * FILL_WIDTH / width, size.height * fillHeight / height);
  return Math.max(MIN_DENSITY, ZOOM_STEPS.filter(step => step <= fit).at(-1) ?? MIN_DENSITY);
}

export function createTvCamera(rig, isReduced) {
  const { camera, pixelArt, controls } = rig;
  const spring = createSpring(GLIDE_SPRING, controls.target.toArray());
  const target = new THREE.Vector3();
  let points = [], lift = 0, aside = 0, isNew = false, fillHeight = FILL_HEIGHT;

  function goal() {
    const { x, y, right, up } = frameOf(points, camera);
    target.copy(right).multiplyScalar(x + aside).addScaledVector(up, y - lift * camera.top);
    return target.addScaledVector(VIEW_FROM, (TARGET_Y - target.y) / VIEW_FROM.y);
  }

  return {
    /** Follows points above the subtitle. textTop is a fraction of the screen height from the top. */
    aim(nextPoints, nextLift = 0, textTop = 1) {
      if (nextPoints.length) points = nextPoints;
      const gap = textTop - TOP_BAR_FRACTION;
      // Centre the frame in the uncovered area when its usual centre would sit too low.
      nextLift = Math.max(nextLift, 1 - textTop - TOP_BAR_FRACTION);
      fillHeight = Math.min(FILL_HEIGHT, gap * FILL_TEXT_GAP);
      if (nextLift !== lift) isNew = true;
      lift = nextLift;
    },
    /** The centre of a view of points at a zoom, this far aside, on the camera's right and up axes, without going there. */
    centreOn(at, density, ownLift = 0, metresAside = 0) {
      const { x, y } = frameOf(at, camera);
      return { x: x + metresAside, y: y - ownLift * pixelArt.viewport.height / (2 * density * pixelArt.fine), density: density * pixelArt.fine };
    },
    /** Metres to look beside its subject. */
    drift(metres) { aside = metres; },
    /** The closest step that fits what it is aimed at. */
    fit() {
      const { width, height } = pixelArt.viewport;
      return fitStep(frameOf(points, camera), { width: width / pixelArt.fine, height: height / pixelArt.fine }, fillHeight);
    },
    /** A cut: at this zoom, and this far aside from the subject, with no glide. */
    jump(density, metresAside = 0) {
      aside = metresAside;
      pixelArt.setDensity(density, false);
      spring.reset(goal().toArray());
      rig.setPose(target.fromArray(spring.value));
    },
    zoomTo(density, seconds = GLIDE_SECONDS) {
      if (density === pixelArt.pixelsPerMetre) return;
      pixelArt.setDensity(density, !isReduced(), seconds);
      isNew = true;
    },
    step(dt) {
      if (!points.length) return;
      const next = goal();
      if (!isReduced()) spring.update(dt, next.toArray());
      else if (isNew || next.distanceTo(controls.target) > STILL_METRES) spring.reset(next.toArray());
      isNew = false;
      rig.setPose(target.fromArray(spring.value));
    }
  };
}
