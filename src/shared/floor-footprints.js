/** Places a local footprint rectangle in world coordinates. */
export function worldRect(entry, { w, d, cx, cz }) {
  const angle = (entry.rot ?? 0) * Math.PI / 180;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  return { w, d, cx: entry.pos[0] + cos * cx + sin * cz,
    cz: entry.pos[2] - sin * cx + cos * cz, cos, sin };
}

/** Whether an XZ point lies inside a rotated footprint. */
export function containsPoint({ w, d, cx, cz, cos, sin }, x, z) {
  const dx = x - cx, dz = z - cz;
  return Math.abs(dx * cos - dz * sin) <= w / 2 && Math.abs(dx * sin + dz * cos) <= d / 2;
}

/** The footprint and elevation of each individual floor part. */
export function floorRects(map) {
  const floors = [];
  for (const { name, blocks } of map.zones) {
    for (const entry of blocks) {
      if (entry.kind !== 'custom' || !entry.isFloor) continue;
      for (const { size, at } of entry.parts) {
        floors.push({
          ...worldRect(entry, { w: Math.abs(size[0]), d: Math.abs(size[2]), cx: at[0], cz: at[2] }),
          id: entry.id, zone: name, top: entry.pos[1] + at[1] + Math.abs(size[1]) / 2
        });
      }
    }
  }
  return floors;
}

const EXTERIOR = /\b(?:estern[oaie]|outdoor|exterior|terrace|terrazza|rooftop)\b/i;

/** The floor footprints below the office ceiling. */
export const indoorFloorRects = map => floorRects(map).filter(floor => !EXTERIOR.test(floor.id) && !EXTERIOR.test(floor.zone));

/** Axis-aligned bounds of a rotated rectangle. */
export function rectBounds({ w, d, cx, cz, cos, sin }) {
  const dx = (Math.abs(cos) * w + Math.abs(sin) * d) / 2;
  const dz = (Math.abs(sin) * w + Math.abs(cos) * d) / 2;
  return { left: cx - dx, right: cx + dx, back: cz - dz, front: cz + dz };
}
