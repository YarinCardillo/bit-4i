// The fireflies over the roof of the office that is set.
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { modelFile, map, officeTime } from './office.js';
import { roofScenery } from '../../src/scene/roof-props.js';
import { buildingOutline, roofLayout, solidsOfBlocks } from '../../src/scene/roof-zones.js';
import { MAP_VIEW_DIRECTION } from '../../src/shared/map-view.js';
import { createFireflies } from '../../src/viewer/fireflies.js';
import { clockState } from '../../src/viewer/map-clock.js';

if (!globalThis.document) globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { buildMap } = await import('../../src/scene/map.js');
const { partsOf, setOrganicAssets } = await import('../../src/scene/organic.js');
const { createRoof } = await import('../../src/viewer/roof.js');
const scene = new THREE.Scene();
const { blocks } = buildMap(scene, map);
export const solids = solidsOfBlocks(blocks);
export const scenery = roofScenery(roofLayout(buildingOutline(solids)));
const names = new Set([...scenery.placements, ...scenery.chess].map(({ model }) => model));
names.add('shrine_runes').add('shrine_runes_halo');
const parts = {};
const loader = new GLTFLoader();
for (const name of names) {
  const file = readFileSync(modelFile(name));
  parts[name] = partsOf((await loader.parseAsync(Uint8Array.from(file).buffer, '')).scene);
}
setOrganicAssets({ parts });
const roof = createRoof({ scene, rig: { camera: new THREE.OrthographicCamera(), viewFrom: new THREE.Vector3(...MAP_VIEW_DIRECTION) },
  groundColor: hex => hex, mapMaterial: material => material, hasGrass: false });
roof.refresh(blocks);
export const habitat = { ...roof.fireflyHabitat, solids };
export const elevationAt = hour => clockState(officeTime(`${hour}:00`, '2026-12-14')).sunElevation;
const night = elevationAt('22:00');

export function fixture() {
  const scene = new THREE.Scene();
  const effect = createFireflies(scene);
  effect.setHabitat(habitat);
  const camera = new THREE.OrthographicCamera(), pond = new THREE.Vector3(scenery.pond.x + 0.2, 0.27, scenery.pond.z + 0.1);
  camera.position.set(...MAP_VIEW_DIRECTION).multiplyScalar(70).add(pond);
  camera.lookAt(pond);
  camera.updateMatrixWorld();
  const frame = { quaternion: camera.quaternion, density: 12, width: 321, height: 180 };
  const points = scene.getObjectByName('fireflies');
  function sample(time, elevation = night) {
    effect.update(time, elevation, frame);
    const { geometry, visible } = points;
    if (!visible) return [];
    return Array.from({ length: geometry.drawRange.count }, (_, index) => new THREE.Vector3().fromBufferAttribute(geometry.attributes.position, index));
  }
  return { scene, effect, camera, frame, points, sample };
}

/** How many show at once in a view of the pond that is close up: the mean and the fewest over a minute. */
export function shownAtThePond() {
  const { sample, camera, frame } = fixture();
  const view = camera.clone();
  Object.assign(frame, { density: 48, width: 320, height: 180 });
  Object.assign(view, { left: -160 / 48, right: 160 / 48, bottom: -90 / 48, top: 90 / 48 });
  view.updateProjectionMatrix();
  let total = 0, frames = 0, fewest = Infinity;
  for (let t = 0; t < 60; t += 0.25) {
    const shown = sample(t).filter(p => { p.project(view); return Math.abs(p.x) <= 1 && Math.abs(p.y) <= 1; }).length;
    total += shown; frames++; fewest = Math.min(fewest, shown);
  }
  return { mean: total / frames, fewest };
}
