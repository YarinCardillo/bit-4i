import { MAT, boxGeo } from './materials.js';
import { addPart } from './parts.js';
import { snackWraps } from './organic-models/storage.js';

const STREAK_TEXEL = 6;
const WRAPPER_ROWS = 4;
const WRAPPERS_PER_ROW = 3;
const GLASS_DEPTH_FRACTION = 0.25;
const stripWidth = snackWraps?.map.image.width ?? 0;
const printedBoxes = Array.from({ length: stripWidth }, (_, texel) => {
  const geometry = boxGeo.clone();
  const uv = geometry.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, (texel + 0.5) / stripWidth, 0.5);
  return geometry;
});

/** Adds the snack display to the front of the cabinet, with one shared palette for all its detail. */
export function addSnackWindow(group, pane) {
  const [width, height, depth] = pane.size;
  const [x, y, z] = pane.at;
  const front = z + depth / 2;
  const glassDepth = depth * GLASS_DEPTH_FRACTION;
  // Keep the outside face and leave room for the packets in front of the cabinet.
  addPart(group, MAT.glassExt, width, height, glassDepth, x, y, front - glassDepth / 2, false);

  for (let row = 0; row < WRAPPER_ROWS; row++) {
    for (let column = 0; column < WRAPPERS_PER_ROW; column++) {
      const packet = addPart(group, snackWraps, width * 0.23, height * 0.14, depth * 0.22,
        x + (column - 1) * width * 0.27, y + (row - 1.5) * height * 0.21, front - depth * 0.43, false);
      packet.name = 'snack packet';
      packet.geometry = printedBoxes[(row + 2 * column) % STREAK_TEXEL];
    }
  }
  for (const [offsetX, offsetY, length, thickness] of [[-0.23, 0.09, 0.43, 0.05], [0.01, -0.05, 0.23, 0.025]]) {
    const streak = addPart(group, snackWraps, width * thickness, height * length, depth * 0.04,
      x + width * offsetX, y + height * offsetY, front - depth * 0.03, false);
    streak.name = 'glass streak';
    streak.geometry = printedBoxes[STREAK_TEXEL];
    streak.rotation.z = -0.5;
  }
}
