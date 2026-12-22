// The roof fountain's water and light (src/scene/roof-fountain.js). By day calm pale teal water over its stone bed;
// at night the water glows teal-cyan, brightest at the goblet, and breathes every 6.3 s, with a short cyan light low
// in the basin that catches only the rim. One draw; the light costs none.
import * as THREE from 'three';
import { LIGHT_GAIN, localSource } from '../scene/local-lights.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { calmWaterMaterial } from './roof-water.js';

const GLOW_PERIOD = 6.3;
// Low in the basin, below the rim's top: vertical stone toward it takes the light, the grass (facing up, far and
// at a grazing angle) only a touch near the rim. Fast fall-off. Always in the scene (dark by day), so the light
// count, and with it every shader, never changes.
const LIGHT_COLOUR = '#62d5fa';
const BASIN_LIGHT = { intensity: 4.7, radius: 3.2, height: 0.35 };
const BOWL_LIGHT = { intensity: 5.2, radius: 2, height: 0.16 };
// The fountain's calm water (calmWaterMaterial). Night colours are above 1 where the night tint the shader multiplies
// by would otherwise dull the glow: outer band dark teal, then teal-cyan, then a pale cyan core at the goblet.
const DAY = { cShallow: '#a9dcd2', cDeep: '#86c3c6', cBed: '#5f7f86', cLine: '#effbf8', cSparkle: '#f4fcfb' };
const NIGHT_LINE = new THREE.Color(2.2, 2.3, 1.6), NIGHT_SPARKLE = new THREE.Color(1.8, 2.1, 1.5);
const GLOW = { cGlowOuter: [0.37, 0.79, 0.63], cGlowMid: [0.6, 1.5, 1.1], cGlowCore: [1.4, 2.15, 1.5] };
const BOWL_SIDES = 12;
const STREAM_RADIUS = 0.036; // metres
const WATER_PART = { basin: 0, bowl: 1, overflow: 2 };

function waterPart(geometry, part) {
  geometry.setAttribute('waterPart', new THREE.Float32BufferAttribute(new Float32Array(geometry.attributes.position.count).fill(part), 1));
  return geometry;
}

function overflowGeometry(bowl, waterY, towardCamera) {
  // Crest one of the model's twelve rim corners, on the side seen from the camera.
  const step = 2 * Math.PI / BOWL_SIDES;
  const angle = Math.round(towardCamera.angle() / step) * step;
  const at = (radius, y) => new THREE.Vector3(Math.cos(angle) * radius, y - waterY, Math.sin(angle) * radius);
  const path = new THREE.CatmullRomCurve3([
    at(bowl.radius - STREAM_RADIUS, bowl.height),
    at(bowl.rimRadius, bowl.rimHeight + STREAM_RADIUS / 2),
    at(bowl.rimRadius + 2 * STREAM_RADIUS, bowl.rimHeight - 2 * STREAM_RADIUS),
    at(bowl.rimRadius + 3 * STREAM_RADIUS, waterY - STREAM_RADIUS / 2)
  ]);
  return new THREE.TubeGeometry(path, 12, STREAM_RADIUS, 6, false);
}

/**
 * Builds the fountain's water and light.
 * @param {ReturnType<typeof import('../scene/roof-fountain.js').fountainScenery>['basin']} basin from roofScenery
 * @param {Record<string, { value: any }>} water the roof's shared water uniforms
 * @param {(mesh: THREE.Mesh, options?: { isInked?: boolean }) => THREE.Mesh} add puts a mesh in the roof group
 * @param {number} waterY the water's height
 */
export function createFountain(basin, water, add, waterY) {
  const colours = Object.fromEntries(Object.entries(DAY).map(([name, hex]) => [name, { value: new THREE.Color(hex) }]));
  const dayLine = colours.cLine.value.clone(), daySparkle = colours.cSparkle.value.clone();
  const glow = Object.fromEntries(Object.entries(GLOW).map(([name, rgb]) => [name, new THREE.Color(...rgb)]));
  const glowUniforms = Object.fromEntries(Object.keys(GLOW).map(name => [name, { value: glow[name].clone() }]));
  const nightness = { value: 0 };
  // The opening's octagon, the goblet and its overflow share the existing water draw.
  const opening = new THREE.CircleGeometry(basin.opening / Math.cos(Math.PI / 8), 8, Math.PI / 8).rotateX(-Math.PI / 2);
  const bowl = new THREE.CircleGeometry(basin.bowl.radius, BOWL_SIDES).rotateX(-Math.PI / 2).translate(0, basin.bowl.height - waterY, 0);
  const overflow = overflowGeometry(basin.bowl, waterY, water.towardCamera.value);
  const geometry = mergeGeometries([waterPart(opening, WATER_PART.basin), waterPart(bowl, WATER_PART.bowl), waterPart(overflow, WATER_PART.overflow)]);
  const pool = new THREE.Mesh(geometry, calmWaterMaterial({
    time: water.time, density: water.density, camRight: water.camRight, camUp: water.camUp, tint: water.tint, towardCamera: water.towardCamera,
    ...colours, ...glowUniforms, night: nightness, apothem: { value: basin.opening }, sides: { value: 8 }, bowlRadius: { value: basin.bowl.radius },
    cFoam: colours.cLine, cBedDark: colours.cBed,
    cMid: { value: new THREE.Color('#98d0cd') }, cCore: { value: new THREE.Color('#72aeb7') }
  }));
  pool.position.set(basin.x, waterY, basin.z);
  pool.name = 'fountain-water';
  add(pool);

  const sourceAt = (height, light) => localSource([basin.x, height + light.height, basin.z],
    light.radius, LIGHT_COLOUR, light.intensity, LIGHT_GAIN.fountain);
  return {
    sources: [sourceAt(waterY, BASIN_LIGHT), sourceAt(basin.bowl.height, BOWL_LIGHT)],
    /** @param {number} darkness 0 by day, 1 at night @param {number} time the roof's shader time (0 with reduced motion) */
    update(darkness, time) {
      const breath = 0.8 + 0.2 * Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * time / GLOW_PERIOD), 2);
      nightness.value = darkness;
      for (const name of Object.keys(GLOW)) glowUniforms[name].value.copy(glow[name]).multiplyScalar(name === 'cGlowOuter' ? 1 : breath);
      colours.cLine.value.copy(dayLine).lerp(NIGHT_LINE, darkness);
      colours.cSparkle.value.copy(daySparkle).lerp(NIGHT_SPARKLE, darkness);
      return darkness * breath;
    }
  };
}
