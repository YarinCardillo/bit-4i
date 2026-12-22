// The one building primitive of the map: a unit box scaled and placed inside a block group.
import * as THREE from 'three';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { boxGeo, MAT } from './materials.js';

/** Base wall height in the default 'mid' cutaway mode, in metres. */
export const BASE_WALL_H = 2.15;

let isMetricTiling = false;
const tiledGeos = new Map();

/**
 * Tiled textures (parquet, stone) keep one size in metres on every part, so a small floor shows
 * the same planks as a large one. Without it each part repeats its texture a fixed number of
 * times. Call before the map is built.
 */
export function useMetricTiling() {
  isMetricTiling = true;
  for (const mat of Object.values(MAT)) if (mat.map?.userData?.tileMetres) mat.map.repeat.set(1, 1);
}

/** A unit box whose UVs count texture tiles in metres for a part of size sx, sy, sz. */
export function tiledBoxGeo(sx, sy, sz, tileMetres, hasOpenEnds = false) {
  const key = `${sx},${sy},${sz},${tileMetres},${hasOpenEnds}`;
  let geo = tiledGeos.get(key);
  if (!geo) {
    geo = boxGeo.clone();
    if (hasOpenEnds) geo.setIndex(Array.from(boxGeo.index.array.slice(12))); // Skip the first two faces, +x and -x.
    const uv = geo.attributes.uv;
    // BoxGeometry faces, 4 vertices each: +x, -x (u along z, v along y), +y, -y (u along x,
    // v along z), +z, -z (u along x, v along y).
    const spans = [[sz, sy], [sz, sy], [sx, sz], [sx, sz], [sx, sy], [sx, sy]];
    for (let i = 0; i < uv.count; i++) {
      const [u, v] = spans[Math.floor(i / 4)];
      uv.setXY(i, (uv.getX(i) * u) / tileMetres, (uv.getY(i) * v) / tileMetres);
    }
    tiledGeos.set(key, geo);
  }
  return geo;
}

/** Adds one box part (unit cube scaled to sx, sy, sz) to a block group. */
export function addPart(group, mat, sx, sy, sz, px = 0, py = 0, pz = 0, castShadow = true) {
  const tileMetres = isMetricTiling && mat?.map?.userData?.tileMetres;
  const m = new THREE.Mesh(tileMetres ? tiledBoxGeo(sx, sy, sz, tileMetres) : boxGeo, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  group.add(m);
  return m;
}

/** True once metric tiling was asked for. */
export const isDefaultLook = () => isMetricTiling;

// A low-poly ball with smooth normals: toon bands give it a lit crown and a dark belly.
const blobGeo = (() => {
  const ico = new THREE.IcosahedronGeometry(0.5, 1);
  ico.deleteAttribute('normal');
  const geo = mergeVertices(ico);
  geo.computeVertexNormals();
  return geo;
})();

// A cluster of leaves: a round core and diamond leaves standing out of its surface, their normals
// pointing outward, so the toon bands light the cluster like a ball while its outline frays.
const LEAVES_PER_CLUSTER = 26;
const LEAF_UV_SCALE = 0.3;
const leafClusterGeo = (() => {
  const positions = [], normals = [], indices = [];
  const core = blobGeo.clone().scale(0.78, 0.78, 0.78);
  const corePos = core.attributes.position, coreNor = core.attributes.normal;
  for (let i = 0; i < corePos.count; i++) {
    positions.push(corePos.getX(i), corePos.getY(i), corePos.getZ(i));
    normals.push(coreNor.getX(i), coreNor.getY(i), coreNor.getZ(i));
  }
  indices.push(...core.index.array);
  const n = new THREE.Vector3(), u = new THREE.Vector3(), v = new THREE.Vector3(), c = new THREE.Vector3();
  for (let k = 0; k < LEAVES_PER_CLUSTER; k++) {
    // Even spread on the sphere (Fibonacci), each leaf turned by a fixed golden-angle step.
    const y = 1 - (2 * (k + 0.5)) / LEAVES_PER_CLUSTER, r = Math.sqrt(1 - y * y), a = k * 2.39996;
    n.set(Math.cos(a) * r, y, Math.sin(a) * r);
    u.set(-n.z, 0, n.x).normalize();
    if (u.lengthSq() < 0.01) u.set(1, 0, 0);
    v.crossVectors(n, u).applyAxisAngle(n, k * 1.3);
    u.crossVectors(v, n);
    c.copy(n).multiplyScalar(0.46);
    const base = positions.length / 3;
    for (const [du, dv] of [[0, 0.19], [0.1, 0], [0, -0.17], [-0.1, 0]]) {
      positions.push(c.x + u.x * du + v.x * dv + n.x * 0.04 * (dv > 0 ? 1 : 0), c.y + u.y * du + v.y * dv, c.z + u.z * du + v.z * dv);
      normals.push(n.x, n.y, n.z);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  // Batching merges geometry per material, which needs the same attributes as the boxes.
  // Spherical uvs, so the leaves pattern wraps the cluster.
  const uvs = [];
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.slice(i, i + 3);
    // Scaled down so one leaf of the pattern covers several art pixels, as his large leaves do.
    uvs.push(LEAF_UV_SCALE * (0.5 + Math.atan2(z, x) / (2 * Math.PI)), LEAF_UV_SCALE * (0.5 + y));
  }
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
})();

/** A rounded leaf cluster of the default look, placed like addPart. */
export function addBlob(group, mat, sx, sy, sz, px = 0, py = 0, pz = 0) {
  const m = new THREE.Mesh(leafClusterGeo, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(px, py, pz);
  m.castShadow = m.receiveShadow = true;
  group.add(m);
  return m;
}
