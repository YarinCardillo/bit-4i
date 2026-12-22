import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as THREE from 'three';
import { map as bundledMap, modelFile, office, officeTime } from '../support/office.js';
import { coplanarOverlaps } from '../support/coplanar.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
globalThis.window = { addEventListener() {} };
const { buildMap } = await import('../../src/scene/map.js');
const { loadOrganicAssets, setOrganicAssets } = await import('../../src/scene/organic.js');
const { applyVividPalette, vividGroundColor } = await import('../../src/scene/vivid-palette.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');
const { createToonMaterials } = await import('../../src/scene/toon.js');
const { createLocalLights } = await import('../../src/scene/local-lights.js');
const { createRoof } = await import('../../src/viewer/roof.js');
const { createElevator } = await import('../../src/viewer/elevator.js');
const { createFootprints } = await import('../../src/viewer/trail.js');
const { VIEW_FROM } = await import('../../src/viewer/camera-rig.js');
const { clockState } = await import('../../src/viewer/map-clock.js');
const { routeOnFreeCells } = await import('../../src/shared/tour-route.js');

const MODELS = new URL('../../public/models/organico/', import.meta.url);
const fixtureClocks = ['12:00', '21:00'];
const MAX_COPLANAR_PAIRS = 55_968; // Ratchet toward zero as each source of z-fighting is fixed; raised once, for the 200 blocks the restored office adds.

async function buildScene(t) {
  // Load the shipped GLBs through the same parser and model registry used by the viewer.
  const fetch = t.mock.method(globalThis, 'fetch', async url => new Response(await readFile(modelFile(/([^/]+)\.glb/.exec(url)[1]))));
  try {
    setOrganicAssets(await loadOrganicAssets(MODELS.href));
  } finally {
    fetch.mock.restore();
  }
  t.after(() => setOrganicAssets(null));
  applyVividPalette();
  useMetricTiling();
  const scene = new THREE.Scene();
  const localLights = createLocalLights();
  const { toonMaterial: mapMaterial, toonEntries, releaseMaterial } = createToonMaterials(localLights.patch);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1);
  const rig = { camera, viewFrom: VIEW_FROM, pixelArt: { target: { width: 96 } } };
  const elevator = createElevator({ scene, clock: () => 0, density: () => 48, toonMaterial: mapMaterial });
  const map = structuredClone(bundledMap);
  const registry = buildMap(scene, map, {
    mapMaterial, groundColor: vividGroundColor, viewFrom: VIEW_FROM, hasGrass: true, extraBlocks: [elevator.footprint]
  });
  const route = routeOnFreeCells(map, office.tour.trail);
  createFootprints(scene, route.trail, office.tour.stops, new THREE.EventDispatcher(), route.canStand);
  return { scene, toonEntries, buildRoof() {
    const roof = createRoof({ scene, rig, mapMaterial, groundColor: vividGroundColor, hasGrass: true,
      sunAxis: new THREE.Vector3(), localGain: localLights.gain, patchLocalLights: localLights.patch,
      patchPoolLights: localLights.patchPool, releaseMaterial });
    assert.ok(roof.refresh(registry.blocks), 'the bundled map must build a roof');
    assert.ok(scene.getObjectByName('roof-chess')?.isBatchedMesh, 'the organic scenery and chess must load');
    return roof;
  } };
}

test('coplanar guard reports overlapping merged and instanced triangles but accepts touching edges', () => {
  const scene = new THREE.Scene();
  const positions = [0, 0, 0, 1, 0, 0, 0, 1, 0];
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  const merged = new THREE.BufferGeometry().setAttribute('position',
    new THREE.Float32BufferAttribute([...positions, ...positions], 3));
  scene.add(new THREE.Mesh(merged, new THREE.MeshBasicMaterial({ name: 'stone' })));
  const instances = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ name: 'glass' }), 3);
  instances.setMatrixAt(0, new THREE.Matrix4().makeTranslation(0, 0, 0.0009));
  instances.setMatrixAt(1, new THREE.Matrix4().makeTranslation(1, 0, 0));
  instances.setMatrixAt(2, new THREE.Matrix4().makeTranslation(0, 0, 0.0011));
  scene.add(instances);
  const cases = coplanarOverlaps(scene);
  assert.equal(cases.length, 4);
  assert.ok(cases.every(hit => Math.abs(hit.area - 0.5) < 1e-9));
  assert.ok(cases.some(hit => hit.a.mesh === hit.b.mesh && hit.a.material === 'stone'));
  assert.ok(cases.some(hit => hit.a.mesh === hit.b.mesh && hit.a.instance === 0 && hit.b.instance === 2));
});

test('rebuilding the roof releases its own materials and keeps the shared ones', async t => {
  const { scene, buildRoof, toonEntries } = await buildScene(t);
  const roof = buildRoof();
  const own = toonEntries().filter(({ source }) => ['lawn', 'pavers'].includes(source.name)).map(({ source }) => source);
  assert.ok(own.length > 0);
  const waters = [];
  scene.getObjectByName('roof').traverse(object => { if (object.material?.isShaderMaterial) waters.push(object.material); });
  assert.ok(waters.length > 0);
  const disposed = new Set();
  for (const material of waters) material.addEventListener('dispose', () => disposed.add(material));
  const shared = toonEntries().filter(({ source }) => !own.includes(source)).length;
  roof.refresh([]);
  assert.equal(disposed.size, waters.length, 'the roof water materials are disposed');
  const left = toonEntries().map(({ source }) => source);
  assert.ok(own.filter(source => left.includes(source)).length < own.length, 'the roof ground and grass leave the palette list');
  assert.ok(toonEntries().length >= shared - own.length, 'shared materials stay');
});

test('framed office glazing butts against the mullions without a shared face', async () => {
  const { BUILDERS } = await import('../../src/scene/kind-builders.js');
  useMetricTiling();
  for (const flags of [{ isExteriorGlass: true, withMullions: true }, { frostedBand: true }]) {
    const wall = new THREE.Group();
    BUILDERS.wall(wall, { len: 2, thick: 0.1, ...flags });
    assert.equal(wall.children.length, 3);
    assert.equal(coplanarOverlaps(wall).length, 0, 'only the exposed glass and frame surfaces are drawn');
  }
});

test('the chair base is a single shell where the five arms meet', async () => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const bytes = await readFile(new URL('chair.glb', MODELS));
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const cases = coplanarOverlaps(scene);
  assert.equal(cases.length, 0, `${cases.length} coplanar triangle pairs in the chair model`);
});

test('pergola armchair feet meet the rug without duplicate contact faces', async () => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const bytes = await readFile(new URL('outdoor_armchair.glb', MODELS));
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  const support = new THREE.Mesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
  support.name = 'rug';
  scene.add(support);
  const contacts = coplanarOverlaps(scene).filter(({ a, b }) =>
    [a.mesh, b.mesh].some(mesh => mesh.split('/').at(-1).startsWith('rug#')));
  assert.equal(contacts.length, 0, `${contacts.length} coplanar triangle pairs at the armchair feet`);
});

test('desk legs join the tabletop and end at the floor without duplicate faces', async () => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const bytes = await readFile(new URL('desk.glb', MODELS));
  const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(bytes).buffer, '');
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial()));
  const cases = coplanarOverlaps(scene);
  assert.equal(cases.length, 0, `${cases.length} coplanar triangle pairs in the desk model and floor`);
});

test('the tour avoids stacking footprints where the route doubles back', () => {
  const scene = new THREE.Scene();
  const route = routeOnFreeCells(structuredClone(bundledMap), office.tour.trail);
  createFootprints(scene, route.trail, office.tour.stops, new THREE.EventDispatcher(), route.canStand);
  const cases = coplanarOverlaps(scene);
  assert.equal(cases.length, 0, `${cases.length} coplanar triangle pairs in the tour footprints`);
});

test('chess pieces and the board avoid duplicate faces at their joints', async () => {
  const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
  const loader = new GLTFLoader();
  const names = ['chess_board', 'chess_king_cream', 'chess_queen_cream', 'chess_rook_cream', 'chess_pawn_cream'];
  const overlaps = [];
  for (const name of names) {
    const bytes = await readFile(new URL(name + '.glb', MODELS));
    const { scene } = await loader.parseAsync(Uint8Array.from(bytes).buffer, '');
    const cases = coplanarOverlaps(scene);
    if (cases.length) overlaps.push([name, cases.length]);
    if (name === 'chess_pawn_cream') {
      const tiles = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial());
      scene.add(tiles);
      const contact = coplanarOverlaps(scene);
      if (contact.length) overlaps.push(['piece on tile', contact.length]);
    }
  }
  assert.deepEqual(overlaps, []);
});

const GRASS_CARD_PATHS = new Set(['grass', 'ground/verde/verde-tufts', 'roof/grass']);
const GROUND_PATHS = new Set(['ground', 'roof/ground']);

/** Pairs whose buffer triangles cannot produce a depth conflict in the rendered scene. */
function isCoplanarException({ a, b }, effects) {
  const meshPaths = [a.mesh, b.mesh].map(mesh => mesh.slice(0, mesh.lastIndexOf('#')));
  // The blade shader rotates these quads around their roots. Their buffer planes can align with
  // a lawn's axis-aligned sides. The default camera turns the rendered blades away from those side planes.
  if (meshPaths.some(path => GRASS_CARD_PATHS.has(path)) && meshPaths.some(path => GROUND_PATHS.has(path))) return true;
  // Lantern halos add light and shrine sprites blend in triangle order. With depth writes off,
  // triangles inside each effect cannot mask each other by competing for the depth buffer.
  return a.mesh === b.mesh && effects.has(meshPaths[0]);
}

test('the bundled park, offices and roof stay within the coplanar overlap limit at noon and night', async t => {
  const { scene, buildRoof } = await buildScene(t);
  const entries = [];
  const effects = new Set();
  const record = (view, hour) => {
    const cases = coplanarOverlaps(scene);
    for (const hit of cases) entries.push({ view, hour, ...hit });
    t.diagnostic(`${view} ${hour}: ${cases.length} coplanar triangle pairs`);
  };
  // The park and roof are two alternatives. The viewer hides the park as soon as the roof fits.
  record('park', '12:00');
  record('park', '21:00');
  const roof = buildRoof();
  for (const name of ['roof-halos', 'shrine-glow']) {
    assert.equal(scene.getObjectByName(name)?.material.depthWrite, false, `${name} must not write depth`);
    effects.add('roof/' + name);
  }
  for (const hour of fixtureClocks) {
    const state = clockState(officeTime(`${hour}:00`, '2026-12-14'));
    roof.update(0, state, false);
    record('roof', hour);
  }
  await t.test('the pool surface and lining share no overlapping faces', () => {
    const poolCases = entries.filter(({ a, b }) => [a.mesh, b.mesh].some(mesh => mesh.startsWith('roof/roof-pool')));
    assert.equal(poolCases.length, 0, `${poolCases.length} coplanar triangle pairs involving the pool`);
  });
  const guarded = entries.filter(entry => !isCoplanarException(entry, effects)).length;
  t.diagnostic(`${guarded} coplanar triangle pairs after ${entries.length - guarded} documented exceptions`);
  assert.ok(guarded <= MAX_COPLANAR_PAIRS,
    `${guarded} coplanar triangle pairs exceed the limit of ${MAX_COPLANAR_PAIRS}`);
});
