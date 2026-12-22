// The bundled map with a lift and the staff's models, on a clock that runs with the frames (for the tests of the office's day).
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { map as seed, officeTime } from '../support/office.js';
import { cabinPoint } from '../../src/shared/elevator.js';

globalThis.document = { hidden: false, createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { addEventListener() {} };
globalThis.matchMedia = () => ({ matches: false });
const { toonMaterial } = await import('../../src/scene/toon.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');
const { setOrganicAssets } = await import('../../src/scene/organic.js');
const { createElevator } = await import('../../src/viewer/elevator.js');
const { buildMap } = await import('../../src/scene/map.js');
useMetricTiling();

const loadModel = name => new GLTFLoader().parseAsync(Uint8Array.from(readFileSync(new URL(`../../public/models/organico/${name}.glb`, import.meta.url))).buffer, '');
export const gltfs = Object.fromEntries(await Promise.all(['ponytail', 'stocky', 'tuft'].map(async key => [`person_${key}`, await loadModel(`person_${key}`)])));
export const THURSDAY = '2026-12-17';
export const at = (clock, date = THURSDAY) => officeTime(clock, date);

/** A map (the bundled one) and a lift; `install(viewer, { getTime })` puts the people in and returns what the test needs. */
export function office(start, install, step = 0.2, map = seed) {
  const scene = new THREE.Scene(), events = new THREE.EventDispatcher();
  setOrganicAssets(null);
  const registry = buildMap(scene, map, { mapMaterial: toonMaterial });
  setOrganicAssets({ parts: {}, people: gltfs });
  let seconds = 0;
  const elevator = createElevator({ scene, clock: () => seconds, density: () => 24, toonMaterial });
  const viewer = { scene, registry, events, elevator };
  const result = install(viewer, { getTime: () => new Date(+start + seconds * 1000) });
  const cabin = cabinPoint('B1');
  const run = (until, each = () => {}) => {
    for (; seconds <= until; seconds += step) {
      elevator.step();
      events.dispatchEvent({ type: 'frame', elapsed: seconds });
      each(seconds);
    }
  };
  const inTheCabin = figure => Math.hypot(figure.position.x - cabin.x, figure.position.z - cabin.z) < 1.2;
  return { scene, run, inTheCabin, now: () => seconds, ...result };
}
