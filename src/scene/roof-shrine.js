// Zone 10 of the roof, the Santuario dei round: a ritual corner. A stone gate on the path from the east lawn opens
// a ring of coursed pillars, standing and broken, with fallen stones on the grass; in the middle a round floor of
// dark stone engraved with a ritual circle, and on it a dark monolith carved with runes of the funding rounds,
// candles and the comic offerings at its foot. The models come from tools/blender/shrine.py; the references are
// t3ssel8r's stone, light and fire (water shrine at night, procedural fire, particle lighting). Pure data, like
// roof-props.js.

/** The models of the shrine, as named in public/models/organico. */
const STONE_LANTERN_LIGHT_Y = 1; // window centre on the stone lantern model
export const SHRINE_MODELS = ['shrine_gate', 'shrine_pillar', 'shrine_pillar_broken', 'shrine_rubble', 'stone_lantern', 'shrine_candles',
  'shrine_dais', 'shrine_monolith', 'shrine_runes', 'shrine_runes_halo', 'shrine_offerings'];
/** The ritual floor: radius and height (DAIS in tools/blender/shrine.py). */
export const DAIS = { radius: 2.8, height: 0.1 };
/** The wicks of a candle cluster, metres from its origin (CANDLES in tools/blender/shrine.py, with the base). */
export const CANDLE_WICKS = [[-0.1, 0.05, 0.28], [0.06, -0.07, 0.22], [0.12, 0.08, 0.17], [-0.05, -0.1, 0.19]].map(([x, z, y]) => ({ x, y, z }));
const GATE_FROM_SOUTH = 0.6;
const PILLAR_RING = 4.1;
// The ring of pillars: eight places round the floor, the two on the south left to the gate. Angles in degrees from
// east toward south; true keeps its capstone.
/** @type {[number, boolean][]} */
const PILLARS = [[22.5, true], [157.5, true], [202.5, false], [247.5, true], [292.5, true], [337.5, false]];
const RUBBLE = [[-5.0, 2.8, 0.6], [4.6, 3.2, 2.2]]; // fallen pillars, metres from the ring's centre, with their turn
// The camera looks from the south-west: the monolith turns its engraved face that way, and its offerings lie there.
const FACING = -Math.PI / 4;
const OFFERINGS_FORWARD = 0.85;
const STAND_FORWARD = 1.6; // where an offerer stands: past the offerings, in front of the engraved face
// Candle clusters round the floor's edge, as on a ritual circle: angles in degrees from the monolith's face.
const CANDLES_AT = { radius: 2.3, angles: [-50, 50, 130, 180, 230] };
const STEPPING = 0.62; // stepping stones on the path: size and spacing

/**
 * The point in front of the monolith's engraved face, on the ritual floor, where the game's agents stand to make an offering.
 * @param {{ x: number, z: number }} ring the ring's centre (shrineScenery's ring)
 */
export const shrineStand = ({ x, z }) => ({ x: x + Math.sin(FACING) * STAND_FORWARD, z: z + Math.cos(FACING) * STAND_FORWARD });

/**
 * What stands in the shrine. Its lanterns and candles carry no halo sprite: at night the runes' purple is the
 * light that reaches round (src/viewer/roof-shrine.js).
 * @param {{ x0: number, z0: number, x1: number, z1: number }} zone the shrine's rectangle
 * @param {number} pathX the east lawn's path axis, which the gate and the circle line up on
 * @param {number} top the lawn's top
 */
export function shrineScenery(zone, pathX, top) {
  const placements = [], stones = [], wicks = [], lanterns = [];
  const place = (model, x, z, rotY = 0, lift = 0) => placements.push({ model, at: [x, top + lift, z], rotY, scale: 1 });
  const ring = { x: pathX, z: (zone.z0 + zone.z1) / 2, radius: PILLAR_RING };
  const floor = top + DAIS.height;
  const monolith = { x: ring.x, z: ring.z, y: floor, rotY: FACING };
  const forward = [Math.sin(FACING), Math.cos(FACING)];

  place('shrine_gate', pathX, zone.z1 - GATE_FROM_SOUTH);
  place('shrine_dais', ring.x, ring.z);
  place('shrine_monolith', monolith.x, monolith.z, FACING, DAIS.height);
  place('shrine_offerings', ring.x + forward[0] * OFFERINGS_FORWARD, ring.z + forward[1] * OFFERINGS_FORWARD, FACING, DAIS.height);
  for (const degrees of CANDLES_AT.angles) {
    const a = FACING + degrees * Math.PI / 180;
    const [x, z] = [ring.x + Math.sin(a) * CANDLES_AT.radius, ring.z + Math.cos(a) * CANDLES_AT.radius];
    place('shrine_candles', x, z, a, DAIS.height);
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    for (const w of CANDLE_WICKS) wicks.push([x + w.x * cos + w.z * sin, floor + w.y, z - w.x * sin + w.z * cos]);
  }
  PILLARS.forEach(([degrees, hasCap], i) => {
    const a = degrees * Math.PI / 180;
    place(hasCap ? 'shrine_pillar' : 'shrine_pillar_broken', ring.x + Math.cos(a) * PILLAR_RING, ring.z + Math.sin(a) * PILLAR_RING, i * 1.3);
  });
  for (const [dx, dz, turn] of RUBBLE) place('shrine_rubble', ring.x + dx, ring.z + dz, turn);
  for (const dx of [-2.3, 2.3]) {
    const x = ring.x + dx, z = zone.z1 - GATE_FROM_SOUTH - 0.3;
    place('stone_lantern', x, z, dx * 0.1);
    lanterns.push([x, floor + STONE_LANTERN_LIGHT_Y, z]);
  }
  // Stepping stones from the zone's south edge through the gate to the floor.
  for (let z = zone.z1 - STEPPING / 2; z > ring.z + DAIS.radius + 0.3; z -= STEPPING * 1.4) {
    stones.push({ x0: pathX - STEPPING / 2, z0: z - STEPPING / 2, x1: pathX + STEPPING / 2, z1: z + STEPPING / 2 });
  }
  return { placements, stones, ring, monolith, circle: { x: ring.x, z: ring.z, y: floor, radius: DAIS.radius }, wicks, lanterns };
}
