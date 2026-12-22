// The selected blocks: their ids, the outline boxes drawn around them, and their pivot.
import * as THREE from 'three';

const OUTLINE_COLOR = '#ffffff';
const HOVER_COLOR = '#a3a3aa';
const OUTLINE_PAD = 0.04;

function outlineBox(color) {
  const geo = new THREE.EdgesGeometry(new THREE.BoxGeometry(1, 1, 1));
  const line = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
  line.renderOrder = 999;
  line.userData.isEditorHelper = true;
  return line;
}

/** Fits an outline box around a block (its local bounds, in its own rotation). */
function fit(line, block) {
  const { localSize, localCenter } = block.userData;
  line.scale.set(localSize.x + OUTLINE_PAD, localSize.y + OUTLINE_PAD, localSize.z + OUTLINE_PAD);
  line.position.copy(localCenter).applyQuaternion(block.quaternion).add(block.position);
  line.quaternion.copy(block.quaternion);
}

/**
 * @param {THREE.Scene} scene
 * @param {any} registry block registry
 * @param {(ids: string[]) => void} onChange
 */
export function createSelection(scene, registry, onChange) {
  let ids = [];
  const outlines = [];
  const hover = outlineBox(HOVER_COLOR);
  hover.visible = false;
  scene.add(hover);

  const blocks = () => ids.map((id) => registry.byId.get(id)).filter(Boolean);

  function sync() {
    const list = blocks();
    while (outlines.length < list.length) {
      const line = outlineBox(OUTLINE_COLOR);
      scene.add(line);
      outlines.push(line);
    }
    outlines.forEach((line, i) => {
      line.visible = i < list.length;
      if (line.visible) fit(line, list[i]);
    });
  }

  function set(next) {
    ids = [...new Set(next)].filter((id) => registry.byId.has(id));
    sync();
    onChange(ids);
  }

  return {
    get ids() { return ids; },
    get blocks() { return blocks(); },
    /** The selected blocks and what stands inside or on them (who is in a booth, the monitor on a desk). */
    get movable() {
      const list = blocks();
      const out = new Set(list);
      for (const box of list) {
        if (box.userData.isFloor || box.userData.kind === 'wall') continue;
        const { localSize: size, localCenter: centre } = box.userData;
        const toLocal = box.quaternion.clone().invert();
        for (const other of registry.byId.values()) {
          if (out.has(other) || other.userData.isFloor || other.userData.kind === 'wall') continue;
          const o = other.userData.localSize;
          if (o.x * o.z >= size.x * size.z) continue;
          const p = other.position.clone().sub(box.position).applyQuaternion(toLocal);
          if (Math.abs(p.x - centre.x) <= size.x / 2 && Math.abs(p.z - centre.z) <= size.z / 2) out.add(other);
        }
      }
      return [...out];
    },
    get size() { return ids.length; },
    has: (id) => ids.includes(id),
    set,
    clear: () => set([]),
    toggle: (id) => set(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]),
    /** Keeps only ids that still exist (after blocks were rebuilt or removed) and refits. */
    refresh() {
      const kept = ids.filter((id) => registry.byId.has(id));
      if (kept.length !== ids.length) set(kept);
      else sync();
    },
    /** Redraws the outlines where the blocks are now (during a drag). */
    redraw: sync,
    setHover(block) {
      hover.visible = Boolean(block) && !ids.includes(block.userData.id);
      if (hover.visible) fit(hover, block);
    },
    /** Floor point at the middle of the selection. */
    pivot() {
      const list = blocks();
      const p = new THREE.Vector3();
      list.forEach((b) => p.add(b.position));
      return list.length ? p.divideScalar(list.length) : p;
    }
  };
}
