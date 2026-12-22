import { Matrix4, Vector3 } from 'three';

const PLANE_TOLERANCE = 0.001;
const PARALLEL_TOLERANCE = 1e-5;
// Bucket widths, far above the tolerances so that a search rarely needs more than one bucket.
const NORMAL_STEP = 1e-3;
const DISTANCE_STEP = 0.05;
const AREA_TOLERANCE = 1e-8;
const CELL_SIZE = 1;
const MAX_CELLS = 64;
const AXES = ['x', 'y', 'z'];

function* drawRanges(mesh) {
  const { geometry, material, matrixWorld } = mesh;
  if (mesh.isBatchedMesh) {
    // Three r160 stores the live ranges separately from its shared geometry's reserved ranges.
    for (const [id, range] of mesh._drawRanges.entries()) {
      if (!mesh.getVisibleAt(id)) continue;
      const matrix = mesh.getMatrixAt(id, new Matrix4());
      if (matrix) yield { ...range, matrix: matrix.premultiply(matrixWorld), material, id };
    }
    return;
  }
  const groups = Array.isArray(material) ? geometry.groups : [{ start: 0, count: Infinity, materialIndex: 0 }];
  const range = geometry.drawRange;
  const length = geometry.index?.count ?? geometry.attributes.position.count;
  const matrix = new Matrix4();
  for (let id = 0; id < (mesh.isInstancedMesh ? mesh.count : 1); id++) {
    if (mesh.isInstancedMesh) {
      mesh.getMatrixAt(id, matrix);
      matrix.premultiply(matrixWorld);
    } else matrix.copy(matrixWorld);
    for (const group of groups) {
      const start = Math.max(group.start, range.start);
      const end = Math.min(group.start + group.count, range.start + range.count, length);
      if (end > start) yield {
        start, count: end - start, matrix, id: mesh.isInstancedMesh ? id : null,
        material: Array.isArray(material) ? material[group.materialIndex] : material
      };
    }
  }
}

function* triangles(scene) {
  scene.updateMatrixWorld(true);
  const meshes = [];
  scene.traverseVisible(mesh => { if (mesh.isMesh && mesh.geometry.attributes.position) meshes.push(mesh); });
  const edge = new Vector3();
  for (const [meshId, mesh] of meshes.entries()) {
    const { geometry } = mesh;
    const { position } = geometry.attributes;
    const parts = [];
    for (let object = mesh; object; object = object.parent) if (object.name) parts.unshift(object.name);
    const name = (parts.join('/') || 'mesh') + '#' + meshId;
    for (const range of drawRanges(mesh)) {
      if (!range.material?.visible) continue;
      for (let i = range.start; i + 2 < range.start + range.count; i += 3) {
        const points = [i, i + 1, i + 2].map(index => new Vector3()
          .fromBufferAttribute(position, geometry.index ? geometry.index.getX(index) : index).applyMatrix4(range.matrix));
        const [a, b, c] = points;
        const normal = new Vector3().subVectors(b, a).cross(edge.subVectors(c, a));
        if (normal.lengthSq() <= 4 * AREA_TOLERANCE ** 2) continue;
        normal.normalize();
        const min = AXES.map(axis => Math.min(a[axis], b[axis], c[axis]));
        const max = AXES.map(axis => Math.max(a[axis], b[axis], c[axis]));
        yield { points, normal, min, max, name, material: range.material.name || range.material.type,
          instance: range.id, triangle: i / 3 };
      }
    }
  }
}

const cross = (a, b, p) => (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);

// Intersect the projected triangles by clipping one polygon against the other's three edges.
function overlap(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a.max[i] + PLANE_TOLERANCE < b.min[i] || b.max[i] + PLANE_TOLERANCE < a.min[i]) return null;
  }
  if (1 - Math.abs(a.normal.dot(b.normal)) > PARALLEL_TOLERANCE ** 2 / 2) return null;
  const onPlane = (triangle, plane) => {
    const d = plane.normal.dot(plane.points[0]);
    return triangle.points.every(point => Math.abs(plane.normal.dot(point) - d) <= PLANE_TOLERANCE);
  };
  if (!onPlane(a, b) || !onPlane(b, a)) return null;
  const drop = AXES.reduce((best, axis) => Math.abs(a.normal[axis]) > Math.abs(a.normal[best]) ? axis : best);
  const [u, v] = AXES.filter(axis => axis !== drop);
  let polygon = a.points.map(point => [point[u], point[v]]);
  const clip = b.points.map(point => [point[u], point[v]]);
  const direction = Math.sign(cross(...clip));
  for (let i = 0; i < 3 && polygon.length >= 3; i++) {
    const start = clip[i], end = clip[(i + 1) % 3];
    const input = polygon;
    polygon = [];
    for (let j = 0; j < input.length; j++) {
      const p = input[j], q = input[(j + 1) % input.length];
      const dp = direction * cross(start, end, p), dq = direction * cross(start, end, q);
      if (dp >= 0) polygon.push(p);
      if ((dp < 0 && dq > 0) || (dp > 0 && dq < 0)) {
        const t = dp / (dp - dq);
        polygon.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]);
      }
    }
  }
  if (polygon.length < 3) return null;
  // Fan triangles also give the area-weighted centre of the intersection.
  const [origin] = polygon;
  let area = 0, centreU = 0, centreV = 0;
  for (let i = 1; i + 1 < polygon.length; i++) {
    const p = polygon[i], q = polygon[i + 1];
    const piece = Math.abs(cross(origin, p, q)) / 2;
    area += piece;
    centreU += piece * (origin[0] + p[0] + q[0]) / 3;
    centreV += piece * (origin[1] + p[1] + q[1]) / 3;
  }
  const worldArea = area / Math.abs(a.normal[drop]);
  if (worldArea <= AREA_TOLERANCE) return null;
  const centre = new Vector3();
  centre[u] = centreU / area;
  centre[v] = centreV / area;
  centre[drop] = (a.normal.dot(a.points[0]) - a.normal.dot(centre)) / a.normal[drop];
  return { area: worldArea, position: centre.toArray() };
}

const FACINGS = [1, -1];

/** The bucket of a triangle's plane: its direction and its distance from the origin, rounded down. */
const planeKey = ({ normal, points: [point] }) => [normal.x, normal.y, normal.z]
  .map(value => Math.floor(value / NORMAL_STEP)).concat(Math.floor(normal.dot(point) / DISTANCE_STEP)).join('/');

/** Every bucket that can hold a plane overlap() accepts as the same one, facing either way. */
function samePlaneKeys({ normal, points: [point] }) {
  const distance = normal.dot(point);
  // A direction off by PARALLEL_TOLERANCE moves the distance by at most that much per unit from the origin.
  const spread = PLANE_TOLERANCE + PARALLEL_TOLERANCE * point.length();
  const buckets = (value, tolerance, step) => [...new Set([value - tolerance, value + tolerance].map(end => Math.floor(end / step)))];
  return FACINGS.flatMap(facing => [normal.x, normal.y, normal.z]
    .map(value => buckets(facing * value, PARALLEL_TOLERANCE, NORMAL_STEP))
    .concat([buckets(facing * distance, spread, DISTANCE_STEP)])
    .reduce((keys, choices) => keys.flatMap(key => choices.map(choice => [...key, choice])), [[]])
    .map(key => key.join('/')));
}

/** Report all positive-area intersections between coplanar world-space triangles. */
export function coplanarOverlaps(scene) {
  // Only triangles on one plane can overlap, so each plane keeps its own spatial grid.
  const planes = new Map(), cases = [];
  const label = ({ name, material, instance, triangle }) => ({ mesh: name, material, instance, triangle });
  for (const triangle of triangles(scene)) {
    const min = triangle.min.map(value => Math.floor((value - PLANE_TOLERANCE) / CELL_SIZE));
    const max = triangle.max.map(value => Math.floor((value + PLANE_TOLERANCE) / CELL_SIZE));
    const isLarge = max.reduce((count, endpoint, axis) => count * (endpoint - min[axis] + 1), 1) > MAX_CELLS;
    const cellKeys = [];
    if (!isLarge) {
      for (let x = min[0]; x <= max[0]; x++) {
        for (let y = min[1]; y <= max[1]; y++) {
          for (let z = min[2]; z <= max[2]; z++) cellKeys.push(`${x}/${y}/${z}`);
        }
      }
    }
    const nearby = new Set();
    for (const key of samePlaneKeys(triangle)) {
      const plane = planes.get(key);
      if (!plane) continue;
      const lists = isLarge ? [plane.all] : [plane.large, ...cellKeys.map(cell => plane.cells.get(cell) ?? [])];
      for (const list of lists) for (const other of list) nearby.add(other);
    }
    for (const other of nearby) {
      const hit = overlap(triangle, other);
      if (hit) cases.push({ a: label(other), b: label(triangle), ...hit });
    }
    const key = planeKey(triangle);
    if (!planes.has(key)) planes.set(key, { all: [], large: [], cells: new Map() });
    const { all, large, cells } = planes.get(key);
    all.push(triangle);
    if (isLarge) large.push(triangle);
    for (const cell of cellKeys) {
      if (!cells.has(cell)) cells.set(cell, []);
      cells.get(cell).push(triangle);
    }
  }
  return cases;
}
