// The roof exteriors laid out round the office: twelve zones as rectangles in metres (map
// coordinates, x east, z south), plus the roof edge. The office's roof.json holds the zones and the
// building's outline they were planned against, and each edge stays a fixed distance from the building edge nearest to
// it, so the layout follows the floor plan when the map is edited. An office without zones has no roof.
import { onOffice } from '../shared/office.js';

export const ZONE_NAMES = ['southGarden', 'walkway', 'courtyard', 'eastPiazza', 'northLawn', 'eastLawn', 'westLawn',
  'pool', 'pergola', 'shrine', 'airConditioning', 'breakCorner'];

/** The east lawn's path axis, which the shrine's gate and circle line up on. */
export const pathAxis = ({ x0, x1 }) => (x0 + x1) / 2;

const rectOf = ([x0, z0, x1, z1]) => ({ x0, z0, x1, z1 });

/** Where the courtyard's fixtures stand: roof.json gives each one's metres from the middle of the courtyard. */
function courtyardSpots({ x0, z0, x1, z1 }, offsets) {
  const x = (x0 + x1) / 2, z = (z0 + z1) / 2;
  return Object.fromEntries(Object.entries(offsets).map(([name, [dx, dz]]) => [name, { x: x + dx, z: z + dz }]));
}

/** @type {{ outline: Rect, zones: Record<string, Rect>, courtyard: Record<string, number[]> } | null} */
let plan = null;
/** The shrine's ring as the plan draws it: for code that has no scene (the game server). Null without a roof.
 * @type {{ x: number, z: number } | null} */
export let PLAN_SHRINE_RING = null;
/** The chess board as the plan draws it, for the game server. Null without one.
 * @type {{ x: number, z: number } | null} */
export let PLAN_CHESS_BOARD = null;
onOffice(({ roof: { outline, zones, courtyard } }) => {
  plan = zones ? { outline: rectOf(outline), zones: Object.fromEntries(ZONE_NAMES.map(name => [name, rectOf(zones[name])])), courtyard } : null;
  PLAN_SHRINE_RING = plan && { x: pathAxis(plan.zones.eastLawn), z: (plan.zones.shrine.z0 + plan.zones.shrine.z1) / 2 };
  PLAN_CHESS_BOARD = plan && (courtyardSpots(plan.zones.courtyard, courtyard).chess ?? null);
});

// The deck extends beyond the zones; the pool runs from its zone to the outer edge.
const DECK_MARGIN = 1.5;

/**
 * The footprints of the building's floors and walls as the block renderer built them (kind defaults, rotations
 * and frames included): the rotated local box of each, in map coordinates.
 * @param {{ position: { x: number, z: number }, rotation: { y: number }, userData: any }[]} blocks built map blocks
 * @returns {Rect[]}
 */
export function solidsOfBlocks(blocks) {
  const solids = [];
  for (const { position, rotation, userData } of blocks) {
    if (!userData.isFloor && userData.kind !== 'wall') continue;
    const [cos, sin] = [Math.cos(rotation.y), Math.sin(rotation.y)];
    const { localSize: { x: width, z: depth }, localCenter: { x: cx, z: cz } } = userData;
    const [x, z] = [position.x + cx * cos + cz * sin, position.z - cx * sin + cz * cos];
    const [hx, hz] = [(Math.abs(cos) * width + Math.abs(sin) * depth) / 2, (Math.abs(sin) * width + Math.abs(cos) * depth) / 2];
    solids.push({ x0: x - hx, z0: z - hz, x1: x + hx, z1: z + hz });
  }
  return solids;
}

/** The bounding box of the solids and the solids themselves, or null without any (no building to put a roof on). */
export function buildingOutline(solids) {
  if (!solids.length) return null;
  return {
    x0: Math.min(...solids.map(s => s.x0)), z0: Math.min(...solids.map(s => s.z0)),
    x1: Math.max(...solids.map(s => s.x1)), z1: Math.max(...solids.map(s => s.z1)), solids
  };
}

// How far the outline's edge moved: each coordinate follows the nearest edge of the plan's outline.
function shifted(value, axis, outline) {
  const lo = plan.outline[axis + '0'], hi = plan.outline[axis + '1'];
  return value + (Math.abs(value - lo) <= Math.abs(value - hi) ? outline[axis + '0'] - lo : outline[axis + '1'] - hi);
}

/**
 * Where each zone, the roof and the courtyard's fixtures are for this building, or null without a plan or when it does not fit: no building, a
 * compact one that inverts or overlaps the zones, or one that reaches into a zone.
 * @param {{ x0: number, z0: number, x1: number, z1: number, solids?: Rect[] } | null} outline from buildingOutline
 * @returns {{ roof: Rect, zones: Record<string, Rect>, spots: Record<string, { x: number, z: number }> } | null} spots: brazier, fountain, whiteboard, clock and, if there is one, chess
 */
export function roofLayout(outline) {
  if (!outline || !plan) return null;
  const zones = {};
  for (const name of ZONE_NAMES) {
    const { x0, z0, x1, z1 } = plan.zones[name];
    zones[name] = { x0: shifted(x0, 'x', outline), z0: shifted(z0, 'z', outline), x1: shifted(x1, 'x', outline), z1: shifted(z1, 'z', outline) };
  }
  const all = Object.values(zones);
  const roof = {
    x0: Math.min(...all.map(r => r.x0)) - DECK_MARGIN, z0: Math.min(...all.map(r => r.z0)) - DECK_MARGIN,
    x1: Math.max(...all.map(r => r.x1)) + DECK_MARGIN, z1: Math.max(...all.map(r => r.z1))
  };
  const named = Object.entries(zones);
  const overlaps = (a, b) => a.x0 < b.x1 && a.x1 > b.x0 && a.z0 < b.z1 && a.z1 > b.z0;
  const isFit = named.every(([name, r], i) => r.x1 > r.x0 && r.z1 > r.z0
    && named.slice(i + 1).every(([, other]) => !overlaps(r, other))
    && (name === 'courtyard' || !(outline.solids ?? []).some(solid => overlaps(r, solid))));
  return isFit ? { roof, zones, spots: courtyardSpots(zones.courtyard, plan.courtyard) } : null;
}

/** @typedef {{ x0: number, z0: number, x1: number, z1: number }} Rect */
