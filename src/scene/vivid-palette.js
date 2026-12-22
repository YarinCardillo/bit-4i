// The default look's palette: the shared materials in t3ssel8r's earthy colours (no near black,
// muted accents), made to be read under the light of lighting.js.
import { Color } from 'three';
import { patternTexture } from './patterns.js';
import { MAT } from './materials.js';
import { T3SSEL8R_COLORS, T3SSEL8R_GROUND } from './t3ssel8r-palette.js';
import { getSaturation, saturate } from './saturation.js';

const MATERIAL_COLORS = {
  navyWall: '#4058a0',
  beigeWall: '#e6dcc0',
  whiteWall: '#fbf6ec',
  deskTop: '#ece0c0',
  whiteFurn: '#f6f1e6',
  bathFloor: '#d6e2ef',
  aluFrame: '#a3b3c9',
  darkMetal: '#3f4a68',
  greyMetal: '#6e7f9a',
  steelInox: '#b9c6d4',
  bleacherWood: '#dda05e',
  cushionBurgundy: '#c4264c',
  chairBlack: '#454a63',
  chairGrey: '#7c7c8c',
  leatherBlack: '#4c5068',
  poufBlue: '#3a62d0',
  redSafety: '#e8322a',
  binYellow: '#f5c211',
  binBlue: '#2f6cf5',
  binGrey: '#7a879b',
  binBrown: '#9a4a1a',
  bubbleTeal: '#3fd6c9',
  ...T3SSEL8R_COLORS,
  potGrey: '#5b6678'
};

// Multiplies the oak texture, in linear light: a warm sand oak, nearer t3ssel8r's earthy
// palette than the saturated honey it replaced (his lit stone is #cdc8a0, and no colour is loud).
/** @type {[number, number, number]} */
const OAK_TINT = [0.9, 0.8, 0.66];

/** Recolours the shared materials. Call once, before the map is built. */
export function applyVividPalette() {
  recolourVividPalette();
  MAT.carpet = MAT.greyMetal.clone();
  const patterns = { oakFloor: 'parquet', tileFloor: 'tiles', bathFloor: 'tiles', carpet: 'carpet',
    beigeWall: 'wall', whiteWall: 'wall', navyWall: 'wall', frosted: 'frost', glassExt: 'frost',
    plantGreen: 'leaves', plantDark: 'leaves' };
  for (const [name, pattern] of Object.entries(patterns)) MAT[name].map = patternTexture(pattern);
}

/** Sets the shared materials' colours from the palette and the current saturation; safe to call again. */
export function recolourVividPalette() {
  for (const [name, hex] of Object.entries(MATERIAL_COLORS)) MAT[name].color.set(saturate(hex));
  MAT.oakFloor.color.set(saturate(new Color().setRGB(...OAK_TINT)));
  MAT.carpet?.color.copy(MAT.greyMetal.color);
}

/** Recolours the ground materials of buildMap (each carries its stored colour) for the current saturation. */
export function recolourGround(entries) {
  for (const { source } of entries) if (source.userData.groundHex) source.color.set(vividGroundColor(source.userData.groundHex));
}

/** The vivid colour of a ground entry's stored colour; unknown colours stay as they are. */
export function vividGroundColor(hex) {
  const key = hex.toLowerCase();
  const color = T3SSEL8R_GROUND[key] || hex;
  return getSaturation() ? '#' + saturate(color).getHexString() : color;
}
