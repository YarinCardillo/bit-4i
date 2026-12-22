// The roof's one fountain, in the courtyard by the games: the two-tier octagonal basin with its goblet
// (tools/blender/shrine.py, fountain_basin), seen from the default overview. Pure data, like roof-props.js.

/** The fountain's model, as named in public/models/organico. */
export const FOUNTAIN_MODEL = 'fountain_basin';
// The basin model is drawn at half its built size: at this spot the courtyard lawn's south edge is 1.75 m away,
// so the whole footprint stays on the grass (the chess board, the nearest piece of the games, is 3.9 m away).
const SCALE = 0.5;
/** Circumradius of the basin's wide low step, its footprint (PLATFORM in tools/blender/shrine.py, scaled). */
export const FOUNTAIN_RADIUS = 3.0 * SCALE;
/** Circumradius of the rim's outer octagon (BASIN_RADIUS in tools/blender/shrine.py, scaled). */
export const RIM_RADIUS = 2.35 * SCALE;
/** Circumradius of the inner step ring the water fills (STEP in tools/blender/shrine.py, scaled). */
export const INNER_STEP_RADIUS = 1.5 * SCALE;
// Last three rings of the turned goblet in tools/blender/shrine.py, in model metres.
const GOBLET = { rim: 1.404 * SCALE, lip: 0.715 * SCALE, innerLip: 0.611 * SCALE, floor: 1.326 * SCALE, innerFloor: 0.585 * SCALE };
const BOWL_FILL = 0.5; // halfway from the bowl floor to the lip
/** How far everything else keeps from the fountain's centre: its footprint and 1 m round it. */
export const FOUNTAIN_CLEARANCE = FOUNTAIN_RADIUS + 1;

/**
 * The fountain standing at x, z.
 * @param {number} x
 * @param {number} z
 * @param {number} top the lawn's top
 */
export function fountainScenery(x, z, top) {
  // The water fills the inner step's octagonal opening exactly, so its edge is where the stone begins.
  const bowl = {
    height: top + GOBLET.floor + BOWL_FILL * (GOBLET.rim - GOBLET.floor),
    radius: GOBLET.innerFloor + BOWL_FILL * (GOBLET.innerLip - GOBLET.innerFloor),
    rimHeight: top + GOBLET.rim,
    rimRadius: GOBLET.lip
  };
  const basin = { x, z, opening: INNER_STEP_RADIUS * Math.cos(Math.PI / 8), bowl };
  return { placement: { model: FOUNTAIN_MODEL, at: [x, top, z], rotY: 0, scale: SCALE }, basin };
}
