import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../support/office.js';
import { isMeshInView, isOnlyRoofInView } from '../../src/viewer/roof-view.js';

const roof = { x0: -40, z0: -40, x1: 35, z1: 25 }, DECK = 0, POOL_FLOOR = -2;
function viewAt(x, z, halfWidth) {
  const camera = new THREE.OrthographicCamera(-halfWidth, halfWidth, halfWidth / 2, -halfWidth / 2, 0.1, 300);
  camera.position.set(x - 40, 40, z + 40);
  camera.lookAt(x, 0, z);
  camera.updateMatrixWorld();
  return camera;
}

test('RoofView_CloseOnTheOffice_ShowsNothingUnderTheBuilding', () => {
  assert.equal(isOnlyRoofInView(viewAt(0, -5, 10), roof, DECK, POOL_FLOOR), true);
});

test('RoofView_AnyCornerPastTheEdge_ShowsTheSky', () => {
  for (const [x, z] of [[-38, -5], [33, -5], [0, 23], [0, -38]]) assert.equal(isOnlyRoofInView(viewAt(x, z, 10), roof, DECK, POOL_FLOOR), false, `${x}, ${z}`);
  assert.equal(isOnlyRoofInView(viewAt(0, -5, 80), roof, DECK, POOL_FLOOR), false, 'from afar');
});

test('RoofView_LevelView_IsNeverOnlyTheRoof', () => {
  const camera = viewAt(0, -5, 10);
  camera.position.y = 0;
  camera.lookAt(0, 0, -5);
  camera.updateMatrixWorld();
  assert.equal(isOnlyRoofInView(camera, roof, DECK, POOL_FLOOR), false);
});

test('RoofView_APondOutOfView_NeedsNoMirror', () => {
  const pond = new THREE.Mesh(new THREE.CircleGeometry(2).rotateX(-Math.PI / 2));
  pond.updateMatrixWorld();
  assert.equal(isMeshInView(viewAt(0, 0, 10), pond), true);
  assert.equal(isMeshInView(viewAt(30, 0, 10), pond), false);
});
