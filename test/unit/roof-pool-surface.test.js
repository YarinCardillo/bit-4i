import { test } from 'node:test';
import assert from 'node:assert/strict';
import '../support/office.js';
import { poolPlan } from '../../src/scene/roof-pool.js';
import { createPool } from '../../src/viewer/roof-pool.js';

test('PoolSurface_OnlyTheEdgeFoamMoves', () => {
  const pool = poolPlan({ x0: 44.5, z0: 48.7, x1: 68.5, z1: 60 }, { x0: 0, z0: 0, x1: 70, z1: 60 }, -0.06);
  const { surface } = createPool(pool, {}, []);
  const shader = surface.material.fragmentShader;
  const main = shader.slice(shader.indexOf('void main()'));

  assert.doesNotMatch(shader, /sparkle|glint|skyStrip|\bripple\b/i);
  assert.deepEqual(main.match(/\b(?:time|t)\b/g), ['t', 'time', 't']);
  assert.match(main, /float foamBreak = vnoise\(p \* 7\.0 \+ t \* 0\.37\);/);
});

function surfaceShader() {
  const pool = poolPlan({ x0: 44.5, z0: 48.7, x1: 68.5, z1: 60 }, { x0: 0, z0: 0, x1: 70, z1: 60 }, -0.06);
  return createPool(pool, {}, []).surface.material.fragmentShader;
}

test('PoolSurface_NoFoamLinesOverTheSteps', () => {
  assert.doesNotMatch(surfaceShader(), /treadEdge|treadPixel/);
});

test('PoolSurface_StepsAreNotTintedApartFromTheBasin', () => {
  assert.doesNotMatch(surfaceShader(), /ledge/);
});
