import * as THREE from 'three';
import { isOpaqueLeafUv } from '../scene/roof-leaf-cards.js';

const MASK_SIZE = 320;
// Keep the winter midday shade under the lounge while the sun direction still steers the dapple.
const MAX_SHADOW_SLOPE = 0.33;

/** Project the leaf cutouts onto the existing paver and rug surfaces. */
export function createPergolaShade(geometry, atlas, canopyY, receiverTop) {
  const { position, uv } = geometry.attributes;
  const bounds = new THREE.Box2();
  const footprints = [];
  const point = new THREE.Vector2();
  for (let first = 0; first < position.count; first += 4) {
    const box = new THREE.Box2();
    for (let i = first; i < first + 4; i++) box.expandByPoint(point.set(position.getX(i), position.getZ(i)));
    bounds.union(box);
    footprints.push(box);
  }
  const span = bounds.getSize(new THREE.Vector2());
  const mask = new Uint8Array(MASK_SIZE * MASK_SIZE);
  footprints.forEach((box, card) => {
    const first = card * 4;
    const originX = position.getX(first), originZ = position.getZ(first);
    const ux = position.getX(first + 1) - originX, uz = position.getZ(first + 1) - originZ;
    const vx = position.getX(first + 3) - originX, vz = position.getZ(first + 3) - originZ;
    const determinant = ux * vz - uz * vx;
    const u0 = uv.getX(first), v0 = uv.getY(first);
    const uSpan = uv.getX(first + 1) - u0, vSpan = uv.getY(first + 3) - v0;
    const start = box.min.clone().sub(bounds.min).divide(span).multiplyScalar(MASK_SIZE).floor();
    const end = box.max.clone().sub(bounds.min).divide(span).multiplyScalar(MASK_SIZE).ceil();
    for (let z = start.y; z < end.y; z++) {
      const dz = bounds.min.y + (z + 0.5) * span.y / MASK_SIZE - originZ;
      for (let x = start.x; x < end.x; x++) {
        const index = z * MASK_SIZE + x;
        if (mask[index]) continue;
        const dx = bounds.min.x + (x + 0.5) * span.x / MASK_SIZE - originX;
        const u = (dx * vz - dz * vx) / determinant, v = (ux * dz - uz * dx) / determinant;
        if (u >= 0 && u <= 1 && v >= 0 && v <= 1 && isOpaqueLeafUv(atlas, u0 + u * uSpan, v0 + v * vSpan)) {
          mask[index] = 255;
        }
      }
    }
  });
  const texture = new THREE.DataTexture(mask, MASK_SIZE, MASK_SIZE, THREE.RedFormat);
  texture.needsUpdate = true;
  const daylight = { value: 0 };

  function applyTo(material, sunAxis) {
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + ':pergola-shade';
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, {
        pergolaShade: { value: texture }, pergolaShadeOrigin: { value: bounds.min },
        pergolaShadeSpan: { value: span }, pergolaSunAxis: { value: sunAxis },
        pergolaCanopyY: { value: canopyY }, pergolaReceiverTop: { value: receiverTop }, pergolaDaylight: daylight
      });
      shader.vertexShader = 'varying vec3 vPergolaWorld;\n' + shader.vertexShader.replace('#include <project_vertex>', `
#include <project_vertex>
vec4 pergolaWorld = vec4(transformed, 1.0);
#ifdef USE_BATCHING
pergolaWorld = batchingMatrix * pergolaWorld;
#endif
vPergolaWorld = (modelMatrix * pergolaWorld).xyz;`);
      shader.fragmentShader = `
varying vec3 vPergolaWorld;
uniform sampler2D pergolaShade;
uniform vec2 pergolaShadeOrigin, pergolaShadeSpan;
uniform vec3 pergolaSunAxis;
uniform float pergolaCanopyY, pergolaReceiverTop, pergolaDaylight;
` + shader.fragmentShader.replace('#include <lights_fragment_end>', `
#include <lights_fragment_end>
// Intersect the ray from this paver towards the sun with the canopy's height.
if (pergolaDaylight > 0.0 && vPergolaWorld.y <= pergolaReceiverTop) {
  float heightToCanopy = pergolaCanopyY - vPergolaWorld.y;
  float sunRise = max(pergolaSunAxis.y, length(pergolaSunAxis.xz) / ${MAX_SHADOW_SLOPE});
  vec2 leaf = vPergolaWorld.xz + pergolaSunAxis.xz * (heightToCanopy / sunRise);
  vec2 canopyUv = (leaf - pergolaShadeOrigin) / pergolaShadeSpan;
  if (all(greaterThan(canopyUv, vec2(0.0))) && all(lessThan(canopyUv, vec2(1.0)))) {
    float shade = texture2D(pergolaShade, canopyUv).r * pergolaDaylight;
    reflectedLight.directDiffuse *= 1.0 - 0.86 * shade;
    reflectedLight.indirectDiffuse *= 1.0 - 0.40 * shade;
  }
}`);
    };
  }

  return {
    applyTo,
    setSunElevation(elevation) { daylight.value = THREE.MathUtils.smoothstep(elevation, 10, 25); },
    dispose() { texture.dispose(); }
  };
}
