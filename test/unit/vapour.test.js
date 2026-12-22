// The vapour shader is the roof's and the office's alike: one program, drawn at two sizes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../support/office.js';
import { VAPOUR_RISE, createVapour } from '../../src/viewer/vapour.js';
import { createRoofAc } from '../../src/viewer/roof-ac.js';

const common = () => ({ time: { value: 0 }, density: { value: 12 }, camRight: { value: new THREE.Vector3(1, 0, 0) }, camUp: { value: new THREE.Vector3(0, 1, 0) }, tint: { value: new THREE.Color('#ffffff') } });
const units = [{ model: 'ac_unit', at: [0, 0.1, 0], rotY: 0, scale: 1 }];

test('Vapour_RoofAndOffice_ShareOneShaderAndTheRoofKeepsItsSize', () => {
  const camera = new THREE.PerspectiveCamera();
  const roof = createRoofAc({ placements: units, camera, material: new THREE.MeshBasicMaterial(), common: common() }).vapour.material;
  const steam = createVapour(common(), new Float32Array(2), new Float32Array(2), 0.35 / VAPOUR_RISE).material;
  assert.equal(roof.vertexShader, steam.vertexShader);
  assert.equal(roof.fragmentShader, steam.fragmentShader);
  assert.equal(roof.uniforms.scale.value, 1, 'the roof draws its vapour at full size');
  assert.ok(Math.abs(steam.uniforms.scale.value * VAPOUR_RISE - 0.35) < 1e-9, 'a wisp rises 0.35 m');
});

test('Vapour_Created_HoldsOneInstancePerPhase', () => {
  const vapour = createVapour(common(), new Float32Array([0, 0.5, 0.25]), new Float32Array(3));
  assert.equal(vapour.count, 3);
  assert.deepEqual([...vapour.geometry.attributes.aPhase.array], [0, 0.5, 0.25]);
});
