import * as THREE from 'three';
import { CEILING_HEIGHT } from '../shared/light-points.js';
import { MAX_ROOM_LEVELS } from '../shared/room-occupancy.js';
import { isRoomBarrier } from '../shared/room-regions.js';
import { NIGHT_GRADE } from '../viewer/grade.js';
import { buildLightGrid, MAX_LIGHTS_PER_CELL } from './local-light-grid.js';
import { CEILING_FADE_MINUTES, ceilingFlicker, officeLightLayout, ROOM_FLOOR_MARGIN } from './office-light-layout.js';
import { DITHER_WIDTH, LAMP_LEVELS, LAMP_SHAPE, CEILING_COLOUR, CEILING_ENERGY, CEILING_REACH, CEILING_SIDE_SHARE } from './light-profile.js';
import { addWorldPosition } from './toon.js';

const TEXTURE_WIDTH = 256;
const INITIAL_TEXTURE_HEIGHT = 128;
const MAX_HALF_INTEGER = 2048;
const MAX_HALF_VALUE = 65504;
const TEXELS_PER_LIGHT = 3;
const LIGHT_LEVELS = 6;

export const LIGHT_GAIN = { lamp: 0, screen: 1, lantern: 2, garland: 3, fire: 4, fountain: 5, shrine: 6, tree: 7, desk: 8, sill0: 9, sill1: 10, sill2: 11, ceiling: 12, pool: 13, firefly: 14 };
export const FIREFLY_LIGHT_RADIUS = 0.95;
const GAIN_CHANNELS = Object.keys(LIGHT_GAIN).length;

/** Which room a point in the world is in. The light shader and the TV pictures' room pass (tv-office.js) both use it, so they agree. */
export const ROOM_AT_GLSL = /* glsl */ `
uniform highp sampler2D localRooms;
uniform vec4 localRoomBounds;
int roomAt(vec3 world) {
  vec2 roomUv = (world.xz - localRoomBounds.xy) * localRoomBounds.zw;
  if (any(lessThan(roomUv, vec2(0.0))) || any(greaterThanEqual(roomUv, vec2(textureSize(localRooms, 0))))) return 0;
  vec2 room = texelFetch(localRooms, ivec2(roomUv), 0).rg;
  return world.y >= room.y - ${ROOM_FLOOR_MARGIN} && world.y < room.y + ${CEILING_HEIGHT} ? int(room.x) : 0;
}
`;

const FRAGMENT = /* glsl */ `
uniform highp sampler2D localGrid;
uniform highp sampler2D fireflyPositions;
uniform vec4 localBounds;
uniform vec2 localGridShape;
uniform float localOriginY, nightTint, officeDarkMinutes, flickerRoom, flickerGain;
uniform float localGain[${GAIN_CHANNELS}];
uniform float roomLevel[${MAX_ROOM_LEVELS}];

vec4 lightTexel(int index) {
  return texelFetch(localGrid, ivec2(index % ${TEXTURE_WIDTH}, index / ${TEXTURE_WIDTH}), 0);
}

${ROOM_AT_GLSL}

float lightBayer2(vec2 px) {
  px = floor(px);
  return fract(px.x / 2.0 + px.y * px.y * 0.75);
}

vec2 lightPixel(vec2 viewPosition) {
  // Resolve the Bayer pattern on the art-pixel grid, with its origin fixed in the scene.
  vec2 texelSize = vec2(dFdx(viewPosition.x), dFdy(viewPosition.y));
  vec2 cameraOrigin = (mat3(viewMatrix) * cameraPosition).xy;
  return floor(gl_FragCoord.xy + round(cameraOrigin / texelSize));
}

// Tone steps are solid; only a narrow band around each step edge is dithered, by an 8x8 ordered pattern.
float lightStep(float level, float threshold) {
  float tone = floor(level);
  float within = clamp((level - tone - ${(0.5 - DITHER_WIDTH / 2).toFixed(3)}) / ${DITHER_WIDTH.toFixed(3)}, 0.0, 1.0);
  return tone + step(threshold, within);
}

vec3 sampleLocalLights(vec3 world, vec3 normalWorld, vec2 pixel, bool poolOnly, out float fixture, out vec3 ceiling) {
  fixture = 0.0;
  ceiling = vec3(0.0);
  vec2 slot = (world.xz - localBounds.xy) * localBounds.zw;
  if (any(lessThan(slot, vec2(0.0))) || any(greaterThanEqual(slot, localGridShape))) return vec3(0.0);
  ivec2 cell = ivec2(slot);
  vec3 header = lightTexel(cell.y * int(localGridShape.x) + cell.x).xyz;
  int count = int(header.z);
  if (count == 0) return vec3(0.0);
  int offset = int(header.x) + ${TEXTURE_WIDTH} * int(header.y);
  int room = poolOnly ? 0 : roomAt(world);
  float level = room < ${MAX_ROOM_LEVELS} ? roomLevel[room] : 1.0;
  vec3 relative = vec3(fract(slot.x) / localBounds.z, world.y - localOriginY, fract(slot.y) / localBounds.w);
  float threshold = lightBayer2(pixel * 0.25) * 0.0625 + lightBayer2(pixel * 0.5) * 0.25 + lightBayer2(pixel) + 1.0 / 64.0;
  vec3 sum = vec3(0.0);
  for (int i = 0; i < ${MAX_LIGHTS_PER_CELL}; i++) {
    if (i >= count) break;
    int start = offset + ${TEXELS_PER_LIGHT} * i;
    vec4 colour = lightTexel(start + 1);
    int tag = int(colour.a);
    if (tag / ${GAIN_CHANNELS} != room) continue;
    int channel = tag % ${GAIN_CHANNELS};
    if (poolOnly && channel != ${LIGHT_GAIN.pool}) continue;
    float gain = localGain[channel];
    if (channel == ${LIGHT_GAIN.desk} || channel == ${LIGHT_GAIN.screen}) gain *= level;
    if (channel == ${LIGHT_GAIN.ceiling}) {
      if (room == 0) continue;
      float delay = lightTexel(start + 2).w;
      gain = smoothstep(delay, delay + ${CEILING_FADE_MINUTES.toFixed(1)}, officeDarkMinutes) * level;
      if (room == int(flickerRoom)) gain *= flickerGain;
      // Even white light over the whole room, no pool and no shadow: only the way a surface faces changes its tone.
      ceiling = max(ceiling, colour.rgb * (gain * mix(${CEILING_SIDE_SHARE.toFixed(2)}, 1.0, max(normalWorld.y, 0.0))));
      continue;
    }
    if (gain <= 0.0) continue;
    if (channel == ${LIGHT_GAIN.firefly}) {
      int index = int(lightTexel(start + 2).w);
      vec4 fly = texelFetch(fireflyPositions, ivec2(index, 0), 0);
      if (fly.w <= 0.0) continue;
      vec3 ray = fly.xyz - world;
      float reach = length(ray);
      float falloff = max(0.0, 1.0 - reach / ${FIREFLY_LIGHT_RADIUS});
      float incidence = max(0.12, dot(normalWorld, ray) / max(reach, 0.001));
      sum += colour.rgb * (fly.w * falloff * falloff * incidence);
      continue;
    }
    vec4 source = lightTexel(start);
    vec3 delta = source.xyz - relative;
    if (channel == ${LIGHT_GAIN.pool}) {
      vec3 ray = -delta;
      if (poolOnly) {
        vec3 direction = lightTexel(start + 2).xyz;
        // A lamp on the basin floor (aimed up) is round; the wall spotlights are long, tapering beams.
        bool isFloorLamp = direction.y > 0.5;
        float forward = dot(ray, direction);
        float lateral = length(ray.xz - direction.xz * forward);
        float taper = mix(3.9, 1.8, smoothstep(1.0, 6.0, forward));
        float reach = isFloorLamp ? length(ray) : length(vec3(forward, lateral * taper, ray.y));
        float falloff = max(0.0, 1.0 - reach / source.w);
        float levels = 4.0 * falloff;
        float transition = smoothstep(0.25, 0.75, fract(levels) + (threshold - 0.5) * 0.16);
        float band = (floor(levels) + transition) * 0.25;
        sum += colour.rgb * (gain * band * band * (isFloorLamp ? 1.0 : smoothstep(-0.3, 0.55, forward)));
        fixture = max(fixture, gain * (1.0 - smoothstep(0.07, 0.13, length(ray))));
      } else {
        // Keep the escaped light near deck height and weaker than the submerged beams.
        float height = smoothstep(0.42, 0.58, ray.y) * (1.0 - smoothstep(0.78, 1.45, ray.y));
        float spill = max(0.0, 1.0 - length(ray) / 2.5);
        sum += colour.rgb * (gain * 0.075 * height * spill * spill);
      }
      continue;
    }
    if (channel == ${LIGHT_GAIN.garland}) {
      vec3 halfSpan = lightTexel(start + 2).xyz;
      delta -= halfSpan * clamp(dot(delta, halfSpan) / max(dot(halfSpan, halfSpan), 0.001), -1.0, 1.0);
    }
    float distanceToLight = length(delta);
    float facing = dot(normalWorld, delta) / max(distanceToLight, 0.001);
    float incidence = max(0.12, 0.38 + 0.62 * facing);
    float reach = channel == ${LIGHT_GAIN.garland}
      ? length(delta * vec3(2.15, 0.65, 2.15)) : distanceToLight;
    float falloff = max(0.0, 1.0 - reach / source.w);
    // Street lamps and lanterns pool softly: a long tail, a gentle centre, the same ordered dither.
    bool isSoft = channel == ${LIGHT_GAIN.lamp} || channel == ${LIGHT_GAIN.lantern};
    float levels = isSoft ? ${LAMP_LEVELS.toFixed(1)} : ${LIGHT_LEVELS}.0;
    float band = lightStep(levels * (isSoft ? pow(falloff, ${LAMP_SHAPE.toFixed(2)}) : falloff), threshold) / levels;
    // A row of bulbs has a gentler falloff than a single emitter.
    float profile = channel == ${LIGHT_GAIN.garland} ? mix(0.65, 1.0, band) : band;
    if (channel == ${LIGHT_GAIN.desk}) {
      // The shade points down at the desktop. Nearby partitions are outside its beam.
      float downward = delta.y / max(distanceToLight, 0.001);
      incidence = max(normalWorld.y, 0.0) * smoothstep(0.55, 0.85, downward);
      profile = 1.0;
    }
    vec3 rgb = colour.rgb;
    if (channel == ${LIGHT_GAIN.fire}) {
      // Ease toward neutral light around the hot centre while retaining the fire's luminance.
      rgb = mix(rgb, vec3(luminance(rgb)), 0.78 * smoothstep(0.35, 0.85, falloff));
    }
    sum += rgb * (gain * (isSoft ? band : band * band * profile) * incidence);
  }
  return sum;
}

vec3 localDiffuse(vec3 world, vec3 viewNormal, vec2 viewPosition, out vec3 ceiling) {
  float fixture;
  return sampleLocalLights(world, inverseTransformDirection(viewNormal, viewMatrix), lightPixel(viewPosition), false, fixture, ceiling);
}

vec3 poolLight(vec3 world, float pixelsPerMetre, out float fixture) {
  // Pool receivers share the orthographic art density, including glass samples offset into the water.
  vec2 cameraOrigin = (mat3(viewMatrix) * cameraPosition).xy;
  vec2 pixel = floor(gl_FragCoord.xy + round(cameraOrigin * pixelsPerMetre));
  vec3 ceiling;
  return sampleLocalLights(world, vec3(0.0), pixel, true, fixture, ceiling);
}

vec3 litSurface(vec3 base, vec3 albedo, vec3 light, vec3 ceiling) {
  light += ceiling;
  float energy = max(light.r, max(light.g, light.b));
  if (energy <= 0.0) return base;
  vec3 grade = ${NIGHT_GRADE};
  // Replace the blue ambient chroma in proportion to the light, retaining surface value and texture.
  float ceilingShare = luminance(ceiling) / max(luminance(light), 0.001);
  float surfaceHue = mix(0.36, 0.85, ceilingShare); // white light shows every colour as it is
  #ifdef VERTEX_EMISSION
  // Keep the figures' palette visible when the ceiling light would wash it out at night.
  surfaceHue = mix(surfaceHue, 0.65, nightTint);
  #endif
  vec3 hue = (light / energy) * mix(vec3(1.0), albedo / max(max(albedo.r, max(albedo.g, albedo.b)), 0.001), surfaceHue);
  float baseValue = luminance(base * grade);
  // Under the even ceiling light dark things stay dark; a pool lifts them more.
  float exposure = luminance(light) * mix(mix(0.45, 0.15, ceilingShare), mix(0.95, 1.2, ceilingShare), luminance(albedo));
  float value = baseValue + (1.0 - min(1.0, baseValue)) * (1.0 - exp2(-exposure * 2.0));
  vec3 lit = hue * (value / max(luminance(hue), 0.001)) / grade;
  return mix(base, lit, 1.0 - exp2(-energy * 8.0));
}
`;

const linearColour = new THREE.Color();

/** Describe one emitter in world metres with linear RGB energy. */
export function localSource(at, radius, colour, energy, channel, halfSpan = undefined) {
  return { at, radius, rgb: linearColour.set(colour).multiplyScalar(energy).toArray(), channel, halfSpan };
}

/** Owns the lights, grid texture and clock gains for a single default-look viewer. */
export function createLocalLights(nightTint = { value: 0 }, fireflyPositions = null) {
  const localGain = { value: new Float32Array(GAIN_CHANNELS) };
  const roomLevel = { value: new Float32Array(MAX_ROOM_LEVELS).fill(1) };
  const localGrid = { value: null };
  const localRooms = { value: null };
  const localRoomBounds = { value: new THREE.Vector4() };
  const localBounds = { value: new THREE.Vector4() };
  const localGridShape = { value: new THREE.Vector2() };
  const localOriginY = { value: 0 };
  const officeDarkMinutes = { value: 0 };
  const flickerRoom = { value: 0 }, flickerGain = { value: 1 };
  const uniforms = { localGrid, localRooms, localBounds, localRoomBounds, localGridShape, localOriginY, localGain, roomLevel, nightTint, officeDarkMinutes,
    flickerRoom, flickerGain,
    fireflyPositions: { value: fireflyPositions } };
  let roomLayout;
  let roomSignature;
  let ceilingSources = [];

  function updateRooms(map, floors) {
    const blocks = map.zones.flatMap(zone => zone.blocks.filter(block => block.kind === 'desk' || isRoomBarrier(block)));
    const signature = JSON.stringify([floors, blocks]);
    if (signature === roomSignature) return ceilingSources;
    roomLayout = officeLightLayout({ zones: [{ blocks }] }, floors);
    const { data, width, height, x, z, cell, fills } = roomLayout;
    if (localRooms.value?.image.width === width && localRooms.value.image.height === height) localRooms.value.image.data = data;
    else {
      localRooms.value?.dispose();
      localRooms.value = new THREE.DataTexture(data, width, height, THREE.RGFormat, THREE.FloatType);
    }
    localRooms.value.needsUpdate = true;
    localRoomBounds.value.set(x, z, 1 / cell, 1 / cell);
    ceilingSources = fills.map(({ at, halfSpan, room }) =>
      ({ ...localSource(at, CEILING_REACH, CEILING_COLOUR, CEILING_ENERGY, LIGHT_GAIN.ceiling, halfSpan), roomId: room }));
    roomSignature = signature;
    return ceilingSources;
  }

  function rebuild(sources) {
    const activeSources = sources.map(source => {
      const [x, y, z] = source.at;
      // A ceiling light names its room; every other source belongs to the room it hangs in.
      const room = source.roomId ?? roomLayout?.roomAt(x, y, z) ?? 0;
      return { ...source, tag: source.channel + GAIN_CHANNELS * room, room: source.roomId ? roomLayout.rooms[room - 1] : undefined };
    });
    const grid = buildLightGrid(activeSources);
    const end = grid.cells.length + TEXELS_PER_LIGHT * grid.cells.reduce((count, cell) => count + cell.length, 0);
    const height = Math.max(INITIAL_TEXTURE_HEIGHT, Math.ceil(end / TEXTURE_WIDTH));
    const originY = Math.min(...activeSources.map(source => source.at[1]), Infinity);
    localOriginY.value = Number.isFinite(originY) ? originY : 0;
    const isHalf = activeSources.every(source => source.tag <= MAX_HALF_INTEGER
      && Math.max(source.radius + Math.max(grid.dx, grid.dz, ...(source.halfSpan ?? []).map(Math.abs)),
        source.at[1] - originY, ...source.rgb) <= MAX_HALF_VALUE);
    const data = isHalf ? new Uint16Array(TEXTURE_WIDTH * height * 4) : new Float32Array(TEXTURE_WIDTH * height * 4);
    const encode = isHalf ? THREE.DataUtils.toHalfFloat : n => n;
    let offset = grid.cells.length;
    grid.cells.forEach((cell, index) => {
      data.set([offset % TEXTURE_WIDTH, Math.floor(offset / TEXTURE_WIDTH), cell.length].map(encode), index * 4);
      const x = grid.x + index % grid.size * grid.dx, z = grid.z + Math.floor(index / grid.size) * grid.dz;
      for (const source of cell) {
        const [sx, sy, sz] = source.at;
        data.set([sx - x, sy - localOriginY.value, sz - z, source.radius, ...source.rgb, source.tag].map(encode), offset * 4);
        const shape = source.halfSpan ?? source.direction;
        if (shape) data.set(shape.map(encode), (offset + 2) * 4);
        if (source.room) data[(offset + 2) * 4 + 3] = encode(source.room.delay);
        if (source.motionIndex !== undefined) data[(offset + 2) * 4 + 3] = encode(source.motionIndex);
        offset += TEXELS_PER_LIGHT;
      }
    });
    const type = isHalf ? THREE.HalfFloatType : THREE.FloatType;
    if (localGrid.value?.type === type && localGrid.value.image.height === height) localGrid.value.image.data = data;
    else {
      localGrid.value?.dispose();
      localGrid.value = new THREE.DataTexture(data, TEXTURE_WIDTH, height, THREE.RGBAFormat, type);
    }
    localGrid.value.needsUpdate = true;
    localBounds.value.set(grid.x, grid.z, 1 / grid.dx, 1 / grid.dz);
    localGridShape.value.setScalar(grid.size);
    return grid.saturatedCells;
  }

  function patch(shader) {
    Object.assign(shader.uniforms, uniforms);
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\n' + FRAGMENT)
      .replace('#include <opaque_fragment>', /* glsl */ `
vec3 ceilingLight;
vec3 fixtureLight = localDiffuse(vBandWorld, normal, -vViewPosition.xy, ceilingLight);
outgoingLight = max(totalEmissiveRadiance,
  litSurface(outgoingLight, diffuseColor.rgb, fixtureLight, ceilingLight));
#include <opaque_fragment>`);
  }

  /** Now and then one lit room blinks (a dark one cannot), like a tired tube. */
  function flicker(seconds) {
    const levels = roomLevel.value;
    let lit = 0;
    for (const { roomId } of ceilingSources) if ((levels[roomId] ?? 1) > 0) lit++;
    const { index, gain } = ceilingFlicker(seconds, lit);
    flickerRoom.value = 0;
    for (let i = 0, seen = 0; i < ceilingSources.length && index >= 0; i++) {
      const { roomId } = ceilingSources[i];
      if ((levels[roomId] ?? 1) > 0 && seen++ === index) flickerRoom.value = roomId;
    }
    flickerGain.value = gain;
  }

  /** Share the same light grid with the pool's custom water and glass materials. */
  function patchPool(material) {
    Object.assign(material.uniforms, uniforms);
    material.fragmentShader = '#include <common>\n' + FRAGMENT + material.fragmentShader;
  }

  function patchLambert(shader) {
    addWorldPosition(shader);
    patch(shader);
  }

  return { patch, patchLambert, patchPool, updateRooms, flicker, rebuild, gain: localGain.value, roomLevel: roomLevel.value, roomAt: (x, y, z) => roomLayout?.roomAt(x, y, z) ?? 0,
    deskRooms: () => roomLayout?.deskRooms ?? new Set(), officeDarkMinutes, roomUniforms: { localRooms, localRoomBounds },
    textures: () => [localGrid.value, localRooms.value, fireflyPositions].filter(Boolean) };
}
