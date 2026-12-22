import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { subtractRects } from './rectangles.js';

const JOIN_TOLERANCE = 1e-8;
// The U and V directions match BoxGeometry so a cut keeps its original texture origin.
const SIDES = [
  { axis: 'x', sign: 1, u: 'z', v: 'y', uSign: -1, vSign: 1 },
  { axis: 'x', sign: -1, u: 'z', v: 'y', uSign: 1, vSign: 1 },
  { axis: 'y', sign: 1, u: 'x', v: 'z', uSign: 1, vSign: -1 },
  { axis: 'y', sign: -1, u: 'x', v: 'z', uSign: 1, vSign: 1 },
  { axis: 'z', sign: 1, u: 'x', v: 'y', uSign: 1, vSign: 1 },
  { axis: 'z', sign: -1, u: 'x', v: 'y', uSign: -1, vSign: 1 }
];

/** @typedef {{ x0: number, x1: number, y0: number, y1: number, z0: number, z1: number }} Solid */

const projection = (box, u, v) => ({ x0: box[u + '0'], x1: box[u + '1'], z0: box[v + '0'], z1: box[v + '1'] });

/**
 * Return the exposed faces of each box in a solid assembly. At coincident exterior faces, the first
 * box owns the surface. Adjacent boxes leave neither face buried at their join.
 * @param {Solid[]} boxes
 */
export function exposedBoxFaces(boxes) {
  return boxes.map((box, index) => SIDES.flatMap(side => {
    const { axis, sign, u, v } = side;
    const source = projection(box, u, v);
    const nearKey = axis + (sign > 0 ? '0' : '1'), farKey = axis + (sign > 0 ? '1' : '0');
    const plane = box[farKey];
    const cuts = boxes.flatMap((other, otherIndex) => {
      if (otherIndex === index || sign * (other[nearKey] - plane) > JOIN_TOLERANCE) return [];
      const overhang = sign * (other[farKey] - plane);
      return overhang > JOIN_TOLERANCE || (Math.abs(overhang) <= JOIN_TOLERANCE && otherIndex < index)
        ? [projection(other, u, v)] : [];
    });
    return subtractRects(source, cuts)
      .filter(rect => rect.x1 - rect.x0 > JOIN_TOLERANCE && rect.z1 - rect.z0 > JOIN_TOLERANCE)
      .map(rect => ({ ...side, ...rect, source, plane }));
  }));
}

/** Triangulate exposed rectangles with the winding and metre UVs of their original box face. */
export function boxFaceGeometry(faces, tileMetres = 1) {
  if (!faces.length) return new THREE.BufferGeometry()
    .setAttribute('position', new THREE.Float32BufferAttribute([], 3))
    .setAttribute('normal', new THREE.Float32BufferAttribute([], 3))
    .setAttribute('uv', new THREE.Float32BufferAttribute([], 2))
    .setIndex([]);
  return mergeGeometries(faces.map(({ axis, sign, u, v, uSign, vSign, source, plane, x0, x1, z0, z1 }) => {
    const geometry = new THREE.PlaneGeometry(1, 1);
    const { position, normal, uv } = geometry.attributes;
    const point = new THREE.Vector3(), facing = new THREE.Vector3();
    point[axis] = plane;
    facing[axis] = sign;
    for (let i = 0; i < position.count; i++) {
      const alongU = uv.getX(i), alongV = uv.getY(i);
      point[u] = THREE.MathUtils.lerp(x0, x1, uSign > 0 ? alongU : 1 - alongU);
      point[v] = THREE.MathUtils.lerp(z0, z1, vSign > 0 ? alongV : 1 - alongV);
      position.setXYZ(i, point.x, point.y, point.z);
      normal.setXYZ(i, facing.x, facing.y, facing.z);
      uv.setXY(i, (uSign > 0 ? point[u] - source.x0 : source.x1 - point[u]) / tileMetres,
        (vSign > 0 ? point[v] - source.z0 : source.z1 - point[v]) / tileMetres);
    }
    return geometry;
  }));
}
