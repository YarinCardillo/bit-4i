import { buildWalkGrid } from './walk-grid.js';

const ROOM_MARGIN = 0.1;
const NEIGHBOURS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/** Walls and solid structural blocks that separate neighbouring rooms. */
export const isRoomBarrier = block => block.kind === 'wall'
  || (block.kind === 'custom' && !block.isFloor && block.category === 'Struttura');

/** Find contiguous floor regions separated by walls and solid structural blocks such as doors. */
export function roomRegions(map, floors) {
  // A door that people walk through still closes its room.
  const barriers = { zones: map.zones.map(zone => ({ ...zone, blocks: zone.blocks.filter(block => block.isFloor || isRoomBarrier(block)).map(block => ({ ...block, isPassable: false })) })) };
  return connectedRegions(buildWalkGrid(barriers, { radius: ROOM_MARGIN, floors }));
}

/** The parts of a grid whose open cells join: each as its cells, and the part (from 1, 0 for none) at a point. */
export function connectedRegions(grid) {
  const { width, height, minX, minZ, cell, cells } = grid;
  const labels = new Int32Array(cells.length);
  const regions = [];
  for (let start = 0; start < labels.length; start++) {
    if (!cells[start] || labels[start]) continue;
    const region = [start];
    regions.push(region);
    labels[start] = regions.length;
    for (const index of region) {
      const col = index % width, row = Math.floor(index / width);
      for (const [dc, dr] of NEIGHBOURS) {
        const c = col + dc, r = row + dr;
        if (c < 0 || r < 0 || c >= width || r >= height) continue;
        const neighbour = r * width + c;
        if (labels[neighbour] || !cells[neighbour]) continue;
        labels[neighbour] = regions.length;
        region.push(neighbour);
      }
    }
  }
  const centre = index => [minX + (index % width + 0.5) * cell, minZ + (Math.floor(index / width) + 0.5) * cell];
  const labelAt = (x, z) => {
    const col = Math.floor((x - minX) / cell), row = Math.floor((z - minZ) / cell);
    return col < 0 || col >= width || row < 0 || row >= height ? 0 : labels[row * width + col];
  };
  return { grid, labels, regions, centre, labelAt };
}
