// Per-material palettes by time of day (t3ssel8r, YJS): every material class has its own colour
// for day, golden hour, dusk and night, mixed by the height of the sun. The day colour is the
// material as drawn, so noon is untouched. The tints are an art choice, kept here as plain data.
import { MathUtils } from 'three';
import { T3SSEL8R_TINTS } from './t3ssel8r-palette.js';

// Sun elevation in degrees at which each phase is pure (the clock's light uses the same range).
const ANCHORS = { day: 10, golden: 2, dusk: -5, night: -12 };
const outdoorTint = kind => Object.fromEntries(Object.entries(T3SSEL8R_TINTS).map(([phase, tints]) => [phase, tints[kind]]));

// Multipliers on the material colour, in linear light, as [r, g, b]. The tints fitted to outdoor
// plants and paving are separate from the indoor classes, including stone for indoor tiles.
export const PALETTES = {
  wood: { golden: [1.1, 0.94, 0.76], dusk: [0.96, 0.8, 0.92], night: [0.8, 0.9, 1.12] },
  wall: { golden: [1.06, 0.96, 0.86], dusk: [1.0, 0.84, 1.0], night: [0.88, 0.92, 1.08] },
  metal: { golden: [1.04, 0.98, 0.9], dusk: [0.92, 0.88, 1.0], night: [0.9, 0.95, 1.1] },
  fabric: { golden: [1.08, 0.94, 0.82], dusk: [1.04, 0.82, 0.92], night: [0.85, 0.9, 1.1] },
  plant: outdoorTint('plant'),
  stone: { golden: [1.08, 0.96, 0.8], dusk: [0.94, 0.86, 1.0], night: [0.85, 0.92, 1.08] },
  path: outdoorTint('other'),
  // The elevator roof and plinth stay blue-grey at night.
  pavilion: { golden: [1.04, 0.98, 0.9], dusk: [0.8, 0.82, 0.9], night: [0.45, 0.62, 0.62] }
};

/** The class of each shared material (by its name in MAT) and of the ground ('lawn', 'pavers'). */
export const MATERIAL_CLASSES = {
  oakFloor: 'wood', bleacherWood: 'wood', deskTop: 'wood',
  navyWall: 'wall', beigeWall: 'wall', whiteWall: 'wall', whiteFurn: 'wall', receptionFront: 'wall',
  aluFrame: 'metal', darkMetal: 'metal', greyMetal: 'metal', steelInox: 'metal', binGrey: 'metal',
  cushionBurgundy: 'fabric', chairBlack: 'fabric', chairGrey: 'fabric', leatherBlack: 'fabric', poufBlue: 'fabric',
  plantGreen: 'plant', plantDark: 'plant', lawn: 'plant',
  elevatorPavilion: 'pavilion', tileFloor: 'stone', bathFloor: 'stone', potGrey: 'stone', pavers: 'path'
};
const DAY_TINT = [1, 1, 1];

/** How much of each phase a sun elevation holds; the four weights sum to 1. */
export function phaseWeights(elevation) {
  const weights = { day: 0, golden: 0, dusk: 0, night: 0 };
  const order = ['day', 'golden', 'dusk', 'night'];
  if (elevation >= ANCHORS.day) { weights.day = 1; return weights; }
  if (elevation <= ANCHORS.night) { weights.night = 1; return weights; }
  for (let i = 0; i < order.length - 1; i++) {
    const [high, low] = [ANCHORS[order[i]], ANCHORS[order[i + 1]]];
    if (elevation <= high && elevation >= low) {
      const upper = MathUtils.smoothstep(elevation, low, high);
      weights[order[i]] = upper;
      weights[order[i + 1]] = 1 - upper;
      return weights;
    }
  }
  return weights;
}

/**
 * entries() lists { source, material } pairs (a drawn material and the one it was mapped to);
 * classOf(source) names its class in PALETTES, or nothing for a material that keeps its colour.
 * onTint(mixOf) hears the colour multiplier of any material whenever the phase mix changes.
 */
export function createTimePalettes(entries, classOf, onTint) {
  let lastWeights = '';
  /** Tints every material for this sun elevation (degrees). Always starts from the source colour. */
  function apply(elevation) {
    const w = phaseWeights(elevation);
    const mixOf = source => {
      const palette = PALETTES[classOf(source)];
      return palette ? [0, 1, 2].map(i => w.day * DAY_TINT[i] + w.golden * palette.golden[i] + w.dusk * palette.dusk[i] + w.night * palette.night[i]) : DAY_TINT;
    };
    for (const { source, material } of entries()) {
      const mix = mixOf(source);
      material.color.copy(source.color);
      material.color.r *= mix[0]; material.color.g *= mix[1]; material.color.b *= mix[2];
    }
    // Models carry their colours in their vertices: repaint them only when the phase mix moved.
    const weights = Object.values(w).join();
    if (weights !== lastWeights) onTint?.(mixOf);
    lastWeights = weights;
  }
  return { apply };
}
