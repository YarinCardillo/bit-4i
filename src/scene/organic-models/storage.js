import * as THREE from 'three';
import { MAT } from '../materials.js';
import { isOrganic } from '../organic-flag.js';

// Instanced draws carry one tint per object. A nearest-filtered strip lets each spine
// select a palette colour with its UV, even when the whole shelf is drawn at once.
const SPINE_COLOURS = ['redSafety', 'binYellow', 'binBlue', 'plantDark', 'bottleOrange', 'paperWhite', 'navyWall'];
const SNACK_WRAPPERS = ['#cf5a4e', '#d1ab55', '#3f9e98', '#4fb050', '#5b86c8', '#d38e62', '#e6eef2'];

function fillStrip(map, colours) {
  colours.forEach((color, index) => {
    const hex = color.getHex();
    map.image.data.set([hex >> 16, hex >> 8, hex, 255], index * 4);
  });
  map.needsUpdate = true;
}

function stripMaterial(colours, name) {
  const map = new THREE.DataTexture(new Uint8Array(colours.length * 4), colours.length, 1);
  map.colorSpace = THREE.SRGBColorSpace;
  fillStrip(map, colours);
  return new THREE.MeshLambertMaterial({ map, name });
}

const spineColours = tintOf => SPINE_COLOURS.map(name => {
  const [tr, tg, tb] = tintOf?.(MAT[name]) ?? [1, 1, 1];
  const { r, g, b } = MAT[name].color;
  return new THREE.Color(r * tr, g * tg, b * tb);
});

/**
 * Fills the spine strip from the active palette, each colour with the time-of-day tint of its own material: call
 * again after the palette, saturation or hour changes. The strip's own material has no tint class.
 * @param {((material: THREE.Material) => number[]) | null} [tintOf] the [r, g, b] multiplier of a shared material
 */
export function refreshBookSpines(tintOf = null) {
  if (isOrganic) fillStrip(MAT.bookSpines.map, spineColours(tintOf));
}

export const snackWraps = isOrganic ? stripMaterial(SNACK_WRAPPERS.map(colour => new THREE.Color(colour)), 'deskTop') : null;

if (isOrganic) {
  MAT.bookSpines = stripMaterial(spineColours(null), 'bookSpines');
  MAT.snackWraps = snackWraps;
}

// By saved fields, the kind's defaults included: the editor sets them.
export const RULES = [
  { model: 'white_coats', kind: 'coatStand', fields: { white: true, hasCoats: true } },
  { model: 'coats', kind: 'coatStand', fields: { white: false, hasCoats: true } },
  { model: 'white_stand', kind: 'coatStand', fields: { white: true, hasCoats: false } },
  { model: 'stand', kind: 'coatStand', fields: { white: false, hasCoats: false } },
  { model: 'laptop', kind: 'laptop' },
  { model: 'extinguisher', kind: 'extinguisher' },
  { model: 'sign_yellow', kind: 'binSign', fields: { color: 'yellow' } },
  { model: 'sign_blue', kind: 'binSign', fields: { color: 'blue' } },
  { model: 'sign_grey', kind: 'binSign', fields: { color: 'grey' } },
  { model: 'sign_brown', kind: 'binSign', fields: { color: 'brown' } }
];
