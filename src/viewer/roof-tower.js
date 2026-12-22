// The tower the roof sits on: a stepped skyscraper under the deck that goes down through the cloud sea
// to the city. Real boxes give it depth (a stone cap round the deck, a setback ledge per tier, stone fins
// every few bays); the floors, mullions and windows are drawn by one shader on the camera's art-pixel
// grid, with banded haze deeper down and lit windows at night. One merged mesh, one draw (plus its ink).
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { subtractRects } from '../scene/rectangles.js';
import { boxFaceGeometry } from '../scene/box-faces.js';
import { GLASS_THICKNESS } from '../scene/roof-props.js';

const FLOOR = 3.4; // metres from one floor line to the next
const CAP = { height: 1, out: 0.25 };
const LEDGE = { height: 0.5, out: 0.2 };
// Each tier steps out from the roof edge by `out` metres and runs down to `floors` floors under the cap (the last to the bottom).
const TIERS = [{ out: 0, floors: 3 }, { out: 1.6, floors: 7 }, { out: 3.4 }];
const FIN = { every: 6.4, width: 0.3, depth: 0.3 };
/** How far the widest tier steps out from the roof edge, in metres. */
export const TOWER_OUT = TIERS.at(-1).out;
// The haze the tower fades into: over FOG.span metres under the haze line, in FOG.bands steps, up to FOG.max of the haze.
const FOG = { span: 14, bands: 5, max: 0.85 };
const TOWER_HAZE = '#d3dce6';

/** A floor line one floor under the cap: the tower is inked above it and fades into the haze below it. */
export const hazeLine = (deckTop) => deckTop - CAP.height - FLOOR;

/**
 * The boxes of the tower under the roof, with the top cut away where the basin reaches the facade.
 * @param {{ x0: number, z0: number, x1: number, z1: number }} roof the deck's edge
 * @param {{ deckTop: number, bottom: number, recess?: ReturnType<typeof import('../scene/roof-pool.js').poolPlan> }} options
 * @returns {{ x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, kind: 'cap' | 'tier' | 'fin' }[]}
 */
export function towerPlan(roof, { deckTop, bottom, recess }) {
  const boxes = [];
  // Continue the recess through the projecting cap and fins wherever it meets the roof edge.
  const openings = recess?.openings.map(rect => ({
    ...rect,
    x1: rect.x1 === roof.x1 ? Infinity : rect.x1,
    z1: rect.z1 === roof.z1 ? Infinity : rect.z1
  }));
  const liningBaseY = recess?.liningBaseY ?? Infinity;
  const addBox = (rect, y0, y1, kind) => {
    if (!openings || y1 <= liningBaseY) {
      boxes.push({ ...rect, y0, y1, kind });
      return;
    }
    const remaining = subtractRects(rect, openings);
    if (remaining.length === 1 && remaining[0] === rect) {
      boxes.push({ ...rect, y0, y1, kind });
      return;
    }
    if (y0 < liningBaseY) boxes.push({ ...rect, y0, y1: liningBaseY, kind });
    for (const piece of remaining) boxes.push({ ...piece, y0: Math.max(y0, liningBaseY), y1, kind });
  };
  const layer = (out, y0, y1, kind) =>
    addBox({ x0: roof.x0 - out, z0: roof.z0 - out, x1: roof.x1 + out, z1: roof.z1 + out }, y0, y1, kind);
  const fins = (out, y0, y1) => {
    const r = { x0: roof.x0 - out, z0: roof.z0 - out, x1: roof.x1 + out, z1: roof.z1 + out };
    const half = FIN.width / 2;
    for (let x = r.x0 + FIN.every / 2; x < r.x1 - half; x += FIN.every) {
      addBox({ x0: x - half, x1: x + half, z0: r.z1, z1: r.z1 + FIN.depth }, y0, y1, 'fin');
      addBox({ x0: x - half, x1: x + half, z0: r.z0 - FIN.depth, z1: r.z0 }, y0, y1, 'fin');
    }
    for (let z = r.z0 + FIN.every / 2; z < r.z1 - half; z += FIN.every) {
      addBox({ x0: r.x0 - FIN.depth, x1: r.x0, z0: z - half, z1: z + half }, y0, y1, 'fin');
      addBox({ x0: r.x1, x1: r.x1 + FIN.depth, z0: z - half, z1: z + half }, y0, y1, 'fin');
    }
  };

  const capBottom = deckTop - CAP.height;
  layer(CAP.out, capBottom, deckTop - 0.02, 'cap');
  let top = capBottom;
  TIERS.forEach(({ out, floors }, i) => {
    const tierBottom = floors ? capBottom - floors * FLOOR : bottom;
    let faceTop = top;
    if (i > 0) { layer(out + LEDGE.out, top - LEDGE.height, top, 'cap'); faceTop = top - LEDGE.height; }
    layer(out, tierBottom, faceTop, 'tier');
    fins(out, tierBottom, faceTop);
    top = tierBottom;
  });
  if (recess) {
    // Close the basin slab in facade stone, on the same exterior plane as the glass above it.
    const glassFace = GLASS_THICKNESS / 2;
    const slab = { y0: recess.liningBaseY, y1: recess.floorY, kind: /** @type {const} */ ('cap') };
    for (const { x0, z0, x1, z1 } of recess.openings) {
      if (x1 === roof.x1) boxes.push({ ...slab, x0: x1, x1: x1 + glassFace, z0, z1 });
      if (z1 === roof.z1) boxes.push({ ...slab, x0, x1: x1 === roof.x1 ? x1 + glassFace : x1, z0: z1, z1: z1 + glassFace });
    }
  }
  return boxes;
}

const TOWER_VERTEX = /* glsl */ `
attribute float aStone;
varying vec3 vWorld, vNormal; varying float vStone;
void main() {
  vStone = aStone; vNormal = normal;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const TOWER_FRAGMENT = /* glsl */ `
uniform float time, night, deckTop, liftOn; uniform vec2 artSize; uniform vec3 skyLift;
uniform vec3 tint, cStone, cSpandrel, cFrame, cGlass, cGlassSky, cLedge, cLit, cLitCool, cHaze;
varying vec3 vWorld, vNormal; varying float vStone;
const float FLOOR = ${FLOOR.toFixed(2)}, BAY = 1.6, MULLION = 0.2, SPANDREL = 1.0;
const float FOG_FROM = ${(CAP.height + FLOOR).toFixed(2)}, FOG_SPAN = ${FOG.span.toFixed(2)}, FOG_BANDS = ${FOG.bands.toFixed(1)}, FOG_MAX = ${FOG.max.toFixed(2)};
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
void main() {
  vec3 n = normalize(vNormal);
  float depth = deckTop - vWorld.y;
  // The light from above and the south-west: tops brightest, the south face lit, the west a step darker.
  float shade = n.y > 0.5 ? 1.1 : n.z > 0.5 ? 1.0 : n.x < -0.5 ? 0.84 : 0.7;
  vec3 c, glow = vec3(0.0);
  if (n.y > 0.5) c = vStone > 0.5 ? cStone : cLedge;
  else if (vStone > 0.5) c = mod(depth, 0.5) < 0.1 && depth > 1.0 ? cSpandrel : cStone; // fins and ledges: stone with coursing
  else {
    float along = abs(n.z) > 0.5 ? vWorld.x : vWorld.z;
    float inFloor = mod(depth - 1.0, FLOOR), inBay = mod(along, BAY);
    vec2 cell = vec2(floor(along / BAY), floor((depth - 1.0) / FLOOR));
    if (inFloor < SPANDREL) c = cSpandrel;
    else if (inBay < MULLION) c = cFrame;
    else if (inFloor < SPANDREL + 0.3) c = cFrame * 0.75; // the slab's shadow in the recessed glass
    else {
      c = fract((along + depth * 0.9) / 11.0) < 0.16 ? cGlassSky : cGlass; // the sky caught in the glass, in diagonal bands
      float lit = hash(cell);
      if (lit > 0.62) glow = (lit > 0.93 ? cLitCool : lit > 0.8 ? cLit * 0.7 : cLit) * night; // a third of the offices still lit, a few screens
    }
  }
  c *= shade * tint;
  // Aerial perspective: from the haze line down, the facade fades floor by floor into the sky's haze, in flat bands.
  float fog = floor(clamp((depth - FOG_FROM) / FOG_SPAN, 0.0, 1.0) * FOG_BANDS + 0.999) / FOG_BANDS;
  c = mix(c + glow * (1.0 - 0.6 * fog), cHaze * tint, fog * FOG_MAX);
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
  // The outline pass lifts what it sees as sky by this screen gradient (outline.js); the uninked part takes it back.
  gl_FragColor.rgb -= liftOn * skyLift * mix(0.38, -0.20, smoothstep(0.0, 1.0, gl_FragCoord.y / artSize.y));
}`;

const colour = (hex) => ({ value: new THREE.Color(hex) });

/**
 * The tower as two meshes sharing one material: the part above the haze line, which takes the ink outline, and
 * the hazed part below, which clouds pass in front of (the outline pass draws no clouds, so ink there would show through).
 * @param {{ kind: 'cap' | 'tier' | 'fin', faces: ReturnType<typeof import('../scene/box-faces.js').exposedBoxFaces>[number] }[]} pieces
 * @param {Record<string, { value: any }>} common the roof's shared sky uniforms (time, night, tint)
 * @param {number} deckTop
 * @returns {{ inked: THREE.Mesh, plain: THREE.Mesh }}
 */
export function buildTower(pieces, common, deckTop) {
  const inkFrom = hazeLine(deckTop);
  const skyLift = { value: new THREE.Color() }, artSize = { value: new THREE.Vector2(1, 1) };
  const material = (isLifted) => new THREE.ShaderMaterial({
    uniforms: {
      time: common.time, night: common.night, tint: common.tint, skyLift, artSize, liftOn: { value: isLifted ? 1 : 0 },
      deckTop: { value: deckTop },
      cStone: colour('#d9d4c7'), cSpandrel: colour('#b9b6ae'), cFrame: colour('#3a4656'), cGlass: colour('#56809f'), cGlassSky: colour('#8fb4cf'),
      cLedge: colour('#8f979c'), cLit: colour('#ffd27f'), cLitCool: colour('#bfe3ff'), cHaze: colour(TOWER_HAZE)
    },
    vertexShader: TOWER_VERTEX,
    fragmentShader: TOWER_FRAGMENT
  });
  const mesh = (boxes, name, isLifted) => {
    const geometry = mergeGeometries(boxes.map(({ kind, faces }) => {
      const box = boxFaceGeometry(faces);
      box.deleteAttribute('uv');
      box.setAttribute('aStone', new THREE.Float32BufferAttribute(new Array(box.attributes.position.count).fill(kind === 'tier' ? 0 : 1), 1));
      return box;
    }));
    const result = new THREE.Mesh(geometry, material(isLifted));
    result.name = name;
    result.frustumCulled = false;
    return result;
  };
  // Split at the ink line without generating horizontal faces through the facade.
  const split = (isAbove) => pieces.map(({ kind, faces }) => ({ kind, faces: faces.flatMap(face => {
    if (face.axis === 'y') return (face.plane >= inkFrom) === isAbove ? [face] : [];
    const z0 = isAbove ? Math.max(face.z0, inkFrom) : face.z0;
    const z1 = isAbove ? face.z1 : Math.min(face.z1, inkFrom);
    return z1 > z0 ? [{ ...face, z0, z1 }] : [];
  }) })).filter(piece => piece.faces.length);
  const above = split(true), below = split(false);
  const plain = mesh(below, 'roof-tower-deep', true);
  plain.onBeforeRender = (renderer, scene) => {
    const target = renderer.getRenderTarget();
    if (target) artSize.value.set(target.width, target.height);
    if (scene.background instanceof THREE.Color) skyLift.value.copy(scene.background); else skyLift.value.setRGB(0, 0, 0);
  };
  return { inked: mesh(above, 'roof-tower', false), plain };
}
