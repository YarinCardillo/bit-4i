import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import '../support/office.js';
import { fountainScenery } from '../../src/scene/roof-fountain.js';
import { createFountain } from '../../src/viewer/roof-fountain.js';

const top = -0.08, waterY = -0.07;
const { basin, placement } = fountainScenery(3, -4, top);
const water = { time: { value: 0 }, density: { value: 32 }, tint: { value: new THREE.Color('white') },
  camRight: { value: new THREE.Vector3(1, 0, 0) }, camUp: { value: new THREE.Vector3(0, 1, 0) },
  towardCamera: { value: new THREE.Vector2(-1, 1).normalize() } };
const objects = [];
const fountain = createFountain(basin, water, object => { objects.push(object); return object; }, waterY);
const [mesh] = objects;
const glb = readFileSync(new URL('../../public/models/organico/fountain_basin.glb', import.meta.url));
const { scene } = await new GLTFLoader().parseAsync(Uint8Array.from(glb).buffer, '');
scene.scale.setScalar(placement.scale);
scene.position.fromArray(placement.at);
scene.updateMatrixWorld(true);

test('Fountain_BowlWater_FillsTheOpeningAboveTheStoneBed', () => {
  const ray = new THREE.Raycaster(new THREE.Vector3(basin.x, 2, basin.z), new THREE.Vector3(0, -1, 0));
  const [stone] = ray.intersectObject(scene);
  mesh.updateMatrixWorld();
  const [surface] = ray.intersectObject(mesh);
  assert.ok(surface.point.y > stone.point.y, 'water sits above the goblet floor');
  const rim = new THREE.Box3().setFromObject(scene).max.y;
  assert.ok(surface.point.y < rim && rim - surface.point.y < 0.04, 'water fills to just below the rim');
  const openingRadius = 0.60 * placement.scale;
  ray.ray.origin.x += openingRadius * 0.94;
  assert.ok(ray.intersectObject(mesh)[0].point.y > 0.5, 'water reaches the inner lip');
});

test('Fountain_Overflow_ConnectsTheGobletToTheBasinInTheExistingDraw', () => {
  assert.equal(objects.filter(object => object.isMesh).length, 1);
  assert.equal(mesh.geometry.groups.length, 0);
  assert.equal(mesh.material.uniforms.time, water.time);
  assert.equal(mesh.material.uniforms.density, water.density);
  const { position, waterPart } = mesh.geometry.attributes;
  assert.ok(waterPart, 'the batch labels basin, bowl and overflow vertices');
  const sections = new Map();
  for (let i = 0; i < position.count; i++) {
    const part = waterPart.getX(i);
    if (!sections.has(part)) sections.set(part, new THREE.Box3());
    sections.get(part).expandByPoint(new THREE.Vector3().fromBufferAttribute(position, i));
  }
  assert.equal(sections.size, 3);
  const [lower, upper, stream] = [...sections.values()];
  assert.ok(stream.min.y <= lower.max.y && stream.max.y > upper.max.y, 'water crests the lip and reaches the basin');
  const width = stream.getSize(new THREE.Vector3());
  assert.ok(width.x < basin.bowl.radius && width.z < basin.bowl.radius, 'overflow remains a narrow strand');
  assert.ok(Math.max(Math.abs(stream.max.x), Math.abs(stream.min.x), Math.abs(stream.max.z), Math.abs(stream.min.z)) < basin.opening);

  assert.equal(fountain.update(0, 0), 0);
  const gain = fountain.update(1, 0);
  assert.equal(mesh.material.uniforms.night.value, 1);
  assert.ok(gain > 0);
  assert.equal(fountain.sources.length, 2);
  assert.ok(fountain.sources.every(source => source.rgb[2] > 0));
  assert.ok(fountain.sources[1].at[1] > basin.bowl.height);
  assert.ok(objects.every(object => !object.isLight));
});
