// One soft billboard per lit screen or lamp head, in a single instanced draw.
import * as THREE from 'three';

/** Capacity of the instanced mesh; more lit objects than this simply do not glow. */
export const MAX_HALOS = 96;
const FLICKER_HZ = 0.6;
const SCREEN_FLICKER = 0.04;
const LAMP_FLICKER = 0.07;
const SCREEN_RADIUS = { monitor: 0.75, laptop: 0.5 };
/** @type {Record<string, [number, number, number]>} */
const SCREEN_CENTRE = { monitor: [0, 0.33, 0.1], laptop: [0, 0.14, 0.1] };
const TV_RADIUS = 1;
const LAMP_RADIUS = 0.42;
const SCREEN_COLOR = new THREE.Color('#6fa8ff');
const SCREEN_ALPHA = 0.5;
const LAMP_ALPHA = 0.42;
export const LAMP_COLOURS = { warm: '#ffd183', amber: '#ffcf6b', cool: '#dfe8ff' };
const TONES = {
  warm: { color: new THREE.Color(LAMP_COLOURS.warm), alpha: LAMP_ALPHA },
  amber: { color: new THREE.Color(LAMP_COLOURS.amber), alpha: LAMP_ALPHA },
  cool: { color: new THREE.Color(LAMP_COLOURS.cool), alpha: 0.38 }
};
const point = new THREE.Vector3();

/** A gentle multiplier around 1; the phase differs per light. Reduced motion holds it at 1. */
export function flicker(seconds, phase, amount, isStill = false) {
  if (isStill) return 1;
  const wave = Math.sin(2 * Math.PI * (FLICKER_HZ * seconds + phase)) + 0.5 * Math.sin(2 * Math.PI * (2.3 * FLICKER_HZ * seconds + 3 * phase));
  return 1 + amount * wave / 1.5;
}

/** The screen faces shared by the halo and diffuse light. */
export function screenLightCentres(blocks) {
  const sources = [];
  const add = (radius, x, y, z, id) => sources.push({ id, x, y, z, radius, depthBias: 0,
    color: SCREEN_COLOR, alpha: SCREEN_ALPHA, amount: SCREEN_FLICKER, phase: (sources.length * 0.37) % 1 });
  for (const block of blocks) {
    const { kind, screenFaces = [] } = block.userData;
    block.updateMatrixWorld();
    if (kind in SCREEN_RADIUS) {
      block.localToWorld(point.set(...SCREEN_CENTRE[kind]));
      add(SCREEN_RADIUS[kind], point.x, point.y, point.z, block.userData.id);
    } else {
      // A TV (a custom block with a lit screen face) lights its surroundings like a monitor.
      for (const face of screenFaces) {
        block.localToWorld(point.copy(face));
        add(TV_RADIUS, point.x, point.y, point.z, block.userData.id);
      }
    }
  }
  return sources;
}

/** Where light comes from: lit screens (while on, only those of `monitors` when given) and exterior fixtures ([x, y, z, tone?]). */
export function haloSources({ blocks, lampLights, screensOn, monitors, screens = screensOn ? screenLightCentres(blocks) : [] }) {
  const sources = screensOn ? (monitors ? screens.filter(({ id }) => monitors.has(id)) : screens).slice(0, MAX_HALOS) : [];
  for (const [x, y, z, tone] of lampLights) {
    if (sources.length >= MAX_HALOS) break;
    const { color, alpha } = TONES[tone] ?? TONES.warm;
    sources.push({ x, y, z, radius: LAMP_RADIUS, depthBias: 0.15, color, alpha,
      amount: LAMP_FLICKER, phase: (sources.length * 0.37) % 1 });
  }
  return sources;
}

const vertexShader = /* glsl */ `
attribute vec4 aPos;
attribute vec4 aColor;
attribute float aDepthBias;
varying vec2 vDisc;
varying vec4 vColor;
void main() {
  vDisc = position.xy;
  vColor = aColor;
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 world = aPos.xyz + (right * position.x + up * position.y) * aPos.w + cross(right, up) * aDepthBias;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const fragmentShader = /* glsl */ `
varying vec2 vDisc;
varying vec4 vColor;
void main() {
  float falloff = max(0.0, 1.0 - dot(vDisc, vDisc));
  gl_FragColor = vec4(vColor.rgb, vColor.a * falloff * falloff * falloff);
  #include <colorspace_fragment>
}`;

export function createHalos(scene) {
  const geometry = new THREE.InstancedBufferGeometry().copy(/** @type {any} */ (new THREE.PlaneGeometry(2, 2)));
  const positions = new THREE.InstancedBufferAttribute(new Float32Array(MAX_HALOS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const colors = new THREE.InstancedBufferAttribute(new Float32Array(MAX_HALOS * 4), 4).setUsage(THREE.DynamicDrawUsage);
  const depthBiases = new THREE.InstancedBufferAttribute(new Float32Array(MAX_HALOS), 1);
  geometry.setAttribute('aPos', positions);
  geometry.setAttribute('aColor', colors);
  geometry.setAttribute('aDepthBias', depthBiases);
  geometry.instanceCount = 0;
  const material = new THREE.ShaderMaterial({
    vertexShader, fragmentShader,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'halos';
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.userData.noOutline = true;
  scene.add(mesh);
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  /** tint is how dark it is (0 at noon, 1 at night); the halos fade in with it. */
  function update(sources, seconds, tint) {
    const count = tint > 0.02 ? sources.length : 0;
    geometry.instanceCount = count;
    mesh.visible = count > 0;
    sources.slice(0, count).forEach((s, i) => {
      const wobble = flicker(seconds, s.phase, s.amount, still.matches);
      positions.setXYZW(i, s.x, s.y, s.z, s.radius * wobble);
      colors.setXYZW(i, s.color.r, s.color.g, s.color.b, s.alpha * tint * wobble);
      depthBiases.setX(i, s.depthBias);
    });
    positions.needsUpdate = colors.needsUpdate = depthBiases.needsUpdate = count > 0;
  }
  return { update, mesh };
}
