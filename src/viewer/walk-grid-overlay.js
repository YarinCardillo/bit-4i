import * as THREE from 'three';
import { buildWalkGrid, findPath } from '../shared/walk-grid.js';

const FLOOR_Y = 0.025;
const PATH_Y = 0.05;
const REBUILD_MS = 100;

function updateTint(mesh, grid) {
  mesh.material.map?.dispose();
  mesh.visible = grid.cells.length > 0;
  if (!mesh.visible) return;
  const pixels = new Uint8Array(grid.cells.length * 4).fill(255);
  for (let i = 0; i < grid.cells.length; i++) pixels[4 * i + 3] = 255 * grid.cells[i];
  const texture = new THREE.DataTexture(pixels, grid.width, grid.height);
  texture.flipY = true; // Row zero is the north edge (top of the plane).
  texture.needsUpdate = true;
  mesh.material.map = texture;
  mesh.material.needsUpdate = true;
  const w = grid.width * grid.cell, d = grid.height * grid.cell;
  mesh.scale.set(w, d, 1);
  mesh.position.set(grid.minX + w / 2, FLOOR_Y, grid.minZ + d / 2);
}

function onFloorClick(rig, select) {
  const canvas = rig.renderer.domElement;
  const ray = new THREE.Raycaster(), plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  let press = null;
  canvas.addEventListener('pointerdown', e => { press = e.button === 0 ? e : null; });
  canvas.addEventListener('pointercancel', () => { press = null; });
  canvas.addEventListener('click', e => {
    if (!press || Math.hypot(e.clientX - press.clientX, e.clientY - press.clientY) > 5) return;
    const rect = canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2((e.clientX - rect.left) * 2 / rect.width - 1, 1 - (e.clientY - rect.top) * 2 / rect.height);
    ray.setFromCamera(ndc, rig.camera);
    const point = ray.ray.intersectPlane(plane, new THREE.Vector3());
    if (point) select({ x: point.x, z: point.z });
    e.stopImmediatePropagation(); // not a press on a creature too
    press = null;
  });
}

function overlayMeshes(scene) {
  const tint = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.MeshBasicMaterial({
    color: 0x49c49a, opacity: 0.45, transparent: true, depthWrite: false
  }));
  tint.name = 'walk-grid-floor';
  tint.rotation.x = -Math.PI / 2;
  tint.userData.isEditorHelper = true;
  const line = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: 0xffc239 }));
  line.name = 'walk-grid-path';
  line.renderOrder = 1;
  scene.add(tint, line);
  return { tint, line };
}

/** Adds a static floor mask and a route between successive pairs of clicks. */
export function installWalkGrid({ scene, rig }, map) {
  const { tint, line } = overlayMeshes(scene);
  let grid = buildWalkGrid(map), timer, start, end;
  updateTint(tint, grid);
  function redraw() {
    const path = end && findPath(grid, start, end);
    line.visible = Boolean(path);
    if (!path) return;
    line.geometry.dispose();
    line.geometry = new THREE.BufferGeometry().setFromPoints(path.map(p => new THREE.Vector3(p.x, PATH_Y, p.z)));
  }
  redraw();
  onFloorClick(rig, point => {
    if (!start || end) { start = point; end = null; }
    else end = point;
    redraw();
  });
  return {
    findPath: (from, to) => findPath(grid, from, to),
    mapChanged(next) {
      clearTimeout(timer);
      timer = setTimeout(() => { grid = buildWalkGrid(next); updateTint(tint, grid); redraw(); }, REBUILD_MS);
    }
  };
}
