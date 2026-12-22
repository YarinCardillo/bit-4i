import { test } from 'node:test';
import assert from 'node:assert/strict';
import { map } from '../support/office.js';
import { FIGURE_HALF_WIDTH } from '../../src/shared/agent-look.js';
import { buildWalkGrid, footprintsOf } from '../../src/shared/walk-grid.js';

/** Distance from a point to a rotated rectangle, 0 inside it. */
function distanceTo({ w, d, cx, cz, cos, sin }, x, z) {
  const dx = x - cx, dz = z - cz;
  const along = Math.abs(dx * cos - dz * sin) - w / 2, across = Math.abs(dx * sin + dz * cos) - d / 2;
  return Math.hypot(Math.max(along, 0), Math.max(across, 0));
}

test('WalkGrid_FigureOnAnyOpenCell_NeverOverlapsAnObstacle', () => {
  const grid = buildWalkGrid(map), obstacles = footprintsOf(map);
  const overlaps = [];
  for (let z = 0; z < grid.height; z++) {
    for (let x = 0; x < grid.width; x++) {
      if (grid.cells[z * grid.width + x] !== 1) continue;
      const px = grid.minX + (x + 0.5) * grid.cell, pz = grid.minZ + (z + 0.5) * grid.cell;
      const hit = obstacles.find(rect => distanceTo(rect, px, pz) < FIGURE_HALF_WIDTH - 1e-9);
      if (hit) overlaps.push(`${px.toFixed(2)},${pz.toFixed(2)}`);
    }
  }
  assert.equal(overlaps.length, 0, `${overlaps.length} open cells, first ${overlaps.slice(0, 5)}`);
});
