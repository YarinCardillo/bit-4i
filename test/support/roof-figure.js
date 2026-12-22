// How one of the office's figures stands on the bench the roof gives it.
import assert from 'node:assert/strict';
import * as THREE from 'three';

/** Every foot has the seat under it, and the figure is clear of the backrest and of every fence. */
export async function assertStandsOnBench(scenery, figureModel, benchModel, loadModel) {
  const { partsOf } = await import('../../src/scene/organic.js');
  const position = (object, { at, rotY = 0, scale = 1 }) => {
    object.position.fromArray(at);
    object.rotation.y = rotY;
    object.scale.fromArray(Array.isArray(scale) ? scale : [scale, scale, scale]);
    object.updateMatrixWorld(true);
    return object;
  };
  const [placement] = scenery.placements.filter(({ model }) => model === figureModel);
  assert.ok(placement, `${figureModel} is on the roof`);
  const at = new THREE.Vector3().fromArray(placement.at);
  const distance = item => at.distanceToSquared(new THREE.Vector3().fromArray(item.at));
  const [seatPlacement] = scenery.placements.filter(({ model }) => model === benchModel)
    .sort((a, b) => distance(a) - distance(b));
  const figure = position(await loadModel(figureModel), placement);
  const bench = position(await loadModel(benchModel), seatPlacement);
  const figureBounds = new THREE.Box3().setFromObject(figure, true);
  const alongFloor = box => box.clone().set(box.min.clone().setY(0), box.max.clone().setY(0));
  const footprint = alongFloor(figureBounds);
  const ray = new THREE.Raycaster(new THREE.Vector3(), new THREE.Vector3(0, -1, 0));
  const tolerance = 0.001;
  const vertex = new THREE.Vector3();
  const benchLocalVertex = new THREE.Vector3();
  const benchLocalFigure = new THREE.Box3();
  // Include both edges of the thin figure's feet, whose front edge rises 9 mm.
  for (const { geometry } of partsOf(figure)) {
    const points = geometry.attributes.position;
    for (let i = 0; i < points.count; i++) {
      vertex.fromBufferAttribute(points, i);
      benchLocalFigure.expandByPoint(bench.worldToLocal(benchLocalVertex.copy(vertex)).setY(0));
      if (vertex.y > figureBounds.min.y + 0.01) continue;
      ray.ray.origin.copy(vertex).y += 0.02;
      const [hit] = ray.intersectObject(bench);
      assert.ok(hit && Math.abs(hit.point.y - figureBounds.min.y) < tolerance,
        `each foot or stand corner has solid seat directly below it (x=${vertex.x.toFixed(3)}, z=${vertex.z.toFixed(3)})`);
    }
  }

  const backrest = new THREE.Box3();
  for (const { geometry } of partsOf(bench)) {
    const points = geometry.attributes.position;
    for (let i = 0; i < points.count; i++) {
      vertex.fromBufferAttribute(points, i);
      if (vertex.y > figureBounds.min.y + tolerance) backrest.expandByPoint(bench.worldToLocal(vertex).setY(0));
    }
  }
  assert.ok(!benchLocalFigure.intersectsBox(backrest), 'the figure clears the backrest');

  for (const model of ['log_rail', 'railing']) {
    const fence = await loadModel(model);
    for (const segment of scenery.placements.filter(placement => placement.model === model)) {
      const bounds = new THREE.Box3().setFromObject(position(fence, segment), true);
      assert.ok(!footprint.intersectsBox(alongFloor(bounds)), `the figure clears ${model}`);
    }
  }
}
