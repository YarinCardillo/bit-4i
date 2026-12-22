// The sky under the roof: layers of banded clouds at real heights round the tower, and the city far
// below that shows through their gaps. After t3ssel8r's cloud shader (flat bands, never a gradient)
// and his parallax clip: the deeper a layer, the less it follows the camera when it pans, and haze
// ties the depths together. By day the city is light roofs, streets and haze; at night scattered warm
// windows deep under a dark blue haze.
import * as THREE from 'three';
import { skyShader } from './roof-sky.js';
import { TOWER_OUT } from './roof-tower.js';

// The shared part of the cloud and city shaders: the art pixel a fragment falls in, with a layer's parallax.
const LAYER_PIXEL = /* glsl */ `
uniform float parallax;
// The art pixel under the fragment, shifted by a whole number of pixels for the layer's parallax (a fractional shift would shimmer as the camera snaps).
vec2 layerPixel() {
  vec2 here = floor(vec2(dot(vWorld, camRight), dot(vWorld, camUp)) * density);
  return here - floor(parallax * vec2(dot(cameraPosition, camRight), dot(cameraPosition, camUp)) * density);
}
float fbm(vec2 p) { return 0.72 * vnoise(p) + 0.28 * vnoise(p * 2.03 + 7.3); } // two octaves: large soft shapes, few holes
// An ordered (Bayer 4x4) threshold in 0..1 per art pixel, for dithered steps between flat bands.
float bayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
`;

const CLOUD_LAYER = /* glsl */ `
uniform vec3 cWhite, cLight, cShade, cUnderglow;
uniform float cover, scale, drift, seed;
${LAYER_PIXEL}
const vec2 BANK = vec2(0.3, 1.0); // shapes stretched along the screen's x into long banks
const float DITHER_PIXELS = 1.5; // how wide the dithered step between two bands is, in art pixels
// The drift runs every frame but moves the shapes only by whole art pixels, so they glide one pixel at a time.
float cloudAt(vec2 pixel, float t) {
  float shift = floor(t * drift * density * scale / BANK.x);
  return fbm((pixel + vec2(shift, 0.0)) * BANK / (density * scale) + vec2(0.0, seed));
}
void main() {
  vec2 pixel = layerPixel();
  float t = time;
  // The noise changes about 1 / (density * scale) per art pixel: an offset of this size dithers each step over a pixel or two.
  float cell = max(1.0, floor(density * 0.08)); // a dither cell is one render pixel at desktop zooms, a few on fine (phone) targets
  float dither = (bayer4(floor(pixel / cell)) - 0.5) * DITHER_PIXELS * cell / (density * scale);
  float n = cloudAt(pixel, t) + dither;
  if (n < cover) discard;
  // Lit from above: the band along a cloud's lower edge is in shade, a thin rim is light, the body white.
  float below = cloudAt(pixel - vec2(0.0, 0.2 * density * scale), t) + dither;
  vec3 c = below < cover ? cShade : n < cover + 0.05 ? cLight : cWhite;
  c *= tint;
  if (below < cover) c += cUnderglow * night; // the lit city warms the clouds' undersides at night
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

// The bank that takes the facade in, so the screen edge cuts cloud and never bare building. Unlike the flat sheets
// it has relief: a grid raised into round puffs, so its edge against the facade is billowed, not a ruled line.
const PUFF = /* glsl */ `
const float CELL = 5.0, HEIGHT = 3.2, SPEED = 0.6; // metres between puffs, the tallest one, and drift in m/s
uniform float time, density; uniform vec3 camRight;
// The tallest of the domes around p: one per cell, jittered, of its own radius.
float puff(vec2 p) {
  vec2 cell = floor(p / CELL);
  float h = 0.0;
  for (int x = -1; x <= 1; x++) for (int y = -1; y <= 1; y++) {
    vec2 c = cell + vec2(x, y);
    vec2 from = p - (c + vec2(hash(c), hash(c + 17.3))) * CELL;
    float r = CELL * (0.55 + 0.45 * hash(c + 5.1));
    h = max(h, sqrt(max(0.0, r * r - dot(from, from))));
  }
  return h * HEIGHT / CELL;
}
// Moves along the screen's x like the sheets, by whole art pixels.
vec2 drifted(vec2 p) { return p - normalize(camRight.xz) * floor(time * SPEED * density) / density; }
`;
const BANK_VERTEX = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
${PUFF}
varying vec2 vUv; varying vec3 vWorld;
void main() {
  vUv = uv; vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  vWorld.y += puff(drifted(vWorld.xz));
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;
const BANK_THINNING = [30, 70]; // metres from the tower; the screen's lower edge at the drag limit is about 30 m out
const BANK = /* glsl */ `
const float BEHIND = 4.0; // how much sooner the bank ends behind the tower
uniform vec3 cWhite, cLight, cShade, cUnderglow;
uniform vec4 footprint; // the tower seen from above: centre x, centre z, half width, half depth
${PUFF.replace('uniform float time, density; uniform vec3 camRight;', '')}
${LAYER_PIXEL}
void main() {
  vec2 p = drifted(vWorld.xz);
  float h = puff(p);
  float dither = bayer4(layerPixel()) - 0.5;
  // Solid on the camera's sides (west and south); further out only the taller puffs are left, then none, and the city
  // shows. No view ray reaches a wall from the north or east, so there it breaks up close to the tower.
  vec2 from = vWorld.xz - footprint.xy;
  vec2 past = max(abs(from) - footprint.zw, 0.0);
  float away = length(past * vec2(from.x > 0.0 ? BEHIND : 1.0, from.y < 0.0 ? BEHIND : 1.0));
  if (h < mix(-1.0, HEIGHT + 0.5, smoothstep(${BANK_THINNING[0].toFixed(1)}, ${BANK_THINNING[1].toFixed(1)}, away)) + 0.2 * dither) discard;
  // Lit from above: the side of a puff that falls towards the screen's bottom is in shade, in flat dithered bands.
  float fall = h - puff(p - normalize(camUp.xz) * 0.8) + 0.3 * dither;
  vec3 c = fall > 0.45 ? cShade : fall > 0.2 ? cLight : cWhite;
  c = c * tint + (fall > 0.45 ? cUnderglow * night : vec3(0.0));
  gl_FragColor = vec4(c, 1.0);
  #include <colorspace_fragment>
}`;

const CITY = /* glsl */ `
uniform vec3 cRoofA, cRoofB, cRoofC, cPark, cWall, cStreet, cHaze, cNightHaze, cLit, cLamp;
const float SCALE = 1.2, BLOCK = 14.0, AVENUE = 1.4, ALLEY = 0.5;
uniform float parallax;
float cut(float seed) { return 0.3 + 0.4 * hash(vec2(seed, 9.1)); }
void main() {
  // On the ground plane, so the streets run along the map's axes like the office above. The parallax shift is a whole
  // number of art pixels: a ground step of one pixel right is camRight, of one pixel up the ground direction under camUp.
  vec3 ahead = normalize(vec3(camUp.x, 0.0, camUp.z));
  vec2 shift = floor(parallax * vec2(dot(cameraPosition, camRight), dot(cameraPosition, camUp)) * density) / density;
  vec2 at = (vWorld.xz - (camRight * shift.x + ahead / dot(ahead, camUp) * shift.y).xz) * SCALE;
  vec2 block = floor(at / BLOCK), inBlock = mod(at, BLOCK);
  bool avenue = inBlock.x < AVENUE || inBlock.y < AVENUE;
  // Each block splits into lots at uneven cuts, with alleys between them.
  vec2 lotUv = (inBlock - AVENUE) / (BLOCK - AVENUE);
  vec2 cuts = vec2(cut(block.x * 3.1 + block.y), cut(block.y * 5.7 - block.x));
  if (hash(block + 0.5) > 0.7) cuts.x = 2.0; // some blocks are one long lot
  vec2 side = step(cuts, lotUv);
  vec2 lot = block * 2.0 + side;
  vec2 from = mix(vec2(0.0), cuts, side), to = mix(cuts, vec2(1.0), side);
  vec2 inLot = (lotUv - from) * (BLOCK - AVENUE), lotSize = (to - from) * (BLOCK - AVENUE);
  bool alley = inLot.x < ALLEY || inLot.y < ALLEY;
  float h = hash(lot);
  float height = 0.6 + 1.6 * hash(lot + 3.3); // how much wall shows to the south and west
  bool wall = !alley && (inLot.y > lotSize.y - height || inLot.x < ALLEY + 0.5 * height);
  vec3 roof = h > 0.86 ? cPark : h > 0.55 ? cRoofA : h > 0.25 ? cRoofB : cRoofC;
  vec3 byDay = avenue || alley ? cStreet : wall ? cWall : roof;
  // At night the blocks sink under one dark blue haze and only scattered warm windows show through it.
  vec3 c = mix(mix(byDay, cHaze, 0.5) * tint, cNightHaze, night);
  vec2 pixel = floor(at * 3.0);
  vec3 light = vec3(0.0);
  if (wall && hash(lot + 7.0) > 0.5 && hash(pixel) > 0.9) light = cLit * 0.6; // not every building is awake
  if (avenue && hash(pixel + 2.0) > 0.985) light = cLamp * 0.45;
  gl_FragColor = vec4(c + light * night, 1.0);
  #include <colorspace_fragment>
}`;

const colour = (hex) => ({ value: new THREE.Color(hex) });

/** The city by day: light roofs, a few parks, the walls that show, streets between them, haze over all. */
export const CITY_BY_DAY = { roofs: ['#ddd6c8', '#c6cfd8', '#b8b0a4'], park: '#9fb59a', wall: '#9aa3ae', street: '#aab3bd', haze: '#dfe8f1' };

// Each layer from the top: its height over the main cloud level (under the tower's haze line, see hazeLine), the
// noise level under which it is clear sky (higher: fewer clouds), the size of its shapes, its parallax and three close
// grey-blue values (body, rim, underside). Aerial perspective: the nearest layer a touch darker, the deeper ones lighter and bluer.
const LAYERS = [
  { rise: 3, cover: 0.6, scale: 8, drift: 0.07, seed: 3, parallax: 0, palette: ['#d9e0e7', '#cbd4dd', '#b6c2cf'] },
  { rise: 0, cover: 0.5, scale: 12, drift: 0.035, seed: 0, parallax: 0.12, palette: ['#eef1f4', '#e0e6ec', '#c8d2dd'] },
  { rise: -14, cover: 0.56, scale: 16, drift: 0.02, seed: 11, parallax: 0.3, palette: ['#e3ebf4', '#d9e3ee', '#cbd7e5'] }
];
const BANK_RISE = 3.1; // the puffs' floor over the main sea: above the nearest sheet, their tops under the tower's haze line
const CITY_DEPTH = 34; // metres under the main cloud level
const CITY_PARALLAX = 0.5;
const SIZE = 420;

/**
 * The cloud layers, the bank round the tower and the city, as meshes ready for the roof's group.
 * @param {Record<string, { value: any }>} common the roof's shared sky uniforms
 * @param {{ x0: number, z0: number, x1: number, z1: number }} roof the deck's edge
 * @param {number} cloudY the main cloud level
 * @param {{ x: number, y: number, z: number }} viewFrom the direction toward the camera
 * @returns {{ meshes: THREE.Mesh[], cityY: number }}
 */
export function buildCloudsAndCity(common, roof, cloudY, viewFrom) {
  const centre = { x: (roof.x0 + roof.x1) / 2, z: (roof.z0 + roof.z1) / 2 };
  const plane = () => new THREE.PlaneGeometry(SIZE, SIZE).rotateX(-Math.PI / 2);
  // A deeper plane is seen further from the camera: centre it where the view through the roof's centre meets it.
  const under = (mesh, y) => {
    const reach = (cloudY - y) / viewFrom.y;
    mesh.position.set(centre.x - viewFrom.x * reach, y, centre.z - viewFrom.z * reach);
    return mesh;
  };
  const meshes = LAYERS.map(({ rise, cover, scale, drift, seed, parallax, palette: [white, light, shade] }) => under(new THREE.Mesh(plane(), skyShader(common, {
    cWhite: colour(white), cLight: colour(light), cShade: colour(shade), cUnderglow: colour('#1e160f'),
    cover: { value: cover }, scale: { value: scale }, drift: { value: drift }, seed: { value: seed }, parallax: { value: parallax }
  }, CLOUD_LAYER)), cloudY + rise));
  const footprint = new THREE.Vector4(centre.x, centre.z, (roof.x1 - roof.x0) / 2 + TOWER_OUT, (roof.z1 - roof.z0) / 2 + TOWER_OUT);
  const width = 2 * (footprint.z + BANK_THINNING[1]), depth = 2 * (footprint.w + BANK_THINNING[1]);
  const bank = new THREE.Mesh(new THREE.PlaneGeometry(width, depth, Math.ceil(width), Math.ceil(depth)).rotateX(-Math.PI / 2), skyShader(common, {
    cWhite: colour('#eef1f4'), cLight: colour('#e0e6ec'), cShade: colour('#c8d2dd'), cUnderglow: colour('#1e160f'),
    footprint: { value: footprint }, parallax: { value: 0 } // no parallax: it touches the facade
  }, BANK, BANK_VERTEX));
  bank.name = 'cloud-bank';
  bank.position.set(centre.x, cloudY + BANK_RISE, centre.z);
  meshes.push(bank);
  const cityY = cloudY - CITY_DEPTH;
  meshes.push(under(new THREE.Mesh(plane(), skyShader(common, {
    cRoofA: colour(CITY_BY_DAY.roofs[0]), cRoofB: colour(CITY_BY_DAY.roofs[1]), cRoofC: colour(CITY_BY_DAY.roofs[2]), cPark: colour(CITY_BY_DAY.park),
    cWall: colour(CITY_BY_DAY.wall), cStreet: colour(CITY_BY_DAY.street), cHaze: colour(CITY_BY_DAY.haze), cNightHaze: colour('#1c2440'),
    cLit: colour('#ffc977'), cLamp: colour('#ffb85c'), parallax: { value: CITY_PARALLAX }
  }, CITY)), cityY));
  for (const mesh of meshes) mesh.frustumCulled = false;
  return { meshes, cityY };
}
