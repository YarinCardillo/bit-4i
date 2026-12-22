import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { elevationAt, fixture, habitat, scenery, shownAtThePond, solids } from '../support/fireflies-fixture.js';
import { LAWN, LIGHT_LAWN, LIGHT_PAVERS, PAVERS } from '../../src/scene/roof-props.js';
import { snapCamera } from '../../src/viewer/pixel-art.js';

const insideSlab = ({ at, size }, { x, z }) => Math.abs(x - at[0]) <= size[0] / 2 && Math.abs(z - at[2]) <= size[2] / 2;
const top = ({ at, size }) => at[1] + size[1] / 2;
const lawns = scenery.ground.filter(({ color }) => color === LAWN || color === LIGHT_LAWN);
const paving = scenery.ground.filter(({ color }) => color === PAVERS || color === LIGHT_PAVERS);
const within = ({ x0, x1, z0, z1 }, { x, z }) => x >= x0 && x <= x1 && z >= z0 && z <= z1;

test('Fireflies_DaylightAndHorizon_HideEveryPointAndTwilightFades', () => {
  const { points, sample } = fixture();
  assert.ok(sample(10).length > 0);
  const peak = points.geometry.attributes.intensity.getX(0);
  assert.ok(sample(10, -3).length > 0);
  assert.ok(Math.abs(points.geometry.attributes.intensity.getX(0) - peak / 2) < 1e-6);
  assert.equal(sample(10, elevationAt('12:00')).length, 0);
  assert.equal(sample(10, 0).length, 0);
});

test('Fireflies_At22_StayVisibleInNatureWithOnePointBatch', () => {
  const { scene, sample, effect } = fixture();
  assert.equal(scene.children.length, 1);
  assert.equal(scene.children[0].isPoints, true);
  assert.ok(effect.sources.length >= 60 && effect.sources.length <= 120);
  for (let t = 0; t <= 45; t += 0.5) {
    const visible = sample(t);
    assert.ok(visible.length >= 24 && visible.length < effect.sources.length, `t=${t}: ${visible.length} blinking points`);
    for (const point of visible) {
      assert.ok(lawns.some(lawn => insideSlab(lawn, point) && point.y > top(lawn) && point.y < top(lawn) + 1));
    }
  }
  const { x, z, rx } = scenery.pond;
  const visible = sample(10);
  assert.ok(visible.some(p => Math.hypot(p.x - x, p.z - z) < rx + 4), 'near the pond');
  assert.ok(visible.some(p => habitat.trees.some(([x, , z]) => Math.hypot(p.x - x, p.z - z) < 3)), 'near the trees');
  const spill = effect.lightPositions.image.data;
  assert.deepEqual(visible.map(p => p.toArray()), effect.sources.flatMap(({ motionIndex }) => {
    const [x, y, z, strength] = spill.subarray(motionIndex * 4, motionIndex * 4 + 4);
    return strength > 0 ? [[x, y, z]] : [];
  }));
});

test('Fireflies_Wandering_StayOffBuildingsAndRaisedPaving', () => {
  const { sample } = fixture();
  for (let t = 0; t < 75; t += 0.5) {
    for (const point of sample(t)) {
      const lawn = lawns.find(lawn => insideSlab(lawn, point));
      assert.ok(!solids.some(solid => within(solid, point)), `building at ${point.toArray()}`);
      assert.ok(!paving.some(path => top(path) >= top(lawn) && insideSlab(path, point)), `paving at ${point.toArray()}`);
    }
  }
});

test('Fireflies_ProjectToTheSameTexelCentresAsTheSnappedCamera', () => {
  const { sample, camera, frame } = fixture();
  const snapped = camera.clone();
  for (const density of [12, 19.5, 48]) {
    for (const [width, height] of [[321, 180], [320, 181]]) {
      Object.assign(frame, { density, width, height });
      snapped.left = -width / (2 * density);
      snapped.right = -snapped.left;
      snapped.bottom = -height / (2 * density);
      snapped.top = -snapped.bottom;
      snapped.updateProjectionMatrix();
      snapCamera(camera, snapped, density, new THREE.Vector2());
      for (const point of sample(10)) {
        point.project(snapped);
        for (const texel of [(point.x + 1) * width / 2, (point.y + 1) * height / 2]) {
          assert.ok(Math.abs(texel - Math.floor(texel) - 0.5) < 0.00015, `texel=${texel}`);
        }
      }
    }
  }
});

test('Fireflies_CoreIsTwoTexelsWide', () => {
  const { points } = fixture();
  assert.match(points.material.vertexShader, /gl_PointSize = 4\.0;/);
  assert.match(points.material.fragmentShader, /floor\(gl_PointCoord \* 4\.0\)/);
  assert.match(points.material.fragmentShader, /core \? 1\.0/);
});

test('Fireflies_AtPondZoom_ShowTenToEighteenAroundTheWater', () => {
  const { mean, fewest } = shownAtThePond();
  assert.ok(mean >= 10 && mean <= 18, `mean ${mean}`);
  assert.ok(fewest >= 6, `fewest ${fewest}`);
});
