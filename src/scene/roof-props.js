// What stands on the roof, zone by zone, as plain data: ground slabs, placed models, boxes, lit pieces,
// the water and the falls. Pure functions of the layout (roof-zones.js), so a test can check that every
// piece stays in its zone. Heights are metres on the map's own scale: the deck top is -0.10, the lawn beds
// stand 0.02 above it.
import { COPING_HEIGHT, COPING_WIDTH, poolPlan } from './roof-pool.js';
import { subtractRects } from './rectangles.js';
import { shrineScenery } from './roof-shrine.js';
import { fountainScenery } from './roof-fountain.js';
import { CHESS_MODELS, chessScenery } from './roof-chess.js';
import { clearingScenery } from './roof-clearings.js';
import { pathAxis } from './roof-zones.js';
import { MAP_VIEW_DIRECTION } from '../shared/map-view.js';
import { getOffice } from '../shared/office.js';
import { wayfindingSign } from './roof-wayfinding.js';

export const DECK_TOP = -0.1;
export const LAWN_TOP = -0.08;
export const WATER_Y = -0.07;
export const GLASS_THICKNESS = 0.036;
const SLAB = 0.2;
export const PAVED_RISE = 0.04;
export const PAVERS = '#334155', LIGHT_PAVERS = '#475569', LAWN = '#243b2f', LIGHT_LAWN = '#2d4438';
const PARAPET_HEIGHT = 1.0;
const GLASS_PANEL_WIDTH = 3.2;
// The curved benches round the brazier (tools/blender/brazier.py): ring radii 1.55 to 2 m, 70 degree segments.
// Each segment's footprint centre stands this far from the fire.
const SEAT_RADIUS = (2.0 + 1.55) / 2; // the middle of the seat, from the fire
export const FIRE_RING = SEAT_RADIUS - 1.55 * (1 - Math.cos(35 * Math.PI / 180)) / 2;
const FLAME_HEIGHT = 1.4; // the middle of the flame above the lawn
const BOLLARD_LIGHT_Y = 0.78; // centre of the glass in the bollard model
const POST_LANTERN_LIGHT_Y = 2.05; // centre of the glass in the post lantern model
// The roof's own models (tools/blender/roof_props.py and chess.py), loaded with the other organic models.
export const ROOF_MODELS = ['pergola', 'ac_unit', 'ac_screen', 'ac_plinth', 'hedge', 'bench', 'lounger', 'parasol', 'outdoor_sofa',
  'outdoor_sofa_with_cushion', 'outdoor_armchair', 'outdoor_rug', 'garden_table', 'picnic_table', 'kiosk', 'banner', 'vending', 'planter', 'swing', 'pingpong', 'grill',
  'birdbath', 'garden_stool', 'birdhouse', 'hammock', 'jetty', 'lily_pad', 'chess_board', ...CHESS_MODELS,
  'whiteboard_easel', 'garden_clock', 'lounger_with_towel', 'pool_umbrella', 'pool_planter_round', 'pool_planter_trough', 'ashtray',
  'coping', 'log_rail', 'railing', 'bench_weathered', 'bike_rack'];
// Sizes the models were built at, so a placement can stretch them to the room it gets: the pergola's post
// frame, the plinth and screen lengths of the air conditioning, the hedge block.
export const PERGOLA_FRAME = { width: 9.6, depth: 11.1, beamY: 2.8 };
const RUG_THICKNESS = 0.028;
const DEGREE = Math.PI / 180;
const AC_PLINTH = 8.4, SCREEN_LENGTH = 8.4;
const HEDGE = [1.44, 1.21, 1.24];
const HEDGE_SEGMENT = 1.4;
// Lengths of the segment models laid end to end along a line.
const COPING_SLAB = 1.2, LOG_RAIL = 1.0, RAILING_BAY = 1.3;
const DECK_THICKNESS = 0.8;
const GARDEN_PATH_HALF_WIDTH = 0.7;
const GARDEN_PATH_TURN = 2.2;
// Repeated pieces vary a little per copy: value and warmth of the colours, and the
// size of the natural ones, seeded by where the copy stands.
const VALUE_SHIFT = 0.05, WARMTH_SHIFT = 0.02, SIZE_SHIFT = 0.04;
// Linear RGB multipliers for the warm enamel and blue-green enamel on the bicycle frame only.
const BIKE_ENAMELS = [[1.12, 0.25, 0.13], [0.12, 0.74, 0.98]];
const VARIED_SIZE = ['tree_1', 'tree_2', 'bush', 'rock_1', 'rock_2', 'rock_3', 'potted_plant'];

// A copy's own variation: three numbers in [0, 1) from its position, the same on every load.
function vary(placement) {
  const [x, , z] = placement.at;
  const hash = n => { const s = Math.sin(x * 12.9898 + z * 78.233 + n * 37.719) * 43758.5453; return s - Math.floor(s); };
  const value = 1 + (2 * hash(1) - 1) * VALUE_SHIFT, warmth = (2 * hash(2) - 1) * WARMTH_SHIFT;
  placement.shade = [value * (1 + warmth), value, value * (1 - warmth)];
  if (VARIED_SIZE.includes(placement.model) && typeof placement.scale === 'number') placement.scale *= 1 + (2 * hash(3) - 1) * SIZE_SHIFT;
}
// Seat tops from the bench meshes in tools/blender.
const BENCH_SEAT_TOP = LAWN_TOP + 0.45;
const FIRE_BENCH_SEAT_TOP = LAWN_TOP + 0.44;
const BENCH_FRONT_SLAT_Z = 0.18; // centre of the front seat plank in bench.glb
const MAP_VIEW_YAW = Math.atan2(MAP_VIEW_DIRECTION[0], MAP_VIEW_DIRECTION[2]);
const POND_BENCH_YAW = MAP_VIEW_YAW + 10 * DEGREE;

function seeded(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const slab = (color, { x0, z0, x1, z1 }, top, thickness = SLAB) =>
  ({ color, size: [x1 - x0, thickness, z1 - z0], at: [(x0 + x1) / 2, top - thickness / 2, (z0 + z1) / 2] });
const inset = ({ x0, z0, x1, z1 }, dx, dz = dx) => ({ x0: x0 + dx, z0: z0 + dz, x1: x1 - dx, z1: z1 - dz });
const centre = ({ x0, z0, x1, z1 }) => [(x0 + x1) / 2, (z0 + z1) / 2];

/**
 * The scenery of the roof.
 * @param {{ roof: import('./roof-zones.js').Rect, zones: Record<string, import('./roof-zones.js').Rect>, spots: Record<string, { x: number, z: number }> }} layout from roofLayout
 */
export function roofScenery(layout) {
  const { roof, zones: Z, spots } = layout, { figures = {} } = getOffice().roof; // the office's own models, on two of the benches
  const pool = poolPlan(Z.pool, roof, DECK_TOP + PAVED_RISE, GLASS_THICKNESS / 2);
  const ground = subtractRects(roof, pool.openings).map(rect => slab(PAVERS, rect, DECK_TOP, DECK_THICKNESS));
  /** @type {{ model: string, at: number[], rotY?: number, scale?: number | number[], isScattered?: boolean, frameShade?: number[] }[]} */
  const placements = [];
  const boxes = [], lanterns = [];
  const random = seeded(13);

  const place = (model, x, z, scale = 1, rotY = random() * Math.PI * 2) => placements.push({ model, at: [x, LAWN_TOP, z], rotY, scale });
  const box = (material, [sx, sy, sz], [x, y, z]) => boxes.push({ material, size: [sx, sy, sz], at: [x, y, z] });
  const lantern = (model, x, z, height) => { place(model, x, z, 1, 0); lanterns.push({ at: [x, LAWN_TOP + height, z] }); };
  // A model at a set turn (no draw from the seeded random, so the scatters stay where they were): scale is a
  // number or [x, y, z] in the model's own axes, its base at y.
  /** @type {(model: string, x: number, z: number, rotY?: number, scale?: number | number[], y?: number) => void} */
  const put =(model, x, z, rotY = 0, scale = 1, y = LAWN_TOP) => placements.push({ model, at: [x, y, z], rotY, scale });
  // A bench along x, its back to the north (facing = 1, looking south) or the south (facing = -1).
  const bench = (x, z, facing = 1) => put('bench', x, z, facing === 1 ? 0 : Math.PI);
  // A box standing on the ground: size [w, h, d], its base `lift` above the ground, centred on x, z.
  const stand = (material, [sx, sy, sz], x, z, lift = 0) => box(material, [sx, sy, sz], [x, LAWN_TOP + lift + sy / 2, z]);
  // Segments of a model `unit` metres long laid end to end along an axis-aligned line, stretched to fill it.
  const row = (model, x0, z0, x1, z1, unit, y = LAWN_TOP) => {
    const alongX = z0 === z1, length = alongX ? x1 - x0 : z1 - z0;
    const count = Math.max(1, Math.round(length / unit));
    for (let i = 0; i < count; i++) {
      const t = (i + 0.5) / count;
      put(model, x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, alongX ? 0 : Math.PI / 2, [length / count / unit, 1, 1], y);
    }
  };
  // A clipped hedge w wide (x), d deep (z), h high.
  const hedge = (x, z, w, d, h = 1.2) => put('hedge', x, z, 0, [w / HEDGE[0], h / HEDGE[1], d / HEDGE[2]]);
  // Seeded scatter inside a rectangle, at least `gap` metres apart.
  const scatter = (rect, count, gap, put) => {
    const taken = [];
    for (let tries = 0; taken.length < count && tries < count * 40; tries++) {
      const x = rect.x0 + random() * (rect.x1 - rect.x0), z = rect.z0 + random() * (rect.z1 - rect.z0);
      if (taken.some(([a, b]) => Math.hypot(a - x, b - z) < gap)) continue;
      taken.push([x, z]);
      const before = placements.length;
      put(x, z);
      if (placements.length > before) placements[before].isScattered = true;
    }
  };
  const lawn = (rect, color = LAWN) => ground.push(slab(color, rect, LAWN_TOP));
  const paved = (rect) => ground.push(slab(LIGHT_PAVERS, rect, DECK_TOP + PAVED_RISE, 0.1));

  // 1 south garden: a lawn with a pond, benches facing it, trees and bushes. The lawn test props stand in its west end.
  const garden = Z.southGarden;
  lawn(garden);
  const pond = { x: garden.x0 + 19.5, z: garden.z0 + 6.4, rx: 3.6, rz: 2.3 };
  const away = (x, z) => Math.hypot((x - pond.x) / (pond.rx + 1.2), (z - pond.z) / (pond.rz + 1.2)) > 1;
  const pondBenchZ = garden.z0 + 2;
  put('bench', pond.x, pondBenchZ, POND_BENCH_YAW);
  // The bench turns enough for a figure that faces the camera to stand on one slat.
  const slatX = -0.52, slatZ = BENCH_FRONT_SLAT_Z;
  const cosine = Math.cos(POND_BENCH_YAW), sine = Math.sin(POND_BENCH_YAW);
  if (figures.pond) {
    put(figures.pond, pond.x + slatX * cosine + slatZ * sine,
      pondBenchZ - slatX * sine + slatZ * cosine, MAP_VIEW_YAW, 1, BENCH_SEAT_TOP);
  }
  bench(pond.x + 3, garden.z1 - 1.2, -1);
  scatter(inset({ ...garden, x0: garden.x0 + 11 }, 1.2), 3, 6, (x, z) => away(x, z) && place('tree_1', x, z, 1.7));
  scatter(inset({ ...garden, x0: garden.x0 + 11 }, 1), 8, 2.5, (x, z) => away(x, z) && place('bush', x, z, 1.8));

  put('jetty', pond.x - 1.2, pond.z, 0, 1, WATER_Y);
  [[1.2, 0.4], [-0.4, -0.9], [2, -0.8]].forEach(([dx, dz], i) => put('lily_pad', pond.x + dx, pond.z + dz, i * 2.1, 1, WATER_Y));
  put('birdbath', pond.x + pond.rx + 0.6, pond.z + 0.3);
  put('rock_2', pond.x - 4.2, garden.z0 + 2.4, 0.6);

  // 2 walkway: light pavers along the south side, a lamp every 7 metres and plants between.
  paved(Z.walkway);
  const [, walkMiddle] = centre(Z.walkway);
  for (let i = 0; i < 6; i++) lantern('bollard', Z.walkway.x0 + 3 + i * ((Z.walkway.x1 - Z.walkway.x0 - 6) / 5), Z.walkway.z1 - 0.3, BOLLARD_LIGHT_Y);
  const rackX = Z.walkway.x0 + 9.6, rackZ = walkMiddle + 0.4;
  const rackTurn = -Math.PI / 6, pavingTop = DECK_TOP + PAVED_RISE;
  const firstEnamel = Math.floor(seeded(Math.round(rackX * 100 + rackZ * 300))() * BIKE_ENAMELS.length);
  put('bike_rack', rackX, rackZ, rackTurn, 1, pavingTop);
  for (const [slot, along] of [-0.94, 0.94].entries()) {
    // The exported frames lean towards +Z. Position the tyre line just in front of each hoop.
    const across = -0.035;
    const x = rackX + along * Math.cos(rackTurn) + across * Math.sin(rackTurn);
    const z = rackZ - along * Math.sin(rackTurn) + across * Math.cos(rackTurn);
    put('bicycle', x, z, rackTurn, 1, pavingTop);
    placements.at(-1).frameShade = BIKE_ENAMELS[(firstEnamel + slot) % BIKE_ENAMELS.length];
  }
  for (let x = Z.walkway.x0 + 6.5; x < Z.walkway.x1 - 1; x += 14) place('potted_plant', x, walkMiddle + 0.8, 1);

  // 3 courtyard: the deck as its border, a lawn, ONE brazier in a ring of four curved benches facing it.
  const court = Z.courtyard;
  lawn(inset(court, 1.6), LIGHT_LAWN);
  const { x: fx, z: fz } = spots.brazier;
  place('brazier', fx, fz, 1, 0);
  lanterns.push({ at: [fx, LAWN_TOP + FLAME_HEIGHT, fz], isFire: true });
  for (let i = 0; i < 4; i++) {
    const turn = Math.PI / 4 + i * Math.PI / 2; // aisles on the axes, so the fire shows from every side
    place('fire_bench', fx - FIRE_RING * Math.sin(turn), fz - FIRE_RING * Math.cos(turn), 1, turn);
  }

  // On the curved bench on the camera side of the fire.
  const seatAngle = 3 * Math.PI / 4;
  if (figures.brazier) {
    put(figures.brazier, fx - SEAT_RADIUS * Math.sin(seatAngle), fz - SEAT_RADIUS * Math.cos(seatAngle),
      MAP_VIEW_YAW, 1, FIRE_BENCH_SEAT_TOP);
  }

  // Courtyard games: giant chess (roof-chess.js), a whiteboard, a clock and the fountain.
  const chess = spots.chess && chessScenery(spots.chess.x, spots.chess.z, LAWN_TOP);
  if (chess) {
    placements.push(chess.board);
    boxes.push(chess.plinth);
  }
  put('whiteboard_easel', spots.whiteboard.x, spots.whiteboard.z);
  put('garden_clock', spots.clock.x, spots.clock.z);
  // The roof's one fountain (roof-fountain.js), no grass through its stone.
  const fountain = fountainScenery(spots.fountain.x, spots.fountain.z, LAWN_TOP);
  placements.push(fountain.placement);
  const { basin } = fountain;

  // 4 east piazza: paved, four café tables with two chairs each, plants at the corners, lamps.
  const piazza = Z.eastPiazza;
  paved(piazza);
  const [px] = centre(piazza);
  for (const [tx, tz] of [[px - 2, piazza.z0 + 4], [px + 2, piazza.z0 + 4], [px - 2, piazza.z0 + 11], [px + 2, piazza.z0 + 11]]) {
    place('cafe_table', tx, tz, 1, 0);
    place('cafe_chair', tx, tz + 0.95, 1, Math.PI);
    place('cafe_chair', tx, tz - 0.95, 1, 0);
  }
  for (const [qx, qz] of [[piazza.x0 + 0.7, piazza.z0 + 0.7], [piazza.x1 - 0.7, piazza.z0 + 0.7], [piazza.x0 + 0.7, piazza.z1 - 0.7], [piazza.x1 - 0.7, piazza.z1 - 0.7]]) place('potted_plant', qx, qz, 1.1);
  lantern('bollard', piazza.x0 + 0.5, (piazza.z0 + piazza.z1) / 2, BOLLARD_LIGHT_Y);
  lantern('bollard', piazza.x1 - 0.5, (piazza.z0 + piazza.z1) / 2, BOLLARD_LIGHT_Y);
  for (const [tx, tz] of [[px - 2, piazza.z0 + 4], [px + 2, piazza.z0 + 4], [px - 2, piazza.z0 + 11], [px + 2, piazza.z0 + 11]]) put('parasol', tx, tz);
  put('kiosk', px, piazza.z0 + 1.4);
  put('banner', piazza.x0 + 1.2, piazza.z1 - 2);
  put('vending', piazza.x1 - 1.2, piazza.z0 + 7, -Math.PI / 2);

  // 5 north lawn: a limited lawn with few trees, bushes and rocks.
  lawn(Z.northLawn);
  const north = Z.northLawn;
  for (let x = north.x0 + 2; x < north.x1 - 1; x += 6) place('tree_2', x, north.z0 + 2, 1.9);
  for (const x of [north.x0 + 9, north.x0 + 24]) { hedge(x, north.z0 + 7, 1.2, 1.2, 2.2); hedge(x + 1.6, north.z0 + 7, 0.9, 0.9, 1.6); }
  bench(north.x0 + 14, north.z0 + 5, 1);
  bench(north.x0 + 34, north.z0 + 5, 1);
  for (const x of [north.x0 + 18, north.x0 + 20.4, north.x0 + 22.8]) put('planter', x, north.z0 + 9);
  const swingX = north.x0 + 40, swingZ = north.z0 + 9;
  put('swing', swingX, swingZ);
  lantern('post_lantern', swingX + 1.5, swingZ + 1.1, POST_LANTERN_LIGHT_Y);
  for (let i = 0; i < 6; i++) lantern('bollard', north.x0 + 3 + i * 8, north.z1 - 1.2, BOLLARD_LIGHT_Y);
  scatter(inset(north, 1), 8, 3, (x, z) => z > north.z0 + 4 && place('bush', x, z, 1.8));
  scatter(inset(north, 1), 6, 4, (x, z) => place(`rock_${1 + Math.floor(random() * 3)}`, x, z, 1.6));

  // 6 east lawn: a lawn with a stone path to the shrine.
  const east = Z.eastLawn;
  lawn(east);
  const pathX = pathAxis(east);
  paved({ x0: pathX - 0.7, z0: east.z0, x1: pathX + 0.7, z1: east.z1 });
  for (const z of [east.z0 + 3, east.z0 + 10, east.z1 - 3]) lantern('bollard', pathX + 1.1, z, BOLLARD_LIGHT_Y);
  const besidePath = (x) => Math.abs(x - pathX) > 2;
  const sand = { x0: east.x0 + 1, z0: east.z0 + 1.5, x1: pathX - 1.4, z1: east.z0 + 9 };
  paved(sand);
  for (const rail of [sand.z0, sand.z1]) row('log_rail', sand.x0, rail, sand.x1, rail, LOG_RAIL);
  put('grill', pathX + 3.2, east.z0 + 3);
  put('pingpong', pathX + 3, east.z0 + 8);
  place('tree_1', pathX + 3.5, east.z0 + 14.5, 1.9);
  for (const [dx, dz] of [[-0.5, 0.2], [0.4, -0.3], [0.1, 0.6]]) stand('red', [0.1, 0.1, 0.1], pathX + 3.5 + dx, east.z0 + 14.5 + dz, 2.1);
  for (const dx of [0, 0.9]) put('garden_stool', pathX - 3.4 + dx, east.z1 - 3.5);
  put('birdhouse', pathX + 3.5, east.z1 - 2);
  scatter(inset(east, 1.2), 3, 5, (x, z) => besidePath(x) && z > sand.z1 + 1 && place('tree_1', x, z, 1.8));
  scatter(inset(east, 1), 6, 3, (x, z) => besidePath(x) && z > sand.z1 + 1 && place('bush', x, z, 1.8));

  // 7 west lawn: a lawn with trees, rocks and one bench.
  const west = Z.westLawn;
  lawn(west);
  bench(centre(west)[0], centre(west)[1], 1);
  const [wx, wz] = [west.x0 + 3, west.z0 + 3];
  put('picnic_table', wx, wz);
  place('tree_1', wx + 6, wz + 4, 1.9);
  place('tree_1', wx + 6, wz + 9, 1.9);
  put('hammock', wx + 6, wz + 6.5);
  stand('blue', [0.25, 0.25, 0.25], wx - 1.2, wz + 4);
  paved({ x0: west.x1 - 4.2, z0: west.z0, x1: west.x1 - 3.4, z1: west.z1 });
  scatter(inset(west, 1.5), 6, 6, (x, z) => Math.hypot(x - centre(west)[0], z - centre(west)[1]) > 3 && place('tree_1', x, z, 1.8));
  scatter(inset(west, 1), 8, 3, (x, z) => Math.hypot(x - centre(west)[0], z - centre(west)[1]) > 2.5 && place('bush', x, z, 1.8));

  // 8 pool: solid floor and walls under the water, with stone coping flush with the terrace.
  const [mainPool, poolTurn] = pool.openings;
  const { surfaceY, floorY, innerX, innerZ } = pool;
  // Seat the bevelled stone slightly into its support so the underside cannot duplicate the top of the lining.
  const embed = 0.002;
  for (const bank of pool.banks) {
    const [x, z] = centre(bank);
    const first = placements.length;
    const base = surfaceY - COPING_HEIGHT - embed;
    if (bank.x1 - bank.x0 > COPING_WIDTH + 0.001) row('coping', bank.x0, z, bank.x1, z, COPING_SLAB, base);
    else row('coping', x, bank.z0, x, bank.z1, COPING_SLAB, base);
    for (const piece of placements.slice(first)) piece.scale[1] = (COPING_HEIGHT + embed) / COPING_HEIGHT;
  }
  for (const rect of pool.terrace) paved(rect);

  const loungerZ = innerZ - 1.58;
  for (const dx of [5.7, 7.15, 10.05, 11.5, 13.3]) put(dx === 7.15 ? 'lounger_with_towel' : 'lounger', mainPool.x0 + dx, loungerZ, 0, 1, surfaceY);
  for (const dx of [6.425, 10.775]) put('pool_umbrella', mainPool.x0 + dx, loungerZ, 0, 1, surfaceY);
  const returnSeatX = innerX - 1.6;
  for (const dz of [1.05, 3.46]) put('lounger', returnSeatX, poolTurn.z0 + dz, Math.PI / 2, 1, surfaceY);
  put('pool_umbrella', returnSeatX, poolTurn.z0 + 2.25, 0, 1, surfaceY);
  put('pool_planter_round', mainPool.x0 + 0.7, innerZ - 2.1, 0, 1, surfaceY);
  put('pool_planter_trough', poolTurn.x1 - 1.65, poolTurn.z0 - 0.55, 0, 1, surfaceY);

  // 9 pergola: a timber canopy over a paved floor and an outdoor living room.
  const pergola = Z.pergola;
  paved(pergola);
  const frame = inset(pergola, 1.2);
  const [ox, oz] = centre(frame);
  put('pergola', ox, oz, 0, [(frame.x1 - frame.x0) / PERGOLA_FRAME.width, 1, (frame.z1 - frame.z0) / PERGOLA_FRAME.depth]);
  const paverTop = DECK_TOP + PAVED_RISE;
  const rugTop = paverTop + RUG_THICKNESS;
  // One local stream keeps the lounge variation independent of the garden scatter.
  const loungeRandom = seeded(Math.round(ox * 100) * 31 + Math.round(oz * 100));
  for (const side of [-1, 1]) {
    const isNear = side > 0;
    const x = ox + (isNear ? -0.12 : 0.42) + (loungeRandom() - 0.5) * 0.24;
    const z = oz + side * (2.70 + loungeRandom() * 0.18);
    const yaw = side * (5.5 + loungeRandom() * 1.5) * DEGREE;
    const cos = Math.cos(yaw), sin = Math.sin(yaw);
    const sofaX = side * 1.64;
    put('outdoor_rug', x, z, isNear ? yaw : 0, [0.91, 1, isNear ? 0.61 : 0.62], paverTop);
    put(isNear ? 'outdoor_sofa_with_cushion' : 'outdoor_sofa',
      x + sofaX * cos, z - sofaX * sin, yaw - side * Math.PI / 2, 1, rugTop);
    put('garden_table', x, z, yaw, [0.86, 0.54, 0.70], rugTop);
    for (const end of [-1, 1]) {
      const along = -side * (1.56 + loungeRandom() * 0.07);
      const across = end * (0.88 + loungeRandom() * 0.08);
      const chairX = x + along * cos + across * sin;
      const chairZ = z - along * sin + across * cos;
      // Give the near pair separated turn ranges so opposite chairs cannot line up after reseeding.
      const toeBase = isNear ? (end < 0 ? 7 : 2.2) : 4;
      const toe = -side * end * (toeBase + loungeRandom()) * DEGREE;
      put('outdoor_armchair', chairX, chairZ, Math.atan2(x - chairX, z - chairZ) + toe, 1, rugTop);
    }
  }
  place('potted_plant', frame.x0 + 0.8, frame.z1 - 0.8, 1.2);
  place('potted_plant', frame.x1 - 0.8, frame.z0 + 0.8, 1.2);

  // 10 shrine (Santuario dei round): roof-shrine.js, lined up on the east lawn's path.
  const shrine = Z.shrine;
  lawn(shrine, LIGHT_LAWN);
  const sanctuary = shrineScenery(shrine, pathX, LAWN_TOP);
  placements.push(...sanctuary.placements);
  for (const stone of sanctuary.stones) paved(stone);
  scatter(inset(shrine, 1), 5, 2, (x, z) => Math.hypot(x - sanctuary.ring.x, z - sanctuary.ring.z) > 5.6 && place(`rock_${1 + Math.floor(random() * 3)}`, x, z, 1.5));

  // 11 air conditioning: two rows of units on a plinth.
  const ac = Z.airConditioning;
  const [ax, az] = centre(ac), acWidth = ac.x1 - ac.x0 - 0.6, acDepth = ac.z1 - ac.z0 - 0.6;
  put('ac_plinth', ax, az, 0, [acWidth / AC_PLINTH, 1, acDepth / AC_PLINTH], DECK_TOP);
  // A louvred screen on the south and west sides (the sides the camera sees), a hedge in front of the south one.
  put('ac_screen', ax, ac.z1 - 0.5, 0, [acWidth / SCREEN_LENGTH, 1, 1], DECK_TOP);
  put('ac_screen', ac.x0 + 0.5, az, -Math.PI / 2, [acDepth / SCREEN_LENGTH, 1, 1], DECK_TOP);
  const segments = Math.round(acWidth / HEDGE_SEGMENT), segment = acWidth / segments;
  for (let i = 0; i < segments; i++) hedge(ac.x0 + 0.3 + segment * (i + 0.5), ac.z1 + 0.35, segment, 0.6, 1.0);
  for (const rowZ of [ac.z0 + 2.2, ac.z0 + 6]) {
    for (let x = ac.x0 + 1.6; x < ac.x1 - 1; x += 2.5) put('ac_unit', x, rowZ, 0, 1, DECK_TOP + 0.2);
  }

  // 12 break corner: paved landing, a bench and an ashtray stand.
  const landing = Z.breakCorner;
  paved(landing);
  bench(landing.x0 + 2.5, landing.z1 - 0.7, -1);
  put('ashtray', landing.x1 - 1.4, landing.z1 - 0.8, 0, 1, DECK_TOP);
  stand('white_furn', [0.15, 0.12, 0.15], landing.x0 + 2.9, landing.z1 - 0.7, 0.5);
  row('railing', landing.x0 + 0.2, landing.z1 - 0.1, landing.x1 - 0.1, landing.z1 - 0.1, RAILING_BAY);

  // A paved path from the piazza joins the passage by the landing.
  const passageX = (landing.x1 + piazza.x0) / 2;
  const half = GARDEN_PATH_HALF_WIDTH;
  const mainTerrace = pool.terrace[0];
  const entryX = Math.min(mainTerrace.x1 - half, piazza.x0 + 2 * half);
  const turnZ = garden.z0 + GARDEN_PATH_TURN;
  for (const path of [
    { x0: entryX - half, x1: entryX + half, z0: piazza.z1, z1: mainTerrace.z0 },
    { x0: passageX - half, x1: entryX - half, z0: turnZ - half, z1: turnZ + half },
    { x0: passageX - half, x1: passageX + half, z0: landing.z1, z1: turnZ - half }
  ]) {
    paved(path);
  }

  // Fingerboards stand on the shoulders of the path junctions and point down the next leg of each route.
  boxes.push(
    ...wayfindingSign(Z.walkway.x0 + 2.75, Z.walkway.z1 + 0.45, LAWN_TOP, [
      { destination: 'PERGOLA', turn: Math.PI },
    ]),
    ...wayfindingSign(entryX + half + 0.9, turnZ, DECK_TOP, [
      { destination: 'OFFICES', turn: Math.PI },
      { destination: 'POOL', turn: -Math.PI / 2 },
    ]),
    ...wayfindingSign(court.x1 - 0.95, north.z1 - 0.25, LAWN_TOP, [
      ...(chess ? [{ destination: 'CHESS', turn: Math.PI }] : []),
      { destination: 'GAZEBO', turn: Math.PI / 2 },
    ]),
  );

  // 13 roof edge: contiguous glass panels, deepened to the basin floor along the two wet runs.
  const panes = [];
  const edge = roof;
  const top = DECK_TOP + PARAPET_HEIGHT;
  const rail = (x0, z0, x1, z1, bottom = DECK_TOP) => {
    const count = Math.max(1, Math.round(Math.hypot(x1 - x0, z1 - z0) / GLASS_PANEL_WIDTH));
    let x = x0, z = z0;
    for (let i = 1; i <= count; i++) {
      const nextX = i === count ? x1 : x0 + (x1 - x0) * i / count;
      const nextZ = i === count ? z1 : z0 + (z1 - z0) * i / count;
      panes.push({ x0: x, z0: z, x1: nextX, z1: nextZ, y0: bottom, y1: top });
      x = nextX;
      z = nextZ;
    }
  };
  rail(edge.x0, edge.z0, edge.x1, edge.z0);
  rail(edge.x0, edge.z0, edge.x0, edge.z1);
  rail(edge.x1, edge.z0, edge.x1, poolTurn.z0);
  rail(edge.x1, poolTurn.z0, edge.x1, edge.z1, floorY);
  rail(edge.x0, edge.z1, mainPool.x0, edge.z1);
  rail(mainPool.x0, edge.z1, edge.x1, edge.z1, floorY);

  // Places to stop on the open stretches (roof-clearings.js), with their own seeded random.
  const clearings = clearingScenery(Z, LAWN_TOP, seeded);
  boxes.push(...clearings.boxes);
  lanterns.push(...clearings.lanterns);

  const copies = new Map();
  for (const { model } of placements) copies.set(model, (copies.get(model) ?? 0) + 1);
  for (const placement of placements) if (copies.get(placement.model) > 1) vary(placement);
  // Every crown wears camera-facing leaf cards, built in world space: the turn drawn above has no effect on them.
  for (const placement of placements) if (['tree_1', 'tree_2', 'bush'].includes(placement.model)) Object.assign(placement, { hasLeafCards: true, rotY: 0 });

  return { ground, placements, boxes, lanterns, pond, pool, basin, sanctuary, panes, edge, chess: chess?.pieces ?? [] };
}
