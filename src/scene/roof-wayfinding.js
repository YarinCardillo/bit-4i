// A three-by-five alphabet for the five fingerboard labels. Each set bit is a painted pixel.
const LETTERS = {
  A: [2, 5, 7, 5, 5], B: [6, 5, 6, 5, 6], C: [3, 4, 4, 4, 3], E: [7, 4, 6, 4, 7],
  F: [7, 4, 6, 4, 4], G: [3, 4, 5, 5, 3], H: [5, 5, 7, 5, 5], I: [7, 2, 2, 2, 7],
  L: [4, 4, 4, 4, 7], O: [2, 5, 5, 5, 2], P: [6, 5, 6, 4, 4], R: [6, 5, 6, 5, 5],
  S: [3, 4, 2, 1, 6], Z: [7, 1, 2, 4, 7],
};
const PIXEL_WIDTH = 0.057, PIXEL_HEIGHT = 0.075;
const BOARD_DEPTH = 0.104, PAINT_DEPTH = 0.006;
const BOARD_MARGIN = 0.16;
const BOARD_HEIGHT = 0.47;
const POST_WIDTH = 0.15;
const SHAFT_END = -0.06;
const TIP_STEPS = [0.14, 0.11, 0.09];

/**
 * A timber post with painted fingerboards, baked into the opaque roof scenery.
 * Board turns measure from +X. The text faces the fixed isometric camera.
 * @param {number} x
 * @param {number} z
 * @param {number} top the ground under the post
 * @param {{ destination: string, turn: number }[]} arrows
 */
export function wayfindingSign(x, z, top, arrows) {
  const postHeight = 1.98 + (arrows.length - 1) * 0.61;
  const post = { material: 'oak', size: [POST_WIDTH, postHeight + 0.006, POST_WIDTH],
    at: [x, top + (postHeight - 0.006) / 2, z], isWayfindingPost: true };
  return [post, ...arrows.flatMap(({ destination, turn }, index) => {
    const labelWidth = (destination.length * 4 - 1) * PIXEL_WIDTH;
    const shaftWidth = labelWidth + 2 * BOARD_MARGIN;
    const y = top + 1.57 + index * 0.61;
    const cos = Math.cos(turn), sin = Math.sin(turn);
    const front = Math.sign(cos - sin); // The camera is south-west of these axis-aligned boards.
    const box = (material, along, height, face, size) => ({
      material, size, rotY: turn, at: [x + along * cos + face * sin, y + height, z - along * sin + face * cos],
    });
    const shaft = box('brown', SHAFT_END + shaftWidth / 2, 0, 0, [shaftWidth, BOARD_HEIGHT, BOARD_DEPTH]);
    let edge = SHAFT_END + shaftWidth;
    const tip = TIP_STEPS.map((width, step) => {
      const shape = box('brown', edge + width / 2 - 0.004, 0, 0, [width + 0.008, 0.56 - step * 0.19, 0.092 - step * 0.014]);
      edge += width;
      return shape;
    });
    const paint = [...destination].flatMap((letter, column) => LETTERS[letter].flatMap((row, line) => {
      const pixels = [];
      for (let bit = 0; bit < 3; bit++) {
        if (!(row & (4 >> bit))) continue;
        const offset = (4 * column + bit + 0.5) * PIXEL_WIDTH;
        const along = SHAFT_END + BOARD_MARGIN + (front > 0 ? offset : labelWidth - offset);
        // Sink the back of each painted pixel into the board to keep both faces out of its plane.
        pixels.push(box('beech', along, (2 - line) * PIXEL_HEIGHT, front * BOARD_DEPTH / 2,
          [PIXEL_WIDTH - 0.002, PIXEL_HEIGHT - 0.002, PAINT_DEPTH]));
      }
      return pixels;
    }));
    return [{ ...shaft, destination }, ...tip, ...paint];
  })];
}
