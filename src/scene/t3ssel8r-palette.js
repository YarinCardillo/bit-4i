// The default palette: the outdoor materials in the colours measured on t3ssel8r's frames (k-means on
// hand-placed areas of each material, see docs/style-guide.md, "Outdoor palette from t3ssel8r").
// Each colour is the albedo that renders the measured colour under this map's light at noon.
// Materials those scenes do not show (wood floors, fabrics, walls, metal) keep the earlier palette.

/** Shared materials, by their name in MAT. */
export const T3SSEL8R_COLORS = {
  plantGreen: '#b6d399', // measured #8fb160 (wind-animations, 00:07)
  plantDark: '#8daba8' // measured #6e8f6a
};

/** Ground entries, by their stored colour: the lawns and the stone paths. */
export const T3SSEL8R_GROUND = {
  '#243b2f': '#ceddb1', // measured lawn #a2ba70 (procedural-day-night-cycle, 00:55 noon)
  '#2d4438': '#ceddb1',
  '#334155': '#c8baa2', // measured dirt path #afa288 (same frames)
  '#475569': '#dcd2bd' // the roof's paved zones: the same path, lighter
};

/**
 * Tints per phase (linear multipliers), each fitted at the hour where that phase is pure: the light renders
 * the albedos above, and tint = his colour / our colour. Plants come from his lawn, stone from his stone path;
 * the golden hour's light (clock-lighting.js) is fitted first, so its tints stay near 1.
 */
export const T3SSEL8R_TINTS = {
  golden: { plant: [0.91, 1.28, 1.58], other: [1.14, 1.43, 1.21] },
  dusk: { plant: [1.91, 1.11, 1.26], other: [2.1, 1.06, 0.76] },
  night: { plant: [2.99, 0.94, 1.59], other: [2.07, 0.69, 0.71] }
};
