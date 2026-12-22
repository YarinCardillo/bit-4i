// What of the roof a view can show, so that what it cannot is not drawn.
import * as THREE from 'three';

const CORNERS = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
const MARGIN = 1; // metres short of the edge, where the ledge and the pool's glass are

/**
 * Whether every ray of an orthographic view goes down through the roof's rectangle, from the deck to `floorY` under it:
 * the building stops them all there, so nothing below or around it can show.
 * @param {THREE.OrthographicCamera} camera placed (its matrixWorld is current)
 * @param {{ x0: number, z0: number, x1: number, z1: number }} roof
 * @param {number} deckY
 * @param {number} floorY
 */
export function isOnlyRoofInView(camera, roof, deckY, floorY) {
  const along = new THREE.Vector3(0, 0, -1).transformDirection(camera.matrixWorld), from = new THREE.Vector3();
  if (along.y >= 0) return false;
  return CORNERS.every(([right, up]) => {
    from.set(right, up, -1).unproject(camera);
    return [deckY, floorY].every(y => {
      const reach = (y - from.y) / along.y, x = from.x + along.x * reach, z = from.z + along.z * reach;
      return x > roof.x0 + MARGIN && x < roof.x1 - MARGIN && z > roof.z0 + MARGIN && z < roof.z1 - MARGIN;
    });
  });
}

const frustum = new THREE.Frustum(), viewProjection = new THREE.Matrix4();
/** @param {THREE.Camera} camera @param {THREE.Mesh} mesh */
export function isMeshInView(camera, mesh) {
  frustum.setFromProjectionMatrix(viewProjection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
  return frustum.intersectsObject(mesh);
}
