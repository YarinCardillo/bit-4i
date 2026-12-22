import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Box3, Raycaster, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { COLOURS, SPECIES } from '../../src/shared/agent-look.js';
import { VIEW_FROM } from '../../src/viewer/camera-rig.js';
import { coplanarOverlaps } from '../support/coplanar.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { createAgentFigure, loadCreatures } = await import('../../src/scene/agent-figure.js');
const boxes = new Map(SPECIES.map(species => [species, createAgentFigure({ species })]));

// Replace only the HTTP read. The app loads, clones and tints each real GLB.
async function loadFromDisk(url) {
  const file = await readFile(`public/${url}`);
  return this.parseAsync(new Uint8Array(file).buffer, '');
}

function assertBlockFigures() {
  for (const species of SPECIES) {
    const figure = createAgentFigure({ species });
    assert.ok(figure.arms.every(arm => arm.children[0].geometry.type === 'BoxGeometry'), species);
    figure.dispose();
  }
}

test('one model failing to load keeps every species on its block figure', async t => {
  const loader = t.mock.method(GLTFLoader.prototype, 'loadAsync', async function (url) {
    if (url.endsWith('/frog.glb')) throw new Error('Model unavailable');
    return loadFromDisk.call(this, url);
  });
  const warning = t.mock.method(console, 'warn', () => {});
  await loadCreatures();
  assert.equal(loader.mock.callCount(), SPECIES.length);
  assert.equal(warning.mock.callCount(), 1);
  assertBlockFigures();
});

test('a model that never answers keeps every species on its block figure after the deadline', async t => {
  t.mock.method(GLTFLoader.prototype, 'loadAsync', function (url) {
    return url.endsWith('/frog.glb') ? new Promise(() => {}) : loadFromDisk.call(this, url);
  });
  const warning = t.mock.method(console, 'warn', () => {});
  await loadCreatures(new URLSearchParams(), { timeoutMs: 20 });
  assert.equal(warning.mock.callCount(), 1);
  assertBlockFigures();
});

test('the block figure option builds every species without loading models', async t => {
  const loader = t.mock.method(GLTFLoader.prototype, 'loadAsync', loadFromDisk);
  await loadCreatures(new URLSearchParams('creature=blocchi'));
  assert.equal(loader.mock.callCount(), 0);
  assertBlockFigures();
});

test('the default loads rounded figures for every species', async t => {
  t.mock.method(GLTFLoader.prototype, 'loadAsync', loadFromDisk);
  await loadCreatures();

  for (const species of SPECIES) await t.test(`${species} has the box figure's pivots, floor and height`, () => {
    const box = boxes.get(species);
    const model = createAgentFigure({ species, colour: COLOURS[1] });
    const joints = figure => [figure.torso, figure.head, ...figure.arms, ...figure.legs, figure.tail];
    const expected = joints(box);
    for (const [i, joint] of joints(model).entries()) {
      const pivot = expected[i];
      if (!pivot) { assert.equal(joint, null); continue; }
      assert.ok(joint?.isGroup);
      assert.equal(joint.parent, pivot.parent === box.root ? model.root : model.torso);
      assert.ok(joint.position.distanceTo(pivot.position) < 1e-6, joint.name);
      assert.ok(joint.children.some(child => child.isMesh && child.geometry.type === 'BufferGeometry'));
    }
    assert.ok(model.torso.children.some(child => child.material?.color.getHexString() === COLOURS[1].slice(1)));
    const bounds = new Box3().setFromObject(model.root);
    const height = new Box3().setFromObject(box.root).getSize(new Vector3()).y;
    assert.ok(Math.abs(bounds.min.y) < 1e-6);
    assert.ok(Math.abs(bounds.getSize(new Vector3()).y / height - 1) <= 0.1);
    model.dispose();
    box.dispose();
  });
});

test('each rounded creature has two close capsule eyes with one small catchlight per eye', async t => {
  const loader = new GLTFLoader();
  const ray = new Raycaster(new Vector3(), new Vector3(0, 0, -1));

  for (const species of SPECIES) await t.test(species, async () => {
    const { scene } = await loadFromDisk.call(loader, `models/creature/${species}.glb`);
    scene.updateMatrixWorld(true);
    const head = scene.getObjectByName('head');
    const ink = head.children.find(part => part.material.name === 'eye');
    const light = head.children.find(part => part.material.name === 'light');
    const bounds = (mesh, inRegion) => {
      const area = new Box3(), point = new Vector3();
      const positions = mesh.geometry.getAttribute('position');
      for (let i = 0; i < positions.count; i++) {
        point.fromBufferAttribute(positions, i);
        if (inRegion(point)) area.expandByPoint(point);
      }
      return area;
    };

    for (const side of [-1, 1]) {
      const frog = species === 'frog';
      const x = frog ? 0.146 : 0.088;
      const eye = bounds(ink, p => side * p.x > 0.055 && (!frog || p.y > 0.35));
      const size = eye.getSize(new Vector3());
      const centre = eye.getCenter(new Vector3());
      assert.ok(Math.abs(centre.x - side * x) < 0.002, `eye centre: ${centre.x}`);
      assert.ok(size.x >= 0.05 && size.x <= 0.066, `eye width: ${size.x}`);
      assert.ok(size.y >= 0.08 && size.y <= 0.098, `eye height: ${size.y}`);
      const cap = bounds(ink, p => eye.containsPoint(p) && p.y > eye.max.y - 0.001);
      assert.ok(cap.getSize(new Vector3()).x < size.x * 0.5, 'rounded tip');
      const glint = bounds(light, p => p.z > eye.max.z && Math.abs(p.x - centre.x) < size.x / 2
        && p.y > centre.y && p.y < eye.max.y + 0.01);
      const glintWidth = glint.getSize(new Vector3()).x;
      assert.ok(glintWidth >= 0.01 && glintWidth <= 0.026, `small catchlight: ${glintWidth}`);
      const shine = head.localToWorld(new Vector3(centre.x - 0.004, centre.y + 0.022, 1));
      ray.ray.origin.copy(shine);
      assert.equal(ray.intersectObject(head, true)[0]?.object, light, 'catchlight sits in front of the pupil');
    }
  });
});

test('block figures keep the same eye spacing and show a catchlight above each pupil', () => {
  const ray = new Raycaster(new Vector3(), new Vector3(0, 0, -1));
  for (const [species, { root, head, mats }] of boxes) {
    root.updateMatrixWorld(true);
    const eyeHeight = species === 'frog' ? 0.495 : 0.25;
    for (const side of [-1, 1]) {
      const x = side * (species === 'frog' ? 0.146 : 0.088);
      ray.ray.origin.set(x, head.position.y + eyeHeight - 0.02, 1);
      assert.equal(ray.intersectObject(head, true)[0]?.object.material, mats.eye, species);
      ray.ray.origin.set(x - 0.004, head.position.y + eyeHeight + 0.022, 1);
      assert.equal(ray.intersectObject(head, true)[0]?.object.material, mats.light, species);
    }
    assert.deepEqual(coplanarOverlaps(head), [], species);
  }
});

test('the rounded cat keeps a visible pupil across the 24 px/m pixel grid', async () => {
  const { scene } = await loadFromDisk.call(new GLTFLoader(), 'models/creature/cat.glb');
  scene.updateMatrixWorld(true);
  const head = scene.getObjectByName('head');
  const ink = head.children.find(part => part.material.name === 'eye');
  const direction = new Vector3(0, VIEW_FROM.y, Math.hypot(VIEW_FROM.x, VIEW_FROM.z));
  const up = new Vector3(0, direction.z, -direction.y);
  const centre = head.localToWorld(new Vector3(0, 0.278, 0.235)).add(direction);
  const ray = new Raycaster(new Vector3(), direction.clone().negate());
  const density = 24;
  const phases = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875];
  for (const x of phases) for (const y of phases) {
    let hasPupil = false;
    for (let col = -3; col <= 3 && !hasPupil; col++) for (let row = -2; row <= 2 && !hasPupil; row++) {
      ray.ray.origin.copy(centre).addScaledVector(up, (row + y) / density);
      ray.ray.origin.x += (col + x) / density;
      const [hit] = ray.intersectObject(head, true);
      hasPupil = hit?.object === ink && Math.abs(hit.point.x) > 0.055;
    }
    assert.ok(hasPupil, `no pupil at pixel phase ${x}, ${y}`);
  }
});
