const GRID_SIZE = 64;
export const MAX_LIGHTS_PER_CELL = 8;
const MIN_GRID_SPAN = 1;

/** @typedef {{left: number, right: number, back: number, front: number, delay?: number}} RoomBounds */
/** @typedef {{at: number[], radius: number, rgb: number[], channel: number, halfSpan?: number[], direction?: number[], room?: RoomBounds, tag?: number, motionIndex?: number}} LocalSource */
/** @typedef {{source: LocalSource, score: number}} Candidate */

function axisBounds(items, size) {
  const x = items.length ? Math.min(...items.map(box => box.left)) : 0;
  const z = items.length ? Math.min(...items.map(box => box.back)) : 0;
  return { x, z, dx: Math.max(MIN_GRID_SPAN, Math.max(x, ...items.map(box => box.right)) - x) / size,
    dz: Math.max(MIN_GRID_SPAN, Math.max(z, ...items.map(box => box.front)) - z) / size };
}

/** Index light footprints in XZ, clipping ceiling sources to their rooms and enforcing the cell budget. */
export function buildLightGrid(/** @type {LocalSource[]} */ sources) {
  const size = GRID_SIZE;
  const spans = sources.map(({ at: [sx, , sz], halfSpan }) => {
    const hx = Math.abs(halfSpan?.[0] ?? 0), hz = Math.abs(halfSpan?.[2] ?? 0);
    return { left: sx - hx, right: sx + hx, back: sz - hz, front: sz + hz };
  });
  const bounds = spans.map(({ left, right, back, front }, index) => {
    const source = sources[index];
    const { radius, room } = source;
    return {
      left: Math.max(left - radius, room?.left ?? -Infinity),
      right: Math.min(right + radius, room?.right ?? Infinity),
      back: Math.max(back - radius, room?.back ?? -Infinity),
      front: Math.min(front + radius, room?.front ?? Infinity)
    };
  });
  const { x, z, dx, dz } = axisBounds(bounds, size);
  const candidates = Array.from({ length: size ** 2 }, () => []);
  sources.forEach((source, index) => {
    const { radius, rgb } = source;
    const span = spans[index], box = bounds[index];
    const minCol = Math.max(0, Math.floor((box.left - x) / dx));
    const maxCol = Math.min(size - 1, Math.floor((box.right - x) / dx));
    const minRow = Math.max(0, Math.floor((box.back - z) / dz));
    const maxRow = Math.min(size - 1, Math.floor((box.front - z) / dz));
    for (let row = minRow; row <= maxRow; row++) {
      for (let col = minCol; col <= maxCol; col++) {
        const left = x + col * dx, back = z + row * dz;
        const distance = Math.hypot(Math.max(0, left - span.right, span.left - left - dx),
          Math.max(0, back - span.front, span.back - back - dz));
        if (distance >= radius) continue;
        const score = Math.max(...rgb) * (1 - distance / radius) ** 2;
        candidates[row * size + col].push({ source, score });
      }
    }
  });
  let saturatedCells = 0;
  const cells = candidates.map(cell => {
    if (cell.length > MAX_LIGHTS_PER_CELL) saturatedCells++;
    // A passing firefly must not displace a stationary fixture from a full cell.
    return cell.sort((a, b) => Number(a.source.motionIndex !== undefined) - Number(b.source.motionIndex !== undefined) || b.score - a.score)
      .slice(0, MAX_LIGHTS_PER_CELL).map(({ source }) => source);
  });
  return { x, z, dx, dz, size, cells, saturatedCells };
}
