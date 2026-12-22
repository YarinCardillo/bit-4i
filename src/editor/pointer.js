// Pointer input on the map: tap to select, drag the selection along the floor, long press
// (touch) or Shift+click (mouse) to select several, drag on empty space to draw a selection
// rectangle (with Shift it adds; the map then pans with the middle button, Space + drag or two
// fingers), hover outline with a mouse. In comment
// mode a tap reports the point instead. Camera gestures stay with the camera rig.
import * as THREE from 'three';

const TAP_MOVE_PX = 8;
const LONG_PRESS_MS = 450;
export const SNAP_STEP = 0.05;

/**
 * @param {any} viewer
 * @param {any} selection see selection.js
 * @param {object} handlers
 * @param {() => 'edit'|'comment'|'view'} handlers.mode
 * @param {() => boolean} handlers.canPickFloors
 * @param {(moves: { id: string, pos: number[] }[]) => void} handlers.onMoveEnd
 * @param {(point: THREE.Vector3, block: THREE.Object3D|null) => void} handlers.onCommentTap
 * @param {(moving: boolean) => void} [handlers.onDragState]
 */
export function attachPointer(viewer, selection, handlers) {
  const { rig, registry } = viewer;
  const canvas = rig.renderer.domElement;
  const container = canvas.parentElement;
  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();

  function rayAt(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    ndc.set(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    raycaster.setFromCamera(ndc, rig.camera);
    return raycaster;
  }

  /** The block under a screen point: { block, point } or null. Floors only when allowed. Glass lets the ray through to a block behind it; it is picked only when nothing else is there. */
  function pick(clientX, clientY) {
    const hits = rayAt(clientX, clientY).intersectObjects(registry.worldGroup.children, true);
    let glassHit = null;
    for (const hit of hits) {
      const block = registry.findOwningBlock(hit.object);
      if (!block || !block.visible) continue;
      if (block.userData.isFloor && !handlers.canPickFloors()) continue;
      const material = hit.object instanceof THREE.Mesh ? hit.object.material : null;
      const faceMaterial = Array.isArray(material) ? material[hit.face?.materialIndex ?? 0] : material;
      // See-through only: cut-out foliage is flagged transparent at full opacity and stays pickable.
      if (faceMaterial?.transparent && faceMaterial.opacity < 1) {
        glassHit ??= { block, point: hit.point };
        continue;
      }
      return { block, point: hit.point };
    }
    return glassHit;
  }

  /** Where the ray under a screen point meets the horizontal plane at height y. */
  function floorPoint(clientX, clientY, y = 0) {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -y);
    return rayAt(clientX, clientY).ray.intersectPlane(plane, new THREE.Vector3());
  }

  /** The first surface under a screen point (any block or the ground plane). */
  function surfacePoint(clientX, clientY) {
    const hits = rayAt(clientX, clientY).intersectObjects(registry.worldGroup.children, true);
    const hit = hits.find((x) => x.object.visible || x.object.userData.isDrawnApart);
    return hit ? { point: hit.point, block: registry.findOwningBlock(hit.object) } : { point: floorPoint(clientX, clientY, 0), block: null };
  }

  function boxRect(g, e) {
    return { left: Math.min(g.x, e.clientX), top: Math.min(g.y, e.clientY), width: Math.abs(e.clientX - g.x), height: Math.abs(e.clientY - g.y) };
  }

  let gesture = null; // { id, x, y, moved, block, drag, longTimer, box }
  const pointers = new Set();

  function startDrag(grabPoint) {
    const start = selection.movable.map((b) => ({ block: b, pos: b.position.clone() }));
    registry.batches?.setMoving(start.map(({ block }) => block));
    gesture.drag = { start, height: grabPoint.y, from: floorPoint(gesture.x, gesture.y, grabPoint.y) };
    rig.controls.enabled = false;
    handlers.onDragState?.(true);
  }

  function cancelDrag() {
    if (!gesture?.drag) return;
    gesture.drag.start.forEach(({ block, pos }) => block.position.copy(pos));
    selection.redraw();
    registry.batches?.setMoving([]);
    gesture.drag = null;
    rig.controls.enabled = true;
    handlers.onDragState?.(false);
  }

  container.addEventListener('pointerdown', (e) => {
    if (e.target !== canvas) return;
    pointers.add(e.pointerId);
    if (pointers.size > 1) {
      // A second finger: the gesture belongs to the camera.
      cancelDrag();
      if (rig.pixelArt && gesture?.grab) rig.controls.enabled = true;
      clearTimeout(gesture?.longTimer);
      gesture?.box?.remove();
      gesture = null;
      return;
    }
    const mode = handlers.mode();
    if (mode === 'edit' && rig.startsPan(e)) { gesture = null; return; } // Space + drag, middle button: the map
    const hit = mode === 'edit' ? pick(e.clientX, e.clientY) : null;
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, moved: false, hit, drag: null, longTimer: null, longPressed: false, box: null };
    if (mode === 'edit' && !hit && (e.pointerType !== 'mouse' || e.button === 0)) {
      // A touch keeps the controls on: a second finger turns this into a map gesture.
      if (e.pointerType === 'mouse') rig.controls.enabled = false;
      canvas.setPointerCapture(e.pointerId); // the release counts even over a panel
      gesture.box = document.createElement('div');
      gesture.box.className = 'box-select';
      return;
    }
    if (mode !== 'edit' || !hit) return;

    const isMouse = e.pointerType === 'mouse';
    if (isMouse && e.button !== 0) return;
    if (isMouse && e.shiftKey) return; // Shift+click toggles on release
    if (isMouse && !selection.has(hit.block.userData.id)) selection.set([hit.block.userData.id]);
    if (selection.has(hit.block.userData.id)) {
      // Grab: the orbit controls must not see this press.
      rig.controls.enabled = false;
      gesture.grab = hit.point.clone();
    }
    if (!isMouse) {
      gesture.longTimer = setTimeout(() => {
        if (!gesture || gesture.moved) return;
        gesture.longPressed = true;
        selection.toggle(hit.block.userData.id);
        navigator.vibrate?.(10);
        rig.controls.enabled = true;
        gesture.grab = null;
      }, LONG_PRESS_MS);
    }
  }, { capture: true });

  container.addEventListener('pointermove', (e) => {
    if (!gesture || e.pointerId !== gesture.id) {
      if (e.pointerType === 'mouse' && e.buttons === 0 && e.target === canvas && handlers.mode() === 'edit') {
        selection.setHover(pick(e.clientX, e.clientY)?.block ?? null);
      }
      return;
    }
    if (!gesture.moved && Math.hypot(e.clientX - gesture.x, e.clientY - gesture.y) > TAP_MOVE_PX) {
      gesture.moved = true;
      clearTimeout(gesture.longTimer);
      if (gesture.grab) startDrag(gesture.grab);
      if (gesture.box) container.appendChild(gesture.box);
    }
    if (gesture.box?.isConnected) {
      const r = boxRect(gesture, e);
      Object.assign(gesture.box.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
    }
    if (!gesture.drag) return;
    const to = floorPoint(e.clientX, e.clientY, gesture.drag.height);
    if (!to || !gesture.drag.from) return;
    const snap = (v) => (e.altKey ? v : Math.round(v / SNAP_STEP) * SNAP_STEP);
    const dx = snap(to.x - gesture.drag.from.x);
    const dz = snap(to.z - gesture.drag.from.z);
    gesture.drag.start.forEach(({ block, pos }) => block.position.set(pos.x + dx, pos.y, pos.z + dz));
    selection.redraw();
  }, { capture: true });

  function end(e) {
    pointers.delete(e.pointerId);
    if (!gesture || e.pointerId !== gesture.id) return;
    const g = gesture;
    gesture = null;
    clearTimeout(g.longTimer);
    rig.controls.enabled = true;
    g.box?.remove();
    if (g.box && g.moved && e.type === 'pointerup' && handlers.mode() === 'edit') { // a mode change mid-drag cancels it
      const r = boxRect(g, e);
      const inside = [...registry.byId.values()]
        .filter((b) => b.visible && (!b.userData.isFloor || handlers.canPickFloors()) && b.userData.kind !== 'wall')
        .filter((b) => {
          const s = viewer.toScreen(b.userData.localCenter.clone().applyQuaternion(b.quaternion).add(b.position), 0);
          return s.visible && s.x >= r.left && s.x <= r.left + r.width && s.y >= r.top && s.y <= r.top + r.height;
        })
        .map((b) => b.userData.id);
      selection.set(e.shiftKey ? [...selection.ids, ...inside] : inside);
      return;
    }
    if (g.drag) {
      registry.batches?.setMoving([]);
      handlers.onDragState?.(false);
      const moves = g.drag.start
        .filter(({ block, pos }) => !block.position.equals(pos))
        .map(({ block }) => ({ id: block.userData.id, pos: block.position.toArray() }));
      if (moves.length) handlers.onMoveEnd(moves);
      return;
    }
    if (g.moved || g.longPressed || e.type === 'pointercancel') return;

    // A tap.
    const mode = handlers.mode();
    if (mode === 'comment') {
      const { point, block } = surfacePoint(e.clientX, e.clientY);
      if (point) handlers.onCommentTap(point, block);
      return;
    }
    if (mode !== 'edit') return;
    const id = g.hit?.block.userData.id;
    if (!id) selection.clear();
    else if (e.shiftKey) selection.toggle(id);
    else selection.set([id]);
  }
  container.addEventListener('pointerup', end, { capture: true });
  container.addEventListener('pointercancel', end, { capture: true });

  return {
    pick, floorPoint, surfacePoint, cancelDrag,
    get hasUnsavedChanges() {
      return gesture?.drag?.start.some(({ block, pos }) => !block.position.equals(pos)) ?? false;
    }
  };
}
