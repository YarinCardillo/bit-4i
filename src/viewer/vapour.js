// The vapour of the roof's air conditioning and of the office's mugs and coffee machine: one instanced billboard mesh
// drawn by one shader on held steps. `scale` sizes a whole puff (its size, its rise, its sway): 1 is the roof's.
import * as THREE from 'three';

/** How far a fan's puff climbs, metres: it thins out before it drifts over the floor behind the unit. */
export const VAPOUR_RISE = 0.8;
const VAPOUR_STEPS_PER_SECOND = 8; // held steps, like the brazier's hand-drawn frames: no smooth crawl, no flicker

const VERTEX = /* glsl */ `
uniform float time, scale; uniform vec3 camRight, camUp;
attribute float aPhase, aKind;
varying vec2 vUv; varying float vLife, vKind, vSize;
void main() {
  vUv = uv; vKind = aKind;
  float held = floor(time * ${VAPOUR_STEPS_PER_SECOND.toFixed(1)}) / ${VAPOUR_STEPS_PER_SECOND.toFixed(1)};
  bool isSmoke = aKind > 0.5;
  float life = fract(held * (isSmoke ? 0.1 : 0.16) + aPhase);
  float size = mix(isSmoke ? 0.35 : 0.4, isSmoke ? 1.0 : 0.95, life);
  vLife = life; vSize = size * scale;
  vec3 base = instanceMatrix[3].xyz;
  base.y += life * (isSmoke ? 2.2 : ${VAPOUR_RISE.toFixed(2)}) * scale;
  base += camRight * sin(life * 4.0 + aPhase * 6.2832) * 0.08 * scale;
  vec3 world = base + (camRight * position.x + camUp * position.y) * size * scale + cross(camRight, camUp) * 0.4;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform float density; uniform vec3 cSteam, cSmoke, tint;
varying vec2 vUv; varying float vLife, vKind, vSize;
// 4 x 4 ordered dither threshold in (0, 1).
float bayer(vec2 p) {
  vec2 a = mod(p, 2.0), b = mod(floor(p / 2.0), 2.0);
  return (4.0 * (2.0 * a.x + 3.0 * a.y - 4.0 * a.x * a.y) + (2.0 * b.x + 3.0 * b.y - 4.0 * b.x * b.y) + 0.5) / 16.0;
}
void main() {
  float cells = max(vSize * density, 2.0);
  vec2 cell = floor(vUv * cells);
  // The falloff is measured from the exact point, not the cell, so the edge is round; a little noise per cell keeps the dots off a strict lattice.
  float d = length(vUv - 0.5) * 2.0;
  float soft = 1.0 - smoothstep(0.0, 1.0, d);
  float fade = smoothstep(0.0, 0.12, vLife) * pow(1.0 - vLife, vKind > 0.5 ? 0.6 : 1.2);
  float opacity = soft * fade * (vKind > 0.5 ? 1.5 : 1.1);
  float threshold = mix(bayer(cell), fract(sin(dot(cell, vec2(12.9898, 78.233)) + vKind) * 43758.5453), 0.35);
  if (opacity <= threshold) discard;
  gl_FragColor = vec4((vKind > 0.5 ? cSmoke : cSteam) * tint, 1.0);
  #include <colorspace_fragment>
}`;

/**
 * One instance per phase; each puff's place is the instance matrix's translation, written by the caller.
 * @param {{ time: { value: number }, density: { value: number }, camRight: { value: THREE.Vector3 }, camUp: { value: THREE.Vector3 }, tint: { value: THREE.Color } }} common
 * @param {Float32Array} phases where in its life each puff starts, 0 to 1
 * @param {Float32Array} kinds 0 vapour, 1 smoke
 * @param {number} [scale]
 */
export function createVapour(common, phases, kinds, scale = 1) {
  const vapour = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
    uniforms: { time: common.time, density: common.density, camRight: common.camRight, camUp: common.camUp, tint: common.tint, scale: { value: scale },
      cSteam: { value: new THREE.Color('#e6eff4') }, cSmoke: { value: new THREE.Color('#8e949a') } },
    vertexShader: VERTEX, fragmentShader: FRAGMENT,
  }), phases.length);
  vapour.geometry.setAttribute('aPhase', new THREE.InstancedBufferAttribute(phases, 1));
  vapour.geometry.setAttribute('aKind', new THREE.InstancedBufferAttribute(kinds, 1));
  return vapour;
}
