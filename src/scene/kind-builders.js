// Geometry of each block kind: build(group, params) adds the parts of one block, centred on
// its own origin; the registry places the group at the entry's pos and rot.
// Legacy: these box builders are to be replaced kind by kind with Blender models (see
// docs/making-models.md); no new box-built kind is added.
import * as THREE from 'three';
import { MAT, panelMaterial } from './materials.js';
import { addBlob, addPart, BASE_WALL_H, isDefaultLook, tiledBoxGeo } from './parts.js';
import { KINDS } from '../shared/kinds-schema.js';
import { isShownPerson } from '../shared/office-people.js';
import { addModel, organicAssets } from './organic.js';
import { isOrganic } from './organic-flag.js';
import { addSnackWindow } from './snack-window.js';

// The organic desk model's size, which a desk entry's w and d stretch.
const MODEL_DESK_W = 1.55, MODEL_DESK_D = 0.78;
// Chair feet start here, above the night halo pool (1.5 cm) so the pool never crosses them.
const CHAIR_BASE_HEIGHT = 0.02;

// The pick target of a placed person, in metres.
const PICK_WIDTH = 0.65, PICK_HEIGHT = 1.6, PICK_DEPTH = 0.82, PICK_Z = -0.04; // a seated person's floor footprint (figure-footprints.js)

const BIN_MATS = { yellow: MAT.binYellow, blue: MAT.binBlue, grey: MAT.binGrey, brown: MAT.binBrown };

const materialOf = (key) => {
  const resolve = (k) => {
    const mat = MAT[k];
    if (!mat) throw new Error(`Unknown material "${k}" in map data`);
    return mat;
  };
  return Array.isArray(key) ? key.map(resolve) : resolve(key);
};

/** Marks a wall mesh so the cutaway wall-height modes scale it. */
const cutaway = (mesh) => {
  mesh.userData.cutawayScale = 1.0;
  return mesh;
};

// Framed glass fills the space between the mullions. Its end faces are inside the frame.
function glazedWall(group, len, thick, material, frameWidth, frameDepth) {
  const hasOpenEnds = isDefaultLook() && frameWidth > 0;
  const paneWidth = hasOpenEnds ? len - 2 * frameWidth : len;
  if (paneWidth > 0) {
    const pane = cutaway(addPart(group, material, paneWidth, BASE_WALL_H, thick, 0, BASE_WALL_H / 2, 0, false));
    if (hasOpenEnds) {
      pane.userData.hasOpenEnds = true;
      pane.geometry = tiledBoxGeo(paneWidth, BASE_WALL_H, thick, material.map?.userData.tileMetres ?? 1, true);
    }
  }
  if (!frameWidth) return;
  if (paneWidth <= 0) {
    cutaway(addPart(group, MAT.aluFrame, len, BASE_WALL_H, frameDepth, 0, BASE_WALL_H / 2, 0));
    return;
  }
  for (const side of [-1, 1]) {
    const x = side * (len - frameWidth) / 2;
    cutaway(addPart(group, MAT.aluFrame, frameWidth, BASE_WALL_H, frameDepth, x, BASE_WALL_H / 2, 0));
  }
}

/** @param {THREE.Group} g @param {{ shirtColor?: string, pantsColor?: string, hairColor?: string, seated?: boolean, thumbsUp?: boolean, headCam?: boolean }} params */
function blockPerson(g, { shirtColor, pantsColor, hairColor, seated, thumbsUp, headCam }) {
  const shirtMat = new THREE.MeshLambertMaterial({ color: shirtColor });
  const pantsMat = new THREE.MeshLambertMaterial({ color: pantsColor });
  const hairMat = new THREE.MeshLambertMaterial({ color: hairColor });
  if (seated) {
    // Seated thighs (+Z) & lower legs
    addPart(g, pantsMat, 0.14, 0.14, 0.34, -0.09, 0.48, 0.1);
    addPart(g, pantsMat, 0.14, 0.14, 0.34, 0.09, 0.48, 0.1);
    addPart(g, pantsMat, 0.13, 0.42, 0.13, -0.09, 0.22, 0.22);
    addPart(g, pantsMat, 0.13, 0.42, 0.13, 0.09, 0.22, 0.22);
    // Torso & typing arms
    addPart(g, shirtMat, 0.34, 0.48, 0.2, 0, 0.78, 0);
    addPart(g, shirtMat, 0.11, 0.32, 0.24, -0.22, 0.76, 0.08);
    addPart(g, shirtMat, 0.11, 0.32, 0.24, 0.22, 0.76, 0.08);
    // Head & hair
    addPart(g, MAT.skin, 0.24, 0.24, 0.24, 0, 1.16, 0.02);
    addPart(g, hairMat, 0.26, 0.1, 0.26, 0, 1.26, 0);
    return;
  }
  // Standing legs & shoes
  addPart(g, pantsMat, 0.14, 0.72, 0.15, -0.09, 0.36, 0);
  addPart(g, pantsMat, 0.14, 0.72, 0.15, 0.09, 0.36, 0);
  // Torso
  addPart(g, shirtMat, 0.36, 0.54, 0.22, 0, 0.99, 0);
  if (thumbsUp) {
    // Double Thumbs-Up pose facing mirror (+Z)
    addPart(g, shirtMat, 0.11, 0.14, 0.32, -0.24, 1.04, 0.14);
    addPart(g, shirtMat, 0.11, 0.14, 0.32, 0.24, 1.04, 0.14);
    addPart(g, MAT.skin, 0.09, 0.09, 0.09, -0.24, 1.04, 0.32);
    addPart(g, MAT.skin, 0.09, 0.09, 0.09, 0.24, 1.04, 0.32);
    addPart(g, MAT.skin, 0.04, 0.08, 0.04, -0.24, 1.12, 0.32);
    addPart(g, MAT.skin, 0.04, 0.08, 0.04, 0.24, 1.12, 0.32);
  } else {
    addPart(g, shirtMat, 0.11, 0.48, 0.14, -0.24, 0.98, 0);
    addPart(g, shirtMat, 0.11, 0.48, 0.14, 0.24, 0.98, 0);
  }
  // Head & hair
  addPart(g, MAT.skin, 0.25, 0.25, 0.25, 0, 1.4, 0);
  addPart(g, hairMat, 0.27, 0.1, 0.27, 0, 1.5, -0.01);
  if (headCam) {
    // Forehead POV camera strap & lens
    addPart(g, MAT.chairBlack, 0.27, 0.05, 0.27, 0, 1.45, 0);
    addPart(g, MAT.darkMetal, 0.09, 0.07, 0.06, 0, 1.46, 0.15);
  }
}

export const BUILDERS = {
  custom(g, e) {
    const pane = isOrganic && e.model === 'snack-machine' && e.parts.find(p => p.mat === 'glassExt');
    for (const p of e.parts) {
      if (p === pane) addSnackWindow(g, pane);
      else if (!pane || (p.mat !== 'binYellow' && p.mat !== 'bubbleTeal')) {
        addPart(g, materialOf(p.mat), ...p.size, ...p.at, p.castShadow ?? true);
      }
    }
  },

  wall(g, { len, thick, mat, panel, isExteriorGlass, withMullions, frostedBand }) {
    if (frostedBand) {
      glazedWall(g, len, thick, MAT.frosted, 0.07, thick + 0.02);
    } else if (isExteriorGlass) {
      glazedWall(g, len, thick, MAT.glassExt, withMullions ? 0.08 : 0, thick + 0.04);
    } else {
      cutaway(addPart(g, panel ? panelMaterial(panel) : materialOf(mat), len, BASE_WALL_H, thick, 0, BASE_WALL_H / 2, 0, true));
    }
  },

  desk(g, { w, d, openEnds }) {
    // The organic model has no open-end variant: such a desk uses the box builder.
    if (organicAssets() && openEnds === 'none') return addModel(g, 'desk', { scale: [w / MODEL_DESK_W, 1, d / MODEL_DESK_D] });
    // Tabletop (top surface at Y = 0.76m)
    addPart(g, MAT.deskTop, w, 0.05, d, 0, 0.735, 0);
    // Metal U-legs & structural crossbar
    for (const side of [-1, 1]) {
      const x = side * (w / 2 - 0.06);
      if (openEnds === 'both' || openEnds === (side < 0 ? '-x' : '+x')) {
        addPart(g, MAT.greyMetal, 0.06, 0.71, 0.06, x, 0.355, -(d / 2 - 0.06));
        addPart(g, MAT.greyMetal, 0.06, 0.71, 0.06, x, 0.355, d / 2 - 0.06);
      } else addPart(g, MAT.greyMetal, 0.06, 0.71, d - 0.08, x, 0.355, 0);
    }
    addPart(g, MAT.greyMetal, w - 0.14, 0.05, 0.06, 0, 0.66, 0);
  },

  chair(g) {
    if (organicAssets()) return addModel(g, 'chair', { at: [0, CHAIR_BASE_HEIGHT, 0] });
    // 5-star caster base & gas lift cylinder
    addPart(g, MAT.chairBlack, 0.48, 0.04, 0.08, 0, 0.04, 0);
    addPart(g, MAT.chairBlack, 0.08, 0.04, 0.48, 0, 0.04, 0);
    addPart(g, MAT.darkMetal, 0.07, 0.38, 0.07, 0, 0.24, 0);
    // Seat cushion, mesh backrest (on -Z, facing +Z) & armrests
    addPart(g, MAT.chairBlack, 0.46, 0.06, 0.46, 0, 0.45, 0);
    addPart(g, MAT.chairBlack, 0.44, 0.48, 0.06, 0, 0.72, -0.2);
    addPart(g, MAT.darkMetal, 0.05, 0.18, 0.26, -0.24, 0.56, -0.03);
    addPart(g, MAT.darkMetal, 0.05, 0.18, 0.26, 0.24, 0.56, -0.03);
  },

  monitor(g, { ultrawide }) {
    if (organicAssets()) return addModel(g, ultrawide ? 'monitor_wide' : 'monitor');
    const mw = ultrawide ? 0.86 : 0.58;
    const mh = ultrawide ? 0.38 : 0.35;
    addPart(g, MAT.darkMetal, 0.24, 0.02, 0.18, 0, 0.01, 0);
    addPart(g, MAT.darkMetal, 0.05, 0.22, 0.05, 0, 0.12, -0.04);
    addPart(g, MAT.chairBlack, mw, mh, 0.04, 0, 0.16 + mh / 2, 0);
    addPart(g, MAT.codeScreen, mw - 0.05, mh - 0.05, 0.015, 0, 0.16 + mh / 2, 0.022, false);
  },

  laptop(g) {
    // Aluminium base and dark keyboard
    addPart(g, MAT.aluFrame, 0.34, 0.018, 0.24, 0, 0.009, 0);
    addPart(g, MAT.chairBlack, 0.29, 0.008, 0.13, 0, 0.019, -0.02);
    // Open display lid facing +Z
    addPart(g, MAT.aluFrame, 0.34, 0.22, 0.016, 0, 0.12, -0.11);
    addPart(g, MAT.codeScreen, 0.31, 0.19, 0.01, 0, 0.12, -0.098, false);
  },

  coatStand(g, { hasCoats, white }) {
    const poleMat = white ? MAT.whiteFurn : MAT.chairBlack;
    addPart(g, poleMat, 0.36, 0.04, 0.36, 0, 0.02, 0);
    addPart(g, poleMat, 0.05, 1.72, 0.05, 0, 0.88, 0);
    addPart(g, poleMat, 0.28, 0.04, 0.04, 0, 1.68, 0);
    addPart(g, poleMat, 0.04, 0.04, 0.28, 0, 1.68, 0);
    if (hasCoats) {
      const camelMat = new THREE.MeshLambertMaterial({ color: '#b45309' });
      addPart(g, MAT.chairBlack, 0.22, 0.78, 0.18, -0.11, 1.2, 0.06);
      addPart(g, camelMat, 0.2, 0.82, 0.18, 0.11, 1.18, -0.05);
    }
  },

  extinguisher(g) {
    addPart(g, MAT.redSafety, 0.16, 0.48, 0.16, 0, 0.62, 0);
    addPart(g, MAT.chairBlack, 0.08, 0.12, 0.1, 0, 0.9, 0.02);
    addPart(g, MAT.paperWhite, 0.24, 0.24, 0.02, 0, 1.38, -0.06);
    addPart(g, MAT.redSafety, 0.2, 0.2, 0.025, 0, 1.38, -0.055);
  },

  bin(g, { color }) {
    addPart(g, MAT.steelInox, 0.33, 0.74, 0.34, 0, 0.37, 0);
    addPart(g, BIN_MATS[color], 0.31, 0.7, 0.03, 0, 0.37, 0.165);
    addPart(g, MAT.chairBlack, 0.16, 0.02, 0.16, 0, 0.745, 0);
  },

  binSign(g, { color }) {
    addPart(g, BIN_MATS[color], 0.24, 1.15, 0.025, 0, 1.42, 0);
  },

  plant(g, { isTall }) {
    if (isTall) {
      addPart(g, MAT.potGrey, 0.44, 0.46, 0.44, 0, 0.23, 0);
      addPart(g, MAT.bleacherWood, 0.08, 0.78, 0.08, -0.05, 0.78, 0);
      addPart(g, MAT.bleacherWood, 0.07, 0.62, 0.07, 0.08, 0.68, 0.05);
      if (!isDefaultLook()) {
        addPart(g, MAT.plantDark, 0.68, 0.44, 0.68, 0, 1.18, 0);
        addPart(g, MAT.plantGreen, 0.54, 0.46, 0.54, -0.04, 1.54, 0.03);
        addPart(g, MAT.plantDark, 0.36, 0.28, 0.36, 0.05, 1.82, -0.04);
        return;
      }
      // A crown of overlapping leaf clusters, darker below and lit on top, inside the 0.68 m footprint.
      for (const [sx, sy, sz, x, y, z, mat] of /** @type {[number, number, number, number, number, number, THREE.Material][]} */ ([[0.453, 0.44, 0.461, -0.113, 1.14, 0.027, MAT.plantDark],
        [0.405, 0.42, 0.412, 0.138, 1.2, -0.134, MAT.plantDark], [0.405, 0.4, 0.412, 0.016, 1.12, 0.134, MAT.plantDark],
        [0.502, 0.5, 0.51, -0.016, 1.44, -0.045, MAT.plantGreen], [0.34, 0.36, 0.346, 0.162, 1.52, 0.081, MAT.plantGreen],
        [0.324, 0.34, 0.329, -0.146, 1.58, -0.152, MAT.plantGreen], [0.291, 0.3, 0.296, 0.032, 1.76, -0.027, MAT.plantGreen]])) {
        addBlob(g, mat, sx, sy, sz, x, y, z);
      }
    } else {
      addPart(g, MAT.whiteFurn, 0.24, 0.22, 0.24, 0, 0.11, 0);
      if (!isDefaultLook()) {
        addPart(g, MAT.plantDark, 0.34, 0.24, 0.34, 0, 0.31, 0);
        addPart(g, MAT.plantGreen, 0.24, 0.2, 0.24, 0, 0.46, 0);
        return;
      }
      // A small pot plant: two leaf clusters inside its 0.34 m footprint.
      addBlob(g, MAT.plantDark, 0.3, 0.26, 0.3, 0, 0.32, 0);
      addBlob(g, MAT.plantGreen, 0.26, 0.24, 0.26, 0.02, 0.46, -0.01);
    }
  },

  bubbleDivider(g) {
    // White freestanding frame & T-feet
    addPart(g, MAT.whiteFurn, 0.06, 1.68, 0.06, -0.88, 0.84, 0);
    addPart(g, MAT.whiteFurn, 0.06, 1.68, 0.06, 0.88, 0.84, 0);
    addPart(g, MAT.whiteFurn, 1.82, 0.05, 0.05, 0, 1.66, 0);
    addPart(g, MAT.whiteFurn, 0.12, 0.04, 0.52, -0.88, 0.02, 0);
    addPart(g, MAT.whiteFurn, 0.12, 0.04, 0.52, 0.88, 0.02, 0);
    const padMats = [MAT.whiteFurn, MAT.bubbleTeal, MAT.bubbleBlue, MAT.aluFrame];
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 3; row++) {
        addPart(g, padMats[(col + row * 2) % padMats.length], 0.33, 0.35, 0.05, -0.6 + col * 0.4, 0.44 + row * 0.42, 0);
      }
    }
  },

  /**
   * In the default look a placed person draws nothing here: the receptionist, the colleagues and the other people are
   * drawn by src/viewer/office-person.js. What stays is the block's pick target for the editor,
   * as tall as a standing person and never drawn.
   * @param {THREE.Group} g
   * @param {{ id?: string, shirtColor?: string, pantsColor?: string, hairColor?: string, seated?: boolean, thumbsUp?: boolean, headCam?: boolean }} params
   */
  person(g, params) {
    if (!isDefaultLook()) return blockPerson(g, params);
    const target = addPart(g, MAT.person, PICK_WIDTH, PICK_HEIGHT, PICK_DEPTH, 0, PICK_HEIGHT / 2, PICK_Z, false);
    target.visible = false;
    target.userData.isDrawnApart = true;
    g.userData.isShown = isShownPerson(params); // a drawn person can stand in front of an agent (game-scene.js)
  },

  phoneBooth(g) {
    addPart(g, MAT.carpet ?? MAT.whiteFurn, 1.22, 0.06, 1.22, 0, 0.03, 0);
    addPart(g, MAT.whiteFurn, 1.22, 0.08, 1.22, 0, 2.08, 0);
    addPart(g, MAT.whiteFurn, 1.22, 2.0, 0.08, 0, 1.05, -0.57);
    addPart(g, MAT.frosted, 0.06, 2.0, 1.16, -0.58, 1.05, 0, false);
    addPart(g, MAT.frosted, 0.06, 2.0, 1.16, 0.58, 1.05, 0, false);
    addPart(g, MAT.glassExt, 1.14, 2.0, 0.05, 0, 1.05, 0.58, false);
    addPart(g, MAT.whiteFurn, 0.88, 0.05, 0.4, 0, 0.96, -0.31);
  }
};

/** The entry's kind parameters, with the kind's defaults for the missing ones. */
export function paramsOf(entry) {
  const params = { ...entry };
  for (const [key, field] of Object.entries(KINDS[entry.kind].fields)) {
    if (params[key] === undefined) params[key] = field.value;
  }
  return params;
}
