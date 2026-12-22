import * as THREE from 'three';

export const FOOTPRINT_MARGIN = 0.15; // metres of bare ground beyond an object
const WIDE_FOOTPRINT = 12; // square metres
const SLAB_HEIGHT = 0.5; // a wide, tall assembly can contain a courtyard
const THIN_WALL = 0.6;
const OFF_AXIS = 0.01;
const SURFACE_TOLERANCE = 0.001;
const IDENTITY = new THREE.Matrix4();

/** A box in its local axes, projected onto the ground after its world transform. */
export function groundFootprint(box, matrix = IDENTITY) {
  const m = matrix.elements;
  const isTilted = m[4] || m[6];
  const isSheared = Math.abs(m[0] * m[8] + m[2] * m[10]) > 1e-8;
  if (isTilted || isSheared) return groundFootprint(box.clone().applyMatrix4(matrix));
  const centre = box.getCenter(new THREE.Vector3()).applyMatrix4(matrix);
  const size = box.getSize(new THREE.Vector3());
  const top = Math.max(box.min.y * m[5], box.max.y * m[5]) + m[13];
  const scaleX = Math.hypot(m[0], m[2]), scaleZ = Math.hypot(m[8], m[10]);
  return { x: centre.x, z: centre.z, top, halfX: size.x * scaleX / 2, halfZ: size.z * scaleZ / 2,
    ux: m[0] / (scaleX || 1), uz: m[2] / (scaleX || 1), vx: m[8] / (scaleZ || 1), vz: m[10] / (scaleZ || 1) };
}

/** Bounds of a slab, paving or box entry (turned about its centre by rotY), using the same measurements as the ground builder. */
export function surfaceBounds({ at, size, rotY = 0 }) {
  const [cos, sin] = [Math.abs(Math.cos(rotY)), Math.abs(Math.sin(rotY))];
  const turned = [cos * size[0] + sin * size[2], size[1], sin * size[0] + cos * size[2]];
  return new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...at), new THREE.Vector3(...turned));
}

/** The planting window follows the centre of its placed objects. */
export function plantingCentre(blocks, boxes = []) {
  const bounds = new THREE.Box3();
  for (const block of blocks) bounds.expandByObject(block);
  for (const box of boxes) bounds.union(box);
  return bounds.getCenter(new THREE.Vector3());
}

/** Footprints that keep vegetation away: furniture and low floor slabs. A wide, tall box is a ring of walls round a courtyard, whose inside is lawn. */
export function clearFootprints(blocks) {
  const size = new THREE.Vector3();
  return blocks.map((b) => new THREE.Box3().setFromObject(b))
    .filter((box) => !box.isEmpty() && (box.getSize(size).x * size.z < WIDE_FOOTPRINT || size.y < SLAB_HEIGHT))
    .map((box) => box.expandByScalar(FOOTPRINT_MARGIN));
}

/** The footprint of each map object. Split wall assemblies so the space enclosed by them stays open. */
export function placedFootprints(blocks) {
  const footprints = [];
  const size = new THREE.Vector3();
  for (const block of blocks) {
    const box = new THREE.Box3().setFromObject(block);
    if (box.isEmpty()) continue;
    const parts = [];
    block.traverse(part => {
      if (!(part instanceof THREE.Mesh)) return;
      const source = part instanceof THREE.InstancedMesh ? part : part.geometry;
      source.boundingBox ?? source.computeBoundingBox();
      if (!source.boundingBox.isEmpty()) parts.push(groundFootprint(source.boundingBox, part.matrixWorld));
    });
    box.getSize(size);
    const isAssembly = size.x * size.z >= WIDE_FOOTPRINT && size.y >= SLAB_HEIGHT;
    const hasRotatedWall = parts.some(part =>
      Math.abs(part.ux * part.uz) > OFF_AXIS && Math.min(part.halfX, part.halfZ) * 2 < THIN_WALL);
    if (isAssembly || hasRotatedWall) footprints.push(...parts);
    else footprints.push(groundFootprint(box));
  }
  return footprints;
}

/** Query the projected objects that reach this lawn's level, including the moving edge of the vegetation. */
export function vegetationMask(footprints) {
  // Asked for every tuft while the lawns are planted: plain numbers in a row, read without touching the objects.
  const boxes = Float64Array.from(footprints.flatMap(({ x, z, top, halfX, halfZ, ux, uz, vx, vz }) => [x, z, top, halfX, halfZ, ux, uz, vx, vz]));
  return (x, y, z, reach = 0) => {
    const margin = FOOTPRINT_MARGIN + reach;
    for (let i = 0; i < boxes.length; i += 9) {
      if (boxes[i + 2] < y - SURFACE_TOLERANCE) continue;
      const dx = x - boxes[i], dz = z - boxes[i + 1], ux = boxes[i + 5], uz = boxes[i + 6], vx = boxes[i + 7], vz = boxes[i + 8];
      // The sprite or bush's world-space bounds also project onto the axes of a turned object.
      if (Math.abs(dx * ux + dz * uz) < boxes[i + 3] + margin * (Math.abs(ux) + Math.abs(uz))
        && Math.abs(dx * vx + dz * vz) < boxes[i + 4] + margin * (Math.abs(vx) + Math.abs(vz))) return true;
    }
    return false;
  };
}
