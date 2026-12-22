// Procedural pixel-art textures and the shared material palette (MAT).
// Block data in map.json names materials by their MAT key.
import * as THREE from 'three';
import { getOffice, onOffice } from '../shared/office.js';
import { setToonMap, tintVertexEmission } from './toon.js';

function makePixelTexture(w, h, drawFn, repeatX = 1, repeatY = 1) {
  // The server builds the agent figure for the MCP card, where only shapes and colours are read.
  if (typeof document === 'undefined') return new THREE.Texture();
  const cvs = document.createElement('canvas');
  cvs.width = w;
  cvs.height = h;
  const ctx = cvs.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  drawFn(ctx, w, h);
  const tex = new THREE.CanvasTexture(cvs);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  if (repeatX > 1 || repeatY > 1) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
  }
  return tex;
}

function makePropMaterial(width, height, paint) {
  const source = new THREE.MeshLambertMaterial({ map: makePixelTexture(width, height, ctx => paint(ctx, true)) });
  setToonMap(source, makePixelTexture(width, height, ctx => paint(ctx, false)));
  return source;
}

const oakFloorTex = makePixelTexture(32, 32, (ctx) => {
  const planks = ['#d8b384', '#cfa876', '#dfbc8e', '#c89e6c'];
  for (let y = 0; y < 32; y += 4) {
    ctx.fillStyle = planks[(y / 4) % planks.length];
    ctx.fillRect(0, y, 32, 4);
    ctx.fillStyle = '#b98f5d';
    ctx.fillRect(0, y + 3, 32, 1);
    const jointX = ((y * 7) % 24) + 4;
    ctx.fillRect(jointX, y, 1, 4);
  }
}, 10, 10);

const tileFloorTex = makePixelTexture(16, 16, (ctx) => {
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(0, 0, 16, 16);
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(1, 1, 6, 6);
  ctx.fillRect(9, 9, 6, 6);
  ctx.fillStyle = '#64748b';
  ctx.fillRect(0, 7, 16, 1);
  ctx.fillRect(7, 0, 1, 16);
}, 4, 4);

// Metres of floor one texture tile covers in the default look (see useMetricTiling in parts.js).
oakFloorTex.userData.tileMetres = 1.2;
tileFloorTex.userData.tileMetres = 1;

const codeScreenTex = makePixelTexture(32, 20, (ctx) => {
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, 32, 20);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, 7, 20);
  const cols = ['#38bdf8', '#f472b6', '#a7f3d0', '#fde047', '#cbd5e1'];
  for (let y = 2; y < 18; y += 2) {
    ctx.fillStyle = cols[(y / 2) % cols.length];
    ctx.fillRect(9, y, 6 + ((y * 5) % 13), 1);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(2, y, 4, 1);
  }
});

const blueTvTex = makePixelTexture(32, 18, (ctx) => {
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(0, 0, 32, 18);
  ctx.fillStyle = '#60a5fa';
  ctx.fillRect(4, 3, 24, 12);
  ctx.fillStyle = '#eff6ff';
  ctx.fillRect(7, 5, 18, 8);
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(10, 8, 12, 2);
});

const whiteboard = makePropMaterial(32, 20, (ctx, hasReferenceBorder) => {
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 32, 20);
  if (hasReferenceBorder) ctx.strokeRect(0, 0, 32, 20);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(4, 4, 7, 4);
  ctx.fillRect(18, 5, 9, 1);
  ctx.fillRect(12, 10, 14, 1);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(5, 13, 18, 1);
  ctx.fillRect(20, 8, 6, 4);
});

// Crisp Pixel-Art Bitmap Glyph Helper for readable 3D signs
const PIXEL_GLYPHS = {
  r: ['11011', '11111', '11000', '11000', '11000', '11000', '11000', '11000', '11000'],
  e: ['011110', '110011', '110011', '111111', '111111', '110000', '110000', '110011', '011110'],
  c: ['011110', '110011', '110000', '110000', '110000', '110000', '110000', '110011', '011110'],
  p: ['110110', '111011', '110011', '110011', '110011', '110011', '110011', '111011', '110110', '110000', '110000', '110000'],
  t: ['01100', '01100', '01100', '11111', '11111', '01100', '01100', '01100', '01100', '01100', '01101', '00111'],
  i: ['11', '11', '00', '11', '11', '11', '11', '11', '11', '11', '11', '11'],
  o: ['011110', '110011', '110011', '110011', '110011', '110011', '110011', '110011', '011110'],
  n: ['110110', '111011', '110011', '110011', '110011', '110011', '110011', '110011', '110011']
};

// The drawing of the building's floor is the office's (escapePlan in roof.json); without one the sheet is blank.
function drawEscapePlan(ctx) {
  const { rooms, routes, extinguishers, here } = getOffice().roof.escapePlan ?? { rooms: [], routes: [], extinguishers: [], here: [0, 0, 0, 0] };
  const fill = boxes => { for (const [x, y, w, h] of boxes) ctx.fillRect(x, y, w, h); };
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 72, 90);
  // Green header ("PLANIMETRIA DI EMERGENZA")
  ctx.fillStyle = '#15803d';
  ctx.fillRect(3, 3, 66, 9);
  ctx.fillStyle = '#ffffff';
  for (let x = 6; x < 62; x += 4) ctx.fillRect(x, 6, 3, 3);
  ctx.fillStyle = '#e2e8f0';
  fill(rooms);
  // Green evacuation routes
  ctx.fillStyle = '#16a34a';
  fill(routes);
  // Red fire extinguisher & You-Are-Here blue marker
  ctx.fillStyle = '#dc2626';
  fill(extinguishers);
  ctx.fillStyle = '#2563eb';
  fill([here]);
  // Legend & bottom-right blue square Key Plan
  ctx.fillStyle = '#94a3b8';
  for (let y = 68; y < 84; y += 3) ctx.fillRect(6, y, 18, 2);
  ctx.fillStyle = '#1d4ed8';
  ctx.fillRect(38, 68, 18, 17);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(43, 72, 8, 8);
}
const escapePlanTex = makePixelTexture(72, 90, drawEscapePlan);
onOffice(() => {
  if (!escapePlanTex.image) return; // no document: nothing was drawn
  drawEscapePlan(escapePlanTex.image.getContext('2d'));
  escapePlanTex.needsUpdate = true;
});

const lockerFront = makePropMaterial(16, 32, (ctx, hasReferenceBorder) => {
  ctx.fillStyle = '#9ca3af';
  ctx.fillRect(0, 0, 16, 32);
  ctx.fillStyle = '#6b7280';
  ctx.fillRect(0, 15, 16, 1);
  if (hasReferenceBorder) {
    ctx.fillRect(0, 31, 16, 1);
    ctx.fillRect(15, 0, 1, 32);
  }
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(12, 1, 3, 3);
  ctx.fillRect(12, 17, 3, 3);
  ctx.fillStyle = '#111827';
  ctx.fillRect(2, 7, 2, 3);
  ctx.fillRect(2, 23, 2, 3);
});

const receptionFront = makePropMaterial(160, 52, (ctx, hasReferenceBorder) => {
  ctx.fillStyle = '#f3f5f9';
  ctx.fillRect(0, 0, 160, 52);
  if (hasReferenceBorder) {
    ctx.fillStyle = '#dce2ee';
    ctx.fillRect(0, 0, 160, 2);
    ctx.fillRect(0, 50, 160, 2);
  }

  // True lowercase "reception" pixel typography
  ctx.fillStyle = '#243b8a';
  const word = 'reception';
  const scale = 2;
  const baselineY = 14;
  let cursorX = 15;
  for (const ch of word) {
    const rows = PIXEL_GLYPHS[ch];
    const yOffset = (ch === 't' || ch === 'i') ? 0 : 6;
    for (let r = 0; r < rows.length; r++) {
      const rowStr = rows[r];
      for (let c = 0; c < rowStr.length; c++) {
        if (rowStr[c] === '1') {
          ctx.fillRect(cursorX + c * scale, baselineY + yOffset + r * scale, scale, scale);
        }
      }
    }
    cursorX += (rows[0].length + 2) * scale;
  }
});

/** The letters a word of the wall banner can have. */
export const MINI_FONT_3X5 = {
  T: ['111', '010', '010', '010', '010'],
  E: ['111', '100', '110', '100', '111'],
  C: ['111', '100', '100', '100', '111'],
  H: ['101', '101', '111', '101', '101'],
  U: ['101', '101', '101', '101', '111'],
  R: ['110', '101', '110', '101', '101'],
  O: ['111', '101', '101', '101', '111'],
  P: ['111', '101', '111', '100', '100'],
  F: ['111', '100', '110', '100', '100'],
  N: ['111', '101', '101', '101', '101'],
  D: ['110', '101', '101', '101', '110'],
  A: ['010', '101', '111', '101', '101'],
  I: ['111', '010', '010', '010', '111']
};

const PANEL_W = 128, PANEL_H = 96;

/** The engine's plain panel: a dark board with blocks, and the words of the office or of the panel in white pixel letters. */
function drawBanner(ctx, words = getOffice().bannerWords) {
  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, PANEL_W, PANEL_H);
  // Monochrome geometric 3D blocks pattern
  const rects = [[6, 6, 28, 32], [86, 6, 34, 28], [74, 58, 44, 32], [8, 64, 32, 24]];
  rects.forEach(([rx, ry, rw, rh]) => {
    ctx.fillStyle = '#3f3f46';
    ctx.fillRect(rx, ry, rw, rh);
    ctx.strokeStyle = '#a1a1aa';
    ctx.strokeRect(rx, ry, rw, rh);
  });
  // Crisp white pixel text: the office's own words, one a line
  ctx.fillStyle = '#ffffff';
  words.forEach((line, li) => {
    let lx = 18;
    const ly = 28 + li * 14;
    for (const ch of line) {
      const g = MINI_FONT_3X5[ch];
      if (!g) continue;
      for (let r = 0; r < 5; r++) {
        for (let c = 0; c < 3; c++) {
          if (g[r][c] === '1') ctx.fillRect(lx + c * 2, ly + r * 2, 2, 2);
        }
      }
      lx += 8;
    }
  });
}
const bannerTex = makePixelTexture(PANEL_W, PANEL_H, ctx => drawBanner(ctx));
const banner = new THREE.MeshLambertMaterial({ map: bannerTex });
/** Wall panels by name: the office's picture or words, made once. A name the office has not got is the plain panel. */
const panels = new Map();
export function panelMaterial(name) {
  const panel = getOffice().panels?.[name];
  if (!panel) return banner;
  if (!panels.has(name)) {
    const tex = makePixelTexture(PANEL_W, PANEL_H, ctx => drawBanner(ctx, panel.words ?? []));
    if (panel.picture && tex.image) {
      const picture = new Image();
      picture.onload = () => { tex.image.getContext('2d').drawImage(picture, 0, 0, PANEL_W, PANEL_H); tex.needsUpdate = true; };
      picture.src = panel.picture;
    }
    panels.set(name, new THREE.MeshLambertMaterial({ map: tex }));
  }
  return panels.get(name);
}
onOffice(() => {
  panels.clear();
  if (!bannerTex.image) return; // no document: nothing was drawn
  drawBanner(bannerTex.image.getContext('2d'));
  bannerTex.needsUpdate = true;
});

export const boxGeo = new THREE.BoxGeometry(1, 1, 1);

export const MAT = {
  oakFloor: new THREE.MeshLambertMaterial({ map: oakFloorTex }),
  tileFloor: new THREE.MeshLambertMaterial({ map: tileFloorTex }),
  bathFloor: new THREE.MeshLambertMaterial({ color: '#cbd5e1' }),
  navyWall: new THREE.MeshLambertMaterial({ color: '#2b3e82' }),
  beigeWall: new THREE.MeshLambertMaterial({ color: '#e7e2d8' }),
  whiteWall: new THREE.MeshLambertMaterial({ color: '#f8fafc' }),
  banner,
  frosted: new THREE.MeshLambertMaterial({ color: '#cfe4f2', transparent: true, opacity: 0.58 }),
  glassExt: new THREE.MeshLambertMaterial({ color: '#93c5fd', transparent: true, opacity: 0.24 }),
  aluFrame: new THREE.MeshLambertMaterial({ color: '#94a3b8' }),
  darkMetal: new THREE.MeshLambertMaterial({ color: '#1e293b' }),
  greyMetal: new THREE.MeshLambertMaterial({ color: '#64748b' }),
  steelInox: new THREE.MeshLambertMaterial({ color: '#aeb8c4' }),
  deskTop: new THREE.MeshLambertMaterial({ color: '#ede6d6' }),
  whiteFurn: new THREE.MeshLambertMaterial({ color: '#f1f5f9' }),
  receptionFront,
  bleacherWood: new THREE.MeshLambertMaterial({ color: '#c49a6c' }),
  cushionBurgundy: new THREE.MeshLambertMaterial({ color: '#881d3a' }),
  chairBlack: new THREE.MeshLambertMaterial({ color: '#18181b' }),
  chairGrey: new THREE.MeshLambertMaterial({ color: '#71717a' }),
  leatherBlack: new THREE.MeshLambertMaterial({ color: '#27272a' }),
  poufBlue: new THREE.MeshLambertMaterial({ color: '#1d4ed8' }),
  screenOff: new THREE.MeshBasicMaterial({ color: '#151923' }),
  codeScreen: new THREE.MeshBasicMaterial({ map: codeScreenTex }),
  blueTv: new THREE.MeshBasicMaterial({ map: blueTvTex }),
  whiteboard,
  escapePlan: new THREE.MeshLambertMaterial({ map: escapePlanTex }),
  lockerFront,
  mirror: new THREE.MeshLambertMaterial({ color: '#bae6fd' }),
  redSafety: new THREE.MeshLambertMaterial({ color: '#dc2626' }),
  binYellow: new THREE.MeshLambertMaterial({ color: '#eab308' }),
  binBlue: new THREE.MeshLambertMaterial({ color: '#2563eb' }),
  binGrey: new THREE.MeshLambertMaterial({ color: '#64748b' }),
  binBrown: new THREE.MeshLambertMaterial({ color: '#78350f' }),
  bubbleTeal: new THREE.MeshLambertMaterial({ color: '#4ecdc4' }),
  bubbleBlue: new THREE.MeshLambertMaterial({ color: '#60a5fa' }),
  plantGreen: new THREE.MeshLambertMaterial({ color: '#22c55e' }),
  plantDark: new THREE.MeshLambertMaterial({ color: '#15803d' }),
  potGrey: new THREE.MeshLambertMaterial({ color: '#475569' }),
  skin: new THREE.MeshLambertMaterial({ color: '#f5cba7' }),
  person: Object.assign(new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0xffffff, emissiveIntensity: 0.35 }),
    { onBeforeCompile: tintVertexEmission }),
  paperWhite: new THREE.MeshLambertMaterial({ color: '#ffffff' }),
  bottleBlue: new THREE.MeshLambertMaterial({ color: '#1e40af' }),
  bottleOrange: new THREE.MeshLambertMaterial({ color: '#ea580c' }),
  soapPink: new THREE.MeshLambertMaterial({ color: '#fb7185' }),
  // Lit lamp parts (shades, lantern glass): unlit by the scene, they are the light. src/shared/light-points.js reads them.
  lampWarm: new THREE.MeshBasicMaterial({ color: '#ffd08a' }),
  lampAmber: new THREE.MeshBasicMaterial({ color: '#ffd77a' }),
  lampCool: new THREE.MeshBasicMaterial({ color: '#eef4ff' })
};
