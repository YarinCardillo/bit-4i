// Doors that slide or swing open when a walker comes near and close behind it. The moving parts leave their
// zone's batch once and are drawn here, one instanced mesh per surface for all the doors, so a
// moving leaf only writes its matrix.
import * as THREE from 'three';
import { CLOSED, hingedSide, nextDoor, slideSide, slidingDoorOf } from '../shared/doors.js';
import { createSpring, MAX_SPRING_SECONDS } from './spring.js';
import { createTwos } from './twos.js';

const SLIDE_SPRING = { f: 1.2, zeta: 1, r: 0 };
const HIDDEN = new THREE.Matrix4().makeScale(0, 0, 0);

// The leaf is drawn before the other glass and writes no depth: whatever the order of the panes around it,
// none of them disappears. The colour object stays shared, so the time-of-day tints reach it.
const leafMaterials = new Map();
function leafMaterial(source) {
  if (!leafMaterials.has(source)) {
    const material = source.clone();
    material.color = source.color;
    material.depthWrite = false;
    material.onBeforeCompile = source.onBeforeCompile;
    material.customProgramCacheKey = source.customProgramCacheKey;
    leafMaterials.set(source, material);
  }
  return leafMaterials.get(source);
}

/**
 * Install on the default look's frame loop, before the clock first tints the materials.
 * @param {any} viewer
 * @param {any} initialMap
 * @param {{ getWalkers: () => THREE.Vector3[] }} options world positions of whoever opens doors
 */
export function installDoors(viewer, initialMap, { getWalkers }) {
  const { registry } = viewer;
  const group = new THREE.Group();
  group.name = 'sliding-doors';
  viewer.scene.add(group);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  const twos = createTwos();
  let doors = new Map(), previous = 0, needsDraw = false;

  function createDoor(block, parts) {
    for (const part of parts) part.userData.isDrawnApart = true;
    registry.batches.invalidate(block);
    return { block, state: CLOSED, spring: createSpring(SLIDE_SPRING, [0]), isDragged: false,
      parts: parts.map(part => ({ part, x: part.position.x, z: part.position.z })) };
  }

  /** What makes a block a door: its moving parts, how far they go and the move itself; null for any other block. */
  function doorForm(map, entry, block) {
    const slider = slidingDoorOf(entry);
    if (slider) {
      return { parts: slider.parts.map(i => block.children[i]), travel: slideSide(map, entry) * slider.width,
        move: ({ part, x }, offset) => { part.position.x = x + offset; } };
    }
    const side = hingedSide(map, entry);
    if (!side) return null;
    const hinge = side * Math.max(...entry.parts.map(p => p.size[0])) / 2;
    // A quarter turn about the hinge, out towards the door's local +z.
    return { parts: [...block.children], travel: side * Math.PI / 2, move: ({ part, x, z }, angle) => {
      part.position.x = hinge + (x - hinge) * Math.cos(angle) + z * Math.sin(angle);
      part.position.z = z * Math.cos(angle) - (x - hinge) * Math.sin(angle);
      part.rotation.y = angle;
    } };
  }

  function rebuildMeshes() {
    for (const mesh of group.children) /** @type {THREE.InstancedMesh} */ (mesh).dispose();
    group.clear();
    const surfaces = new Map();
    for (const door of doors.values()) for (const { part } of door.parts) {
      const key = part.geometry.id + '/' + part.material.id;
      if (!surfaces.has(key)) surfaces.set(key, []);
      surfaces.get(key).push({ door, part });
      door.isChanged = true;
    }
    for (const items of surfaces.values()) {
      const { geometry, material, castShadow, receiveShadow } = items[0].part;
      const mesh = new THREE.InstancedMesh(geometry, material.transparent ? leafMaterial(material) : material, items.length);
      if (material.transparent) mesh.renderOrder = -1;
      Object.assign(mesh, { castShadow, receiveShadow });
      mesh.userData.items = items;
      group.add(mesh);
    }
    needsDraw = true;
  }

  function draw() {
    for (const mesh of /** @type {THREE.InstancedMesh[]} */ (group.children)) {
      let isChanged = false;
      mesh.userData.items.forEach(({ door, part }, i) => {
        if (!door.isChanged) return; // only the doors that moved are written again
        isChanged = true;
        part.updateWorldMatrix(true, false);
        mesh.setMatrixAt(i, door.isDragged ? HIDDEN : part.matrixWorld);
      });
      if (!isChanged) continue;
      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingSphere();
    }
    for (const door of doors.values()) door.isChanged = false;
    needsDraw = false;
  }

  function operate(door, walkers, dt) {
    const { x, z } = door.block.position;
    let distance = Infinity;
    for (const walker of walkers) distance = Math.min(distance, Math.hypot(walker.x - x, walker.z - z));
    door.state = nextDoor(door.state, distance, dt);
    const target = [door.state.isOpen ? door.travel : 0];
    const before = door.spring.value[0];
    if (motion.matches || door.spring.isAtRest(target)) door.spring.reset(target);
    else door.spring.update(dt, target);
    const [offset] = door.spring.value;
    if (offset === before) return;
    for (const item of door.parts) door.move(item, offset);
    door.isChanged = needsDraw = true;
  }

  function step({ elapsed }) {
    if (document.hidden) return;
    // While the editor drags blocks of a zone, the zone draws its own parts, these included.
    for (const door of doors.values()) {
      const isDragged = door.block.parent?.visible ?? false;
      if (isDragged !== door.isDragged) door.isChanged = needsDraw = true;
      door.isDragged = isDragged;
    }
    const held = twos.advance(elapsed);
    if (held !== null) {
      const dt = Math.min(MAX_SPRING_SECONDS, elapsed - previous);
      previous = elapsed;
      const walkers = getWalkers();
      for (const door of doors.values()) operate(door, walkers, dt);
    }
    if (needsDraw) draw();
  }

  /** Finds the doors again after an edit; a door whose block was not rebuilt keeps its place. */
  function mapChanged(map) {
    const next = new Map();
    for (const entry of map.zones.flatMap(zone => zone.blocks)) {
      const block = registry.byId.get(entry.id), form = block && doorForm(map, entry, block);
      if (!form) continue;
      const known = doors.get(entry.id);
      const door = known?.block === block ? known : createDoor(block, form.parts);
      door.travel = form.travel;
      door.move = form.move;
      next.set(entry.id, door);
    }
    doors = next;
    rebuildMeshes();
  }

  mapChanged(initialMap);
  registry.batches.flush();
  draw();
  viewer.events.addEventListener('frame', step);
  return { mapChanged };
}
