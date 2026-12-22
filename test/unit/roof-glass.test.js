import assert from 'node:assert/strict';
import { test } from 'node:test';
import '../support/office.js';
import { createRoofGlass } from '../../src/viewer/roof-glass.js';

test('the wet parapet transmits the basin at noon and at night', () => {
  const pool = { surfaceY: 0, floorY: -1.3 };
  const panes = [{ x0: 0, x1: 3, z0: 1, z1: 1, y0: pool.floorY, y1: 0.9 }];
  const { material } = createRoofGlass(panes, pool, {});

  assert.ok(material.transparent);
  assert.equal(material.depthWrite, false);
  assert.equal(material.uniforms.waterY.value, pool.surfaceY);
  const opacity = material.uniforms.wetOpacity?.value;
  assert.ok(opacity, 'the submerged pane has separate noon and night opacities');
  for (const value of opacity.toArray()) {
    assert.ok(value >= 0.25 && value <= 0.6, 'the water section keeps colour and transmits at least 40%');
  }
});
