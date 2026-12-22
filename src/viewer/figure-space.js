import { Matrix4, Vector3 } from 'three';
import { FIGURE_PERSON_RADIUS } from '../shared/agent-look.js';
import { clearsPeople, personObstacles } from '../shared/figure-footprints.js';

const FIGURE = [{ radius: FIGURE_PERSON_RADIUS, top: 1.65 }];
const overlaps = (a, b) => a.bottom < b.top && b.bottom < a.top
  && (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < (a.radius + b.radius) ** 2;

/**
 * Measure animated geometry in the figure's coordinates. Capture the joints before a batch
 * takes the meshes out of the scene, then read the current poses from those same joints.
 */
export function captureFigurePose(root) {
  const meshParts = [];
  root.traverse(mesh => {
    if (!mesh.isMesh) return;
    mesh.updateMatrix();
    meshParts.push({ joint: mesh.parent, matrix: mesh.matrix.clone(), vertices: mesh.geometry.attributes.position });
  });
  const toRoot = new Matrix4(), toFigure = new Matrix4(), vertex = new Vector3();
  return () => {
    root.updateWorldMatrix(true, true);
    toRoot.copy(root.matrixWorld).invert();
    let radiusSquared = FIGURE_PERSON_RADIUS ** 2, bottom = 0, top = FIGURE[0].top;
    for (const { joint, matrix, vertices } of meshParts) {
      toFigure.multiplyMatrices(toRoot, joint.matrixWorld).multiply(matrix);
      for (let i = 0; i < vertices.count; i++) {
        vertex.fromBufferAttribute(vertices, i).applyMatrix4(toFigure);
        radiusSquared = Math.max(radiusSquared, vertex.x ** 2 + vertex.z ** 2);
        bottom = Math.min(bottom, vertex.y);
        top = Math.max(top, vertex.y);
      }
    }
    return [{ radius: Math.sqrt(radiusSquared), bottom, top }];
  };
}

/** Reserve each accepted pose before the next figure takes its step. */
export function createFigureSpace(map) {
  let people = personObstacles(map);
  const poses = new Map();

  function isClear(figure, parts) {
    for (const part of parts) {
      if (!clearsPeople(people, part, part.radius, part.bottom, part.top)) return false;
      for (const [other, pose] of poses) {
        if (other !== figure && other.parent && other.visible && pose.parts.some(otherPart => overlaps(part, otherPart))) return false;
      }
    }
    return true;
  }

  function footprint(figure, { x, y, z }, shape) {
    const yaw = figure.rotation.y, scale = figure.scale.x;
    return shape.map(({ radius, lead = 0, side = 0, bottom = 0, top }) => ({
      x: x + (Math.sin(yaw) * lead + Math.cos(yaw) * side) * scale,
      z: z + (Math.cos(yaw) * lead - Math.sin(yaw) * side) * scale, radius: radius * scale,
      bottom: y + bottom * scale, top: y + top * scale
    }));
  }

  return {
    /** Check the next step before advancing a route. */
    canPlace(figure, point, shape = FIGURE) { return isClear(figure, footprint(figure, point, shape)); },

    /** Try a pose, keeping the previous safe pose if someone is in the way. */
    place(figure, shape = FIGURE) {
      const { position: { x, y, z }, rotation: { y: yaw }, scale: { x: scale } } = figure;
      const parts = footprint(figure, figure.position, shape);
      if (isClear(figure, parts)) {
        figure.visible = true;
        poses.set(figure, { x, y, z, yaw, scale, parts });
        return true;
      }
      const previous = poses.get(figure);
      figure.visible = Boolean(previous && isClear(figure, previous.parts));
      if (figure.visible) {
        figure.position.set(previous.x, previous.y, previous.z);
        figure.rotation.y = previous.yaw;
        figure.scale.setScalar(previous.scale);
      }
      return false;
    },

    /** Discs a floor-level walker must route around. */
    occupied(figure, height = figure.position.y + FIGURE[0].top) {
      return [...poses].flatMap(([other, pose]) => other !== figure && other.parent && other.visible
        ? pose.parts.filter(({ bottom, top }) => bottom < height && top > 0) : []);
    },

    remove(figure) { poses.delete(figure); },

    mapChanged(next) { people = personObstacles(next); }
  };
}
