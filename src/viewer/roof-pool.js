import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LIGHT_GAIN, localSource } from '../scene/local-lights.js';
import { MAX_FLOOR_LAMPS, poolFloorLamps, poolSpotlights } from '../scene/roof-pool.js';
import { skyShader } from './roof-sky.js';
import { boxFaceGeometry } from '../scene/box-faces.js';

const TILE = 0.42;
const SPOTLIGHT_REACH = 8.0;
const SPOTLIGHT_ENERGY = 1.6;
const SPOTLIGHT_COLOUR = '#46ddff';
const FLOOR_LAMP_REACH = 3.4;
const FLOOR_LAMP_ENERGY = 1;
const FLOOR_LAMP_RADIUS = 0.08;
const OFF_BODY_ALPHA = 0.9;

/** How a basin lamp looks for a night amount (0 by day): it never disappears, by day it is only dark. */
export function floorLampLook(night) {
  return { emission: night, bodyAlpha: OFF_BODY_ALPHA + (1 - OFF_BODY_ALPHA) * night };
}
const colour = hex => ({ value: new THREE.Color(hex) });
const bounds = ({ x0, z0, x1, z1 }) => new THREE.Vector4(x0, z0, x1, z1);

const SURFACE = /* glsl */ `
uniform vec4 shore[6];
uniform float basinDepth;
uniform vec3 cShallow, cDeep, cNight, cFoam, skyReflection;

float edgeDistance(vec4 rect, vec2 p) {
  return length(p - clamp(p, rect.xy, rect.zw));
}

void main() {
  vec2 p = vWorld.xz;
  float t = floor(time * 10.0) / 10.0;
  float edge = 1e3;
  for (int i = 0; i < 4; i++) edge = min(edge, edgeDistance(shore[i], p));
  vec2 glassDistance = vec2(edgeDistance(shore[4], p), edgeDistance(shore[5], p));
  float glassEdge = min(glassDistance.x, glassDistance.y);

  // One depth for the whole surface: the steps and bench are not tinted, so the water reads as one plane.
  float depth = basinDepth;
  float absorption = pow(clamp(depth / basinDepth, 0.0, 1.0), 0.84);
  vec3 water = mix(cShallow, cDeep, absorption);
  float opacity = mix(0.26, 0.52, absorption);

  float cloud = smoothstep(0.32, 0.74, vnoise(p * vec2(0.22, 0.43)));
  water = mix(water, mix(cNight, skyReflection, 0.12 + cloud * 0.14), night);
  opacity = mix(opacity, mix(0.26, 0.52, 1.0 - exp(-depth * 1.4)), night);
  if (night > 0.0) {
    float fixture;
    water += poolLight(vWorld, density, fixture) * 0.64;
  }

  // Sample the projected width of a pixel so the foam stays crisp at every zoom.
  float edgePixel = length(vec2(dFdx(edge), dFdy(edge)));
  // Give each side a solid core and cover partial pixels at the staircase joins.
  vec2 glassPixel = fwidth(glassDistance);
  vec2 glassRim = 1.0 - smoothstep(glassPixel * 0.8, glassPixel * 1.8, glassDistance);
  float wetRim = max(glassRim.x, glassRim.y) * mix(0.84, 0.51, night);
  float foamBreak = vnoise(p * 7.0 + t * 0.37);
  float foam = (1.0 - step(edgePixel * mix(1.0, 2.0, step(0.54, foamBreak)), edge)) * 0.90;
  float highlight = max(wetRim, foam * mix(1.0, 0.32, night));
  gl_FragColor = vec4(mix(water, cFoam, highlight), max(opacity, highlight));
  #include <colorspace_fragment>
}`;

const LINING_VERTEX = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorld, vNormal;
void main() {
  vUv = uv;
  vNormal = normal;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const LINING = /* glsl */ `
uniform float tileSize, surfaceY, basinDepth;
uniform vec3 cTile, cGrout, cCaustic, cFloorNight, cLampOff, cLampOn;
uniform vec2 floorLamps[${MAX_FLOOR_LAMPS}];
varying vec3 vNormal;

void main() {
  float depth = surfaceY - vWorld.y;
  bool isFloor = vNormal.y > 0.5;
  float shade = isFloor ? 1.0 : 0.72;
  vec2 tiled = isFloor ? vWorld.xz : vec2(abs(vNormal.z) > 0.5 ? vWorld.x : vWorld.z, vWorld.y);
  vec2 tile = fract(tiled / tileSize);
  vec2 grout = min(tile, 1.0 - tile);
  float groutLine = 1.0 - step(0.029, min(grout.x, grout.y));
  vec3 bed = mix(cTile, cGrout, groutLine * 0.28) * shade;
  bed *= mix(1.16, 0.48, clamp(depth / basinDepth, 0.0, 1.0));

  // Intersecting wave fronts leave dense, hard-edged ridges on the actual tiles.
  float t = floor(time * 10.0) / 10.0;
  vec2 p = vWorld.xz + vWorld.y * vec2(0.18, 0.29);
  vec2 a = p * 8.3 + vec2(sin(p.y * 2.6 + t), sin(p.x * 3.1 - t));
  vec2 b = p * 5.4 + vec2(sin(p.y * 1.8 - t * 0.6), cos(p.x * 2.3 + t));
  float fine = abs(sin(a.x + t * 1.8) + sin(a.y - t * 1.4) + sin((a.x - a.y) * 0.78));
  float broad = abs(sin(b.x - t * 1.2) + cos(b.y + t) + sin((b.x + b.y) * 0.7));
  float patches = vnoise(p * 1.3 + t * 0.09);
  float fineLight = (1.0 - step(mix(0.17, 0.32, patches), fine)) * 0.64;
  float broadLight = (1.0 - step(0.20, broad)) * 0.34;
  float caustic = max(fineLight, broadLight);
  vec3 dayBed = mix(bed, cCaustic, caustic * mix(0.43, 0.74, shade));

  vec3 nightBed = cFloorNight * shade * (1.0 - groutLine * 0.14);
  if (night > 0.0) {
    float fixture;
    vec3 beam = poolLight(vWorld, density, fixture);
    nightBed += beam * (0.50 + 0.58 * caustic) + cCaustic * fixture * 0.68;
  }
  // Lamps are recessed flush with the floor: by day a dark lens barely different from the tile, switched off;
  // at night the light in the water shows, a glow and a pool on the floor around a tiny core.
  float lamp = 0.0, glow = 0.0;
  if (isFloor) {
    for (int i = 0; i < ${MAX_FLOOR_LAMPS}; i++) {
      float r = length(vWorld.xz - floorLamps[i]);
      lamp = max(lamp, 1.0 - step(${FLOOR_LAMP_RADIUS}, r));
      float g = 1.0 - smoothstep(${FLOOR_LAMP_RADIUS}, ${FLOOR_LAMP_RADIUS * 14}, r);
      glow = max(glow, g * g);
    }
  }
  vec3 dayLit = mix(dayBed * tint, cLampOff * tint, lamp);
  vec3 nightLit = mix(nightBed + cLampOn * glow * 0.6, cLampOn, lamp * 0.8);
  gl_FragColor = vec4(mix(dayLit, nightLit, night), 1.0);
  #include <colorspace_fragment>
}`;

/** Render the two contiguous surfaces and the solid tiled basin in two draws. */
export function createPool(pool, common, liningFaces) {
  const horizontal = ({ x0, z0, x1, z1 }) => new THREE.PlaneGeometry(x1 - x0, z1 - z0)
    .rotateX(-Math.PI / 2).translate((x0 + x1) / 2, pool.surfaceY, (z0 + z1) / 2);
  const [main, turn] = pool.water;
  const water = skyShader(common, {
    shore: { value: [...pool.shores, { ...main, z0: main.z1 }, { ...turn, x0: turn.x1, z1: main.z1 }].map(bounds) },
    basinDepth: { value: pool.surfaceY - pool.floorY },
    cShallow: colour('#5fc3e1'), cDeep: colour('#2d9dda'), cNight: colour('#174181'), cFoam: colour('#edf8ff')
  }, SURFACE);
  water.transparent = true;
  water.depthWrite = false;
  const surface = new THREE.Mesh(mergeGeometries(pool.water.map(horizontal)), water);
  surface.name = 'roof-pool';

  const floorLamps = poolFloorLamps(pool);
  const basin = skyShader(common, {
    cTile: colour('#57bde9'), cGrout: colour('#3f97c0'), cCaustic: colour('#9bdeff'),
    cFloorNight: colour('#163361'), cLampOff: colour('#1f4458'), cLampOn: colour('#e6fdff'),
    floorLamps: { value: Array.from({ length: MAX_FLOOR_LAMPS }, (_, i) => new THREE.Vector2(...(floorLamps[i] ? [floorLamps[i].at[0], floorLamps[i].at[2]] : [1e5, 1e5]))) }, tileSize: { value: TILE }, surfaceY: { value: pool.surfaceY },
    basinDepth: water.uniforms.basinDepth
  }, LINING);
  basin.vertexShader = LINING_VERTEX;
  const lining = new THREE.Mesh(boxFaceGeometry(liningFaces.flat()), basin);
  lining.name = 'roof-pool-lining';
  const sources = [
    ...poolSpotlights(pool).map(({ at, direction }) => ({
      ...localSource(at, SPOTLIGHT_REACH, SPOTLIGHT_COLOUR, SPOTLIGHT_ENERGY, LIGHT_GAIN.pool), direction
    })),
    ...floorLamps.map(({ at, direction }) => ({
      ...localSource(at, FLOOR_LAMP_REACH, SPOTLIGHT_COLOUR, FLOOR_LAMP_ENERGY, LIGHT_GAIN.pool), direction
    }))
  ];
  return { surface, lining, sources };
}
