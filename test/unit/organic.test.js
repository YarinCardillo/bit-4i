import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import '../support/office.js';

// The shared materials draw their textures on import; the models only need canvas dimensions.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { MAT } = await import('../../src/scene/materials.js');
const { toonMaterial, perturbBands } = await import('../../src/scene/toon.js');
const { organicMaterial, organicAssets, partsOf, setOrganicAssets, buildTestZone, TEST_ZONE } = await import('../../src/scene/organic.js');
const { buildMap } = await import('../../src/scene/map.js');

async function parts(name) {
  const buf = readFileSync(new URL(`../../public/models/organico/${name}.glb`, import.meta.url));
  const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '');
  return partsOf(gltf.scene);
}
const names = ['desk', 'chair', 'monitor', 'monitor_wide', ...new Set(TEST_ZONE.map(z => z.model))];
setOrganicAssets({ parts: Object.fromEntries(await Promise.all(names.map(async n => [n, await parts(n)]))) });

test('model materials stand for the shared ones, test-zone ones keep their colour and take a time-of-day class', () => {
  assert.equal(organicMaterial('desk_top'), MAT.deskTop);
  assert.equal(organicMaterial('chair_black'), MAT.chairBlack);
  assert.equal(organicMaterial('screen'), MAT.codeScreen);
  const own = new THREE.MeshStandardMaterial({ color: '#445566', name: 'rock_light' });
  const rock = organicMaterial('rock_light', own);
  assert.equal(rock.name, 'potGrey');
  assert.ok(rock.color.equals(own.color));
  assert.equal(organicMaterial('rock_light', own), rock);
  assert.throws(() => organicMaterial('mystery', own), /Unknown organic material "mystery"/);
});

test('few desks, chairs and monitors merge into one draw, the screens stay instanced, lit and facing the desk', () => {
  const scene = new THREE.Scene();
  const blocks = [
    { id: 'd1', kind: 'desk', pos: [0, 0, 0] }, { id: 'd2', kind: 'desk', pos: [3, 0, 0], w: 3.1 },
    { id: 'c1', kind: 'chair', pos: [0, 0, 1] }, { id: 'm1', kind: 'monitor', pos: [0, 0.76, 0], ultrawide: true }
  ];
  const registry = buildMap(scene, { ground: [], zones: [{ name: 'z', blocks }] }, { mapMaterial: toonMaterial, viewFrom: new THREE.Vector3(1, 1, 1) });
  const draws = [];
  scene.traverseVisible(o => { if (o.isMesh) draws.push(o); });
  assert.equal(draws.filter(d => d.isInstancedMesh).length, 0, 'a few copies of each model merge, none is instanced');
  assert.equal(draws.filter(d => d.userData.sourceColors).length, 1, 'the coloured parts of a few copies merge into one draw');
  const wide = new THREE.Box3().setFromObject(registry.byId.get('d2'));
  assert.ok(Math.abs(wide.max.x - wide.min.x - 3.1) < 0.01, 'a desk stretches to its entry width');
  const screen = draws.find(d => d.material === toonMaterial(MAT.codeScreen));
  assert.ok(screen, 'screens keep the shared code screen, so they switch off out of hours');
  const pos = new THREE.Vector3(), matrix = screen.matrixWorld;
  const { position, uv } = screen.geometry.attributes;
  const z = Array.from({ length: position.count }, (_, i) => pos.fromBufferAttribute(position, i).applyMatrix4(matrix).z);
  const bezel = new THREE.Box3().setFromBufferAttribute(organicAssets().parts.monitor_wide.find(p => p.material.name === 'chair_black').geometry.attributes.position);
  assert.ok(Math.max(...z) > bezel.max.z - 0.001, 'the screen is the front (+Z) face, towards the chair');
  const right = [...Array(position.count).keys()].reduce((a, i) => (pos.fromBufferAttribute(position, i).applyMatrix4(matrix).x > 0.3 ? a.concat(uv.getX(i)) : a), []);
  assert.ok(right.every(u => u > 0.9), 'the code reads left to right from the front');
});

test('the test zone is plain meshes through the toon path', () => {
  const zone = buildTestZone(toonMaterial);
  assert.equal(zone.children.length, TEST_ZONE.length);
  zone.traverse(o => { if (o.isMesh) assert.equal(o.material.isMeshToonMaterial, true); });
});

test('band perturbation shifts the toon threshold by a world-space noise', () => {
  const shader = { vertexShader: THREE.ShaderLib.toon.vertexShader, fragmentShader: THREE.ShaderLib.toon.fragmentShader };
  perturbBands(shader);
  assert.match(shader.vertexShader, /vBandWorld = \(modelMatrix \* bandWorld\)\.xyz/);
  assert.match(shader.fragmentShader, /dot\( normal, lightDirection \) \+ bandJitter\(\) \* smoothstep\(0\.0, BAND_CURVATURE, length\(fwidth\(normal\)\)\)/);
});

test('a model is fitted to the size of the boxes it replaces', async () => {
  const { fitModel } = await import('../../src/scene/organic.js');
  const unit = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);   // a 1 m model standing on the floor
  setOrganicAssets({ parts: { ...organicAssets().parts, sofa: [{ geometry: unit, material: new THREE.MeshStandardMaterial({ name: 'chair_black' }) }] } });
  const group = new THREE.Group();
  group.add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.8, 0.9).translate(0.3, 0.4, -0.1)));   // the box-built sofa
  fitModel(group, 'sofa');
  const box = new THREE.Box3().setFromObject(group);
  const near = (a, b) => Math.abs(a - b) < 1e-6;
  assert.ok(near(box.min.x, -0.7) && near(box.max.x, 1.3) && near(box.min.y, 0) && near(box.max.y, 0.8) && near(box.min.z, -0.55) && near(box.max.z, 0.35), JSON.stringify(box));
  assert.equal(group.children.length, 1, 'the boxes are gone');
  assert.ok(group.children[0].userData.isInstanced, 'the model goes through the render batches');
});
