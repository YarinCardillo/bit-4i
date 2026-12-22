import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ZOOM_STEPS } from '../../src/viewer/pixel-art.js';
import { TILE_SIZE, TILE_METRES } from '../../src/scene/patterns.js';
import { toonMaterial } from '../../src/scene/toon.js';
import { MeshLambertMaterial } from 'three';

test('the authoring guide uses the renderer zoom steps, pattern density and toon bands', () => {
  const guide = readFileSync(new URL('../../docs/style-guide.md', import.meta.url), 'utf8');
  const ramp = toonMaterial(new MeshLambertMaterial()).gradientMap.image.data;
  for (const rule of [ZOOM_STEPS.join(', '), ramp.join(', '), `${TILE_SIZE / TILE_METRES} texels per metre`]) {
    assert.ok(guide.includes(rule), rule);
  }
});
