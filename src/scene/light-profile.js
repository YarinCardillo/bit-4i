// Numbers shared by the light shader (as GLSL constants) and by the tests that bound how the lights look.

/** Soft outdoor fixtures: the ordered-dither bands stay, the tail is long. */
export const LAMP_LEVELS = 8;
/** Share of each tone step, around its edge, where the ordered dither shows; the rest is solid tone. */
export const DITHER_WIDTH = 0.35;
export const LAMP_SHAPE = 1.6;
export const STREET_LAMP = { reach: 12, energy: 0.5 };
export const BOLLARD = { reach: 10, energy: 0.45 };
export const LANTERN = { reach: 10, energy: 0.5 };

/** Even white office light from the ceiling, over the whole room. Walls and sides get a share of what tops get. */
export const CEILING_COLOUR = '#f0f4ff';
export const CEILING_ENERGY = 0.55;
export const CEILING_REACH = 0.3;
export const CEILING_SIDE_SHARE = 0.55;

/** Bounds the tests hold the look to (linear energy before the shader's tone curve). */
export const MIN_ROOM_LIGHT = 0.1;
export const MIN_PATH_LIGHT = 0.05;
export const MAX_CENTRE_LIGHT = 1;

/** Mean light of a soft fixture at a distance, before the dither quantises it. */
export const lampLight = (distance, reach, energy) => energy * Math.max(0, 1 - distance / reach) ** LAMP_SHAPE;

/** Rec. 709 luminance of a linear rgb triple. */
export const fillLuminance = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
