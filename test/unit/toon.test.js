import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

test('toon mapping shares a three-band ramp and retains face maps, tint, glass and lit displays', async () => {
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const map = new THREE.Texture();
  const glass = new THREE.MeshLambertMaterial({ color: '#b2cfe7', map, opacity: 0.58, transparent: true });
  const display = new THREE.MeshBasicMaterial({ map });
  const [a, b] = [glass, display].map(toonMaterial);
  assert.equal(a, toonMaterial(glass));
  assert.equal(a.isMeshToonMaterial, true);
  assert.equal(a.map, map);
  assert.equal(a.transparent, true);
  assert.equal(a.opacity, glass.opacity);
  assert.ok(a.color.equals(glass.color));
  assert.equal(a.gradientMap, b.gradientMap);
  assert.equal(a.gradientMap.image.width, 3);
  assert.equal(new Set(a.gradientMap.image.data).size, 3);
  assert.equal(a.gradientMap.magFilter, THREE.NearestFilter);
  assert.equal(b.emissiveMap, map);
});
