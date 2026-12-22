import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { isCovering } from '../../src/viewer/agent-cover.js';
import { MAP_VIEW_DIRECTION } from '../../src/shared/map-view.js';

const camera = new THREE.OrthographicCamera();
camera.position.set(...MAP_VIEW_DIRECTION).multiplyScalar(50);
camera.lookAt(0, 0, 0);
camera.updateMatrixWorld();
const toCamera = new THREE.Vector3(MAP_VIEW_DIRECTION[0], 0, MAP_VIEW_DIRECTION[2]).normalize();
const side = new THREE.Vector3(toCamera.z, 0, -toCamera.x);
const agent = new THREE.Vector3(3, 0, 2);
const personAt = (near, across) => agent.clone().addScaledVector(toCamera, near).addScaledVector(side, across);

test('Cover_PersonStandingNearerTheCamera_Covers', () => {
  assert.equal(isCovering(personAt(0.6, 0), agent, camera), true);
  assert.equal(isCovering(personAt(1.5, 0.2), agent, camera), true);
});

test('Cover_PersonBehindBesideOrFarInFront_DoesNot', () => {
  assert.equal(isCovering(personAt(-0.6, 0), agent, camera), false);
  assert.equal(isCovering(personAt(0.6, 1), agent, camera), false);
  assert.equal(isCovering(personAt(4, 0), agent, camera), false);
});
