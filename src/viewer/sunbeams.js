// Hard-edged sunbeams through the windows (t3ssel8r, fSNd and 39A0): every sunlit window sweeps
// its rectangle along the sun's direction into a slab of light in the air and a patch on the
// floor, drawn as additive quads in one instanced draw. The slab is a stack of sheets from the sill to the
// top of the window, so a figure in it brightens little by little. The dust motes are placed inside these
// volumes by day, so they show only in the light.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const WINDOW_HEIGHT = 2.15;
/** Horizontal metres a beam travels indoors at most: a low sun would otherwise cross the floor. */
export const MAX_REACH = 7;
export const MIN_ELEVATION = 8; // degrees; above this, a full-width slab supports the bands
const MIN_CLEAR = 0.3; // beams need this much clear sky (1 - cloudiness)
const FLOOR_LIFT = 0.03;
const BEAM_COLOR = new THREE.Color('#ffe6a8');
const SLAB_ALPHA = 0.14;
const PATCH_ALPHA = 0.2;
const toward = new THREE.Vector3();
/** Share of the patch's width, and of its depth, over which its edge breaks up into dither. */
export const PATCH_EDGE = 0.18;
/** Share of the slab's run, from the window, after which it starts to fade out before it reaches the floor. */
export const SLAB_FADE_FROM = 0.5;

/** How much of the floor patch is lit at (u across the window, v from the wall inwards), 0..1; the shader dithers the fraction. */
export function patchCoverage(u, v) {
  const side = THREE.MathUtils.clamp(Math.min(u, 1 - u) / PATCH_EDGE, 0, 1);
  const far = THREE.MathUtils.clamp((1 - v) / PATCH_EDGE, 0, 1);
  return side * far;
}

/** Sheets in the slab of light: a single one would cut whoever walks through it in two, dark above and bright below. */
export const SLAB_LAYERS = 8;

/** How much of the slab is left at t of the way from the window to the floor: it is spent before it touches it. */
export const slabFade = t => 1 - THREE.MathUtils.smoothstep(t, SLAB_FADE_FROM, 1);

// Nested strips soften the edge of the shaft and also carry low sunlight and moonlight.
const RAY_MIN_ELEVATION = 3;
const MOON_BELOW = -3; // degrees of sun below the horizon from which the moon's shaft shows
const MOON_STRENGTH = 0.75;
const RAY_WIDTHS = [0.7, 0.45, 0.2]; // of the window: gaps of unlit floor stay between neighbouring beams
const STRIP_GAIN = { overBase: 3.2, alone: 2.2 }; // multiples of the slab alpha
const FLOOR_STRIP_SHARE = 0.5; // the floor strips are this much of the slab strips' alpha
const RAY_PATCH_ALPHA = 0.12;
const RAY_COLOURS = { day: new THREE.Color('#fff4dc'), low: new THREE.Color('#ffb06a'), moon: new THREE.Color('#8fb4ff') };
const RAY_WARM_FROM = 14; // degrees; above it the light is near neutral, below it turns to the orange of the low sun
export const MAX_RAY_QUADS = 256;

/** Unit vector towards the sun (east +X, north -Z), or null when no beam can form. */
export function sunAxis({ sunElevation, sunAzimuth, cloudiness = 0, isRaining = false }) {
  if (sunElevation < RAY_MIN_ELEVATION || isRaining || 1 - cloudiness < MIN_CLEAR) return null;
  const azimuth = THREE.MathUtils.degToRad(sunAzimuth), elevation = THREE.MathUtils.degToRad(sunElevation);
  return new THREE.Vector3(Math.cos(elevation) * Math.sin(azimuth), Math.sin(elevation), -Math.cos(elevation) * Math.cos(azimuth));
}

/** The axis of a ray shaft: the sun down to a few degrees, the given moon axis after dark, else null. */
export function rayAxis(state, moonAxis) {
  if (state.sunElevation > MOON_BELOW) return sunAxis(state);
  return state.isRaining || 1 - (state.cloudiness ?? 0) < MIN_CLEAR ? null : moonAxis;
}

/** The shaft's colour for the sun height: warm by day, orange towards the horizon, cool under the moon. */
export function rayColour(sunElevation) {
  if (sunElevation <= MOON_BELOW) return RAY_COLOURS.moon.clone();
  return RAY_COLOURS.low.clone().lerp(RAY_COLOURS.day, THREE.MathUtils.smoothstep(sunElevation, RAY_MIN_ELEVATION, RAY_WARM_FROM));
}

/** The steps of a banded shaft: nested strips of equal alpha, widest to the thin bright core; alphas sum to 1. */
export function shaftBands() {
  return RAY_WIDTHS.map(width => ({ width, alpha: 1 / RAY_WIDTHS.length }));
}
const BANDS = shaftBands();

/**
 * Windows the sun shines through. A wall is { x, z, rotationY, length } (its centre, turn about the
 * vertical and width); isIndoor(x, z) says whether a floor point is inside the building.
 */
export function activeBeams(walls, axis, isIndoor) {
  if (!axis) return [];
  const beams = [];
  for (const wall of walls) {
    const cos = Math.cos(wall.rotationY), sin = Math.sin(wall.rotationY);
    const along = new THREE.Vector3(cos, 0, -sin), normal = new THREE.Vector3(sin, 0, cos);
    if (normal.dot(axis) < 0) normal.negate();
    if (normal.dot(axis) < 0.05) continue;
    const outside = [wall.x + normal.x, wall.z + normal.z], inside = [wall.x - normal.x, wall.z - normal.z];
    if (isIndoor(...outside) || !isIndoor(...inside)) continue;
    beams.push({ centre: new THREE.Vector3(wall.x, 0, wall.z), along, normal, length: wall.length,
      floorReachAt: floorReachAlong(wall, along, axis, isIndoor) });
  }
  return beams;
}

const FLOOR_STEP = 0.25;
// How far the light runs across the interior floor from the window, along the ray that crosses the window `offset` metres from its centre.
// shortcut: sampled every 0.25 m along the ray, so a notch narrower than that in the floor edge is missed; upgrade if floors get such notches.
function floorReachAlong(wall, along, axis, isIndoor) {
  const horizontal = Math.hypot(axis.x, axis.z);
  if (horizontal === 0) return () => Infinity;
  const [dx, dz] = [-axis.x / horizontal, -axis.z / horizontal];
  return offset => {
    const [x, z] = [wall.x + along.x * offset, wall.z + along.z * offset];
    for (let d = FLOOR_STEP; d <= MAX_REACH; d += FLOOR_STEP) {
      if (!isIndoor(x + dx * d, z + dz * d)) return d - FLOOR_STEP;
    }
    return Infinity;
  };
}

// How far (along the ray) from a window point at height y the beam runs: to the floor, or the reach.
function run(axis, y) {
  const horizontal = Math.hypot(axis.x, axis.z);
  return Math.min(y / axis.y, horizontal > 0 ? MAX_REACH / horizontal : Infinity);
}

/**
 * The shaft and floor patch as origin + u * x + v * y quads. At high sun the tinted strips
 * overlay a full-width slab and patch. At low sun and under the moon the strips light the floor alone.
 */
export function beamQuads(beam, axis, hasBaseLight) {
  const u = beam.along.clone().multiplyScalar(beam.length);
  const start = beam.centre.clone().addScaledVector(beam.along, -beam.length / 2);
  const reach = run(axis, WINDOW_HEIGHT);
  const v = axis.clone().multiplyScalar(-reach);
  const strip = (width, alpha, isTinted) => ({
    origin: start.clone().setY(WINDOW_HEIGHT).addScaledVector(beam.along, beam.length * (1 - width) / 2),
    u: u.clone().multiplyScalar(width), v, vScale: [1, 1], alpha, isTinted, isFloor: false
  });
  const horizontal = Math.hypot(axis.x, axis.z) || 1;
  const reachAt = offset => Math.min(reach, (beam.floorReachAt?.(offset) ?? Infinity) / horizontal);
  // The patch is clipped per ray across the window: its far edge follows where each ray leaves the floor.
  const patchesOf = (width, alpha, isTinted) => {
    const half = beam.length * width / 2;
    const left = reachAt(-half), middle = reachAt(0), right = reachAt(half);
    // Split only when the centre stops at a different depth than the line between the ends.
    const pieces = Math.abs(middle - (left + right) / 2) < 1e-8
      ? [[-half, half, left, right]]
      : [[-half, 0, left, middle], [0, half, middle, right]];
    return pieces.flatMap(([from, to, startReach, endReach]) => {
      const length = Math.max(startReach, endReach);
      if (length === 0) return [];
      return [{
        origin: beam.centre.clone().setY(FLOOR_LIFT).addScaledVector(beam.along, from),
        u: beam.along.clone().multiplyScalar(to - from),
        v: new THREE.Vector3(-axis.x, 0, -axis.z).multiplyScalar(length),
        vScale: [startReach / length, endReach / length], alpha, isTinted, isFloor: true
      }];
    });
  };
  const gain = hasBaseLight ? STRIP_GAIN.overBase : STRIP_GAIN.alone;
  const steps = BANDS.map(({ width, alpha }) => strip(width, SLAB_ALPHA * alpha * gain, 1));
  if (!hasBaseLight) return [...steps, ...patchesOf(BANDS[0].width, RAY_PATCH_ALPHA, 1)];
  const floor = BANDS.flatMap(({ width, alpha }) => patchesOf(width, PATCH_ALPHA * alpha * gain * FLOOR_STRIP_SHARE, 1));
  return [strip(1, SLAB_ALPHA, 0), ...steps, ...patchesOf(1, PATCH_ALPHA, 0), ...floor];
}

/** A point of the beam from three numbers in 0..1: across the window, up it, and along the light. */
export function beamPoint(beam, axis, s, h, m, out) {
  out.copy(beam.centre).addScaledVector(beam.along, (s - 0.5) * beam.length);
  out.y = h * WINDOW_HEIGHT;
  return out.addScaledVector(axis, -m * run(axis, out.y));
}

/** Whether the ray from p towards the sun passes through the window (and p is inside the room). */
export function beamContains(beam, axis, p) {
  const lift = toward.copy(beam.centre).sub(p).dot(beam.normal) / beam.normal.dot(axis);
  if (lift < 0) return false;
  toward.copy(p).addScaledVector(axis, lift).sub(beam.centre);
  const across = toward.dot(beam.along) / beam.length + 0.5;
  return across >= 0 && across <= 1 && toward.y >= -1e-9 && toward.y <= WINDOW_HEIGHT + 1e-9;
}

/** The beams of the sun in a clock state, from the map's glass walls and indoor floors. */
export function sunBeamsOf(blocks, state, moonAxis) {
  const floors = blocks.filter(b => b.userData.isFloor).map(b => new THREE.Box3().setFromObject(b));
  const isIndoor = (x, z) => floors.some(f => x >= f.min.x && x <= f.max.x && z >= f.min.z && z <= f.max.z);
  const walls = blocks.filter(b => b.userData.isExteriorGlass)
    .map(b => ({ x: b.position.x, z: b.position.z, rotationY: b.rotation.y, length: b.userData.localSize.x }));
  // The moon axis is the lighting's own vector, which changes with the clock: the snapshot copies it, with the colour, so shafts and dust agree.
  const axis = rayAxis(state, moonAxis)?.clone() ?? null;
  const moon = state.sunElevation <= MOON_BELOW ? MOON_STRENGTH : 1;
  return { axis, beams: activeBeams(walls, axis, isIndoor), strength: (1 - state.cloudiness) * moon, colour: rayColour(state.sunElevation) };
}

const vertexShader = /* glsl */ `
attribute vec3 aOrigin;
attribute vec3 aU;
attribute vec3 aV;
attribute vec2 aVScale;
attribute float aAlpha;
attribute float aTint;
attribute float aFloor;
varying float vAlpha;
varying float vTint;
varying float vFloor;
varying vec2 vCorner;
varying vec3 vWorld;
void main() {
  // position.z is the sheet: a lower one leaves the window lower and meets the floor sooner. The floor patch is one sheet.
  float height = aOrigin.y * (position.z + 1.0) / ${SLAB_LAYERS}.0;
  bool isFloor = aFloor > 0.5;
  bool isFolded = isFloor && position.z > 0.5;
  float run = isFloor ? 1.0 : min(1.0, height / -aV.y);
  vAlpha = isFloor ? aAlpha : aAlpha / ${SLAB_LAYERS}.0;
  vTint = aTint;
  vFloor = aFloor;
  vec2 corner = position.xy + 0.5;
  vCorner = corner;
  vec3 origin = isFloor ? aOrigin : vec3(aOrigin.x, height, aOrigin.z);
  vWorld = origin + aU * corner.x + aV * (corner.y * run * mix(aVScale.x, aVScale.y, corner.x));
  gl_Position = isFolded ? vec4(0.0) : projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const fragmentShader = /* glsl */ `
uniform vec3 color;
uniform vec3 tint;
uniform float density;
varying float vAlpha;
varying float vTint;
varying float vFloor;
varying vec2 vCorner;
varying vec3 vWorld;
// The art texel under the fragment, from the world position on the camera axes: it does not move when the camera shifts by a fraction of a texel.
vec2 rayTexel() { return floor((mat3(viewMatrix) * vWorld).xy * density); }
float rayBayer2(vec2 a) { a = floor(a); return fract(a.x / 2.0 + a.y * a.y * 0.75); }
float rayBayer4(vec2 a) { return rayBayer2(0.5 * a) * 0.25 + rayBayer2(a) + 1.0 / 32.0; }
void main() {
  // Both ends of the light break up by ordered dither: the floor patch at its edges, the slab as it nears the floor.
  float coverage = vFloor > 0.5
    ? clamp(min(vCorner.x, 1.0 - vCorner.x) / ${PATCH_EDGE}, 0.0, 1.0) * clamp((1.0 - vCorner.y) / ${PATCH_EDGE}, 0.0, 1.0)
    : 1.0 - smoothstep(${SLAB_FADE_FROM}, 1.0, vCorner.y);
  if (coverage < rayBayer4(rayTexel())) discard;
  gl_FragColor = vec4(mix(color, tint, vTint), vAlpha);
  #include <colorspace_fragment>
}`;

/** Puts the shafts and floor patches into one instanced draw. */
export function createSunbeams(scene) {
  const sheets = Array.from({ length: SLAB_LAYERS }, (_, layer) => new THREE.PlaneGeometry(1, 1).translate(0, 0, layer));
  const geometry = new THREE.InstancedBufferGeometry().copy(/** @type {any} */ (mergeGeometries(sheets)));
  const attribute = (name, size) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(MAX_RAY_QUADS * size), size).setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, a);
    return a;
  };
  const origins = attribute('aOrigin', 3), us = attribute('aU', 3), vs = attribute('aV', 3), scales = attribute('aVScale', 2), alphas = attribute('aAlpha', 1), tints = attribute('aTint', 1), floors = attribute('aFloor', 1);
  geometry.instanceCount = 0;
  const material = new THREE.ShaderMaterial({
    uniforms: { color: { value: BEAM_COLOR }, tint: { value: BEAM_COLOR }, density: { value: 12 } }, vertexShader, fragmentShader,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'sunbeams';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.userData.noOutline = true;
  scene.add(mesh);

  /** strength 0..1 scales the light (clear noon is 1). */
  function update(beams, axis, strength, colour, hasBaseLight) {
    if (colour) material.uniforms.tint.value = colour;
    // Keep full-width slabs and patches when the buffer fills.
    const quads = axis ? beams.flatMap(beam => beamQuads(beam, axis, hasBaseLight))
      .sort((a, b) => a.isTinted - b.isTinted).slice(0, MAX_RAY_QUADS) : [];
    geometry.instanceCount = quads.length;
    mesh.visible = quads.length > 0;
    quads.forEach((q, i) => {
      origins.setXYZ(i, q.origin.x, q.origin.y, q.origin.z);
      us.setXYZ(i, q.u.x, q.u.y, q.u.z);
      vs.setXYZ(i, q.v.x, q.v.y, q.v.z);
      scales.setXY(i, q.vScale[0], q.vScale[1]);
      alphas.setX(i, q.alpha * strength);
      tints.setX(i, q.isTinted);
      floors.setX(i, q.isFloor ? 1 : 0);
    });
    origins.needsUpdate = us.needsUpdate = vs.needsUpdate = scales.needsUpdate = alphas.needsUpdate = tints.needsUpdate = floors.needsUpdate = quads.length > 0;
  }
  /** Art pixels per metre: the dither pattern is laid on that grid. */
  function setDensity(artPerMetre) { material.uniforms.density.value = artPerMetre; }
  return { update, setDensity, mesh };
}
