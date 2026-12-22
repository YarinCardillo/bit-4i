import { DoubleSide, Frustum, Matrix4 } from 'three';

/** Tracks the film camera and the visible geometry, lights and materials in its picture. */
export function createPictureView(scene, camera, hasNormals) {
  const frustum = new Frustum(), projection = new Matrix4();
  let previous = [], next = [];
  let draws;
  function visit(object) {
    if (!object.visible || object.isPoints || object.isLine || object.userData.isEditorHelper
      || object.userData.isOffTvShot) return;
    if (object.isLight) next.push(object.id, ...object.matrixWorld.elements, object.intensity, object.color.getHex());
    if ((object.isMesh || object.isSprite) && (!object.frustumCulled
      || (object.isSprite ? frustum.intersectsSprite(object) : frustum.intersectsObject(object)))) {
      const { material } = object;
      const materials = Array.isArray(material) ? material : [material];
      const hasNormalDraw = hasNormals && !object.isSprite && !object.userData.noOutline
        && !materials.some(item => item.transparent && item.opacity < 1);
      const passes = Array.isArray(material) ? object.geometry.groups.map(group => material[group.materialIndex]) : materials;
      for (const item of passes) {
        if (!item?.visible) continue;
        const isTwoSided = item.transparent && item.side === DoubleSide && !item.forceSinglePass;
        draws += 1 + Number(isTwoSided) + Number(hasNormalDraw);
      }
      if (object.name !== 'map-screen') {
        next.push(object.id, ...object.matrixWorld.elements, object.geometry.id);
        for (const item of materials) {
          next.push(item.id, item.visible, item.version, item.color?.getHex(), item.map?.version, item.emissiveMap?.version);
        }
      }
    }
    object.children.forEach(visit);
  }
  return {
    shouldDraw(screenMaterial, availableDraws) {
      frustum.setFromProjectionMatrix(projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
      draws = hasNormals ? 1 : 0; // the full-screen resolve
      next.push(...projection.elements, scene.background?.getHex?.(), screenMaterial.version);
      scene.children.forEach(visit);
      const shouldDraw = draws <= availableDraws
        && (next.length !== previous.length || next.some((value, i) => value !== previous[i]));
      if (shouldDraw) [previous, next] = [next, previous];
      next.length = 0;
      return shouldDraw;
    },
    reset() { previous.length = 0; }
  };
}
