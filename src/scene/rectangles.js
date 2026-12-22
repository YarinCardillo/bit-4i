/** @typedef {{ x0: number, x1: number, z0: number, z1: number }} Rect */

/** Cut out axis-aligned openings and return the remaining slabs, without overlapping faces.
 * @param {Rect} rect
 * @param {Rect[]} openings
 */
export function subtractRects(rect, openings) {
  let slabs = [rect];
  for (const cut of openings) {
    slabs = slabs.flatMap(slab => {
      const x0 = Math.max(slab.x0, cut.x0), x1 = Math.min(slab.x1, cut.x1);
      const z0 = Math.max(slab.z0, cut.z0), z1 = Math.min(slab.z1, cut.z1);
      if (x1 <= x0 || z1 <= z0) return [slab];
      return [{ ...slab, x1: x0 }, { ...slab, x0: x1 }, { x0, x1, z0: slab.z0, z1: z0 }, { x0, x1, z0: z1, z1: slab.z1 }]
        .filter(rect => rect.x1 > rect.x0 && rect.z1 > rect.z0);
    });
  }
  return slabs;
}
