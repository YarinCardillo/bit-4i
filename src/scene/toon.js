import * as THREE from 'three';
import { isOrganic } from './organic-flag.js';

const ramp = new THREE.DataTexture(new Uint8Array([34, 128, 252]), 3, 1, THREE.RedFormat);
ramp.minFilter = ramp.magFilter = THREE.NearestFilter;
ramp.needsUpdate = true;
const toonMaps = new WeakMap();

/** Registers the map used when a source material is rendered with toon lighting. */
export function setToonMap(source, map) {
  toonMaps.set(source, map);
}

// Organic look: a slight world-space wobble of where the bands fall (t3ssel8r: bands that do not
// "pop" on rounded shapes). Fixed in the world, so it never swims as the camera pans.
const BAND_NOISE_METRES = 0.35;
const BAND_NOISE_AMPLITUDE = 0.12;
const BAND_VERTEX = /* glsl */ `
#include <project_vertex>
vec4 bandWorld = vec4(transformed, 1.0);
#ifdef USE_BATCHING
bandWorld = batchingMatrix * bandWorld;
#endif
#ifdef USE_INSTANCING
bandWorld = instanceMatrix * bandWorld;
#endif
vBandWorld = (modelMatrix * bandWorld).xyz;`;
// Only curved surfaces wobble: a flat face (a floor, a lawn, a box side) keeps one clean band.
const BAND_CURVATURE = 0.08;
const BAND_NOISE = /* glsl */ `
#define BAND_CURVATURE ${BAND_CURVATURE.toFixed(3)}
float bandHash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float bandJitter() {
  vec3 p = vBandWorld / ${BAND_NOISE_METRES.toFixed(3)}, i = floor(p), f = smoothstep(0.0, 1.0, fract(p));
  float n = mix(mix(mix(bandHash(i), bandHash(i + vec3(1,0,0)), f.x), mix(bandHash(i + vec3(0,1,0)), bandHash(i + vec3(1,1,0)), f.x), f.y),
                mix(mix(bandHash(i + vec3(0,0,1)), bandHash(i + vec3(1,0,1)), f.x), mix(bandHash(i + vec3(0,1,1)), bandHash(i + vec3(1,1,1)), f.x), f.y), f.z);
  return (n - 0.5) * ${(2 * BAND_NOISE_AMPLITUDE).toFixed(3)};
}
${THREE.ShaderChunk.gradientmap_pars_fragment.replace('float dotNL = dot( normal, lightDirection );',
    'float dotNL = dot( normal, lightDirection ) + bandJitter() * smoothstep(0.0, BAND_CURVATURE, length(fwidth(normal)));')}`;

/** Supply the same batched world position to toon and cutout receivers. */
export function addWorldPosition(shader) {
  shader.fragmentShader = 'varying vec3 vBandWorld;\n' + shader.fragmentShader;
  shader.vertexShader = 'varying vec3 vBandWorld;\n' + shader.vertexShader.replace('#include <project_vertex>', BAND_VERTEX);
}

/** Perturbs the toon band thresholds with world-space noise (onBeforeCompile of a toon material). */
export function perturbBands(shader) {
  addWorldPosition(shader);
  shader.fragmentShader = shader.fragmentShader.replace('#include <gradientmap_pars_fragment>', BAND_NOISE);
}

/** Give each vertex-coloured part its own colour of emissive fill. */
export function tintVertexEmission(shader) {
  shader.fragmentShader = '#define VERTEX_EMISSION\n' + shader.fragmentShader.replace('#include <emissivemap_fragment>',
    '#include <emissivemap_fragment>\ntotalEmissiveRadiance *= vColor;');
}

/** Share materials and their local-light uniforms within one viewer. */
export function createToonMaterials(patchLocalLights) {
  const cache = new WeakMap();
  const mapped = [];
  const patchWorldPosition = isOrganic ? perturbBands : addWorldPosition;

  /** Map a surface once, preserving printed faces, translucent glazing and emissive displays. */
  function toonMaterial(source) {
    if (cache.has(source)) return cache.get(source);
    const map = toonMaps.get(source) ?? source.map;
    const material = new THREE.MeshToonMaterial({
      color: source.color, map, vertexColors: source.vertexColors, gradientMap: ramp, side: source.side,
      transparent: source.transparent, opacity: source.opacity, depthWrite: source.depthWrite, alphaTest: source.alphaTest
    });
    const vertexEmission = source.vertexColors && source.emissive?.getHex() > 0;
    if (vertexEmission) {
      material.emissive.copy(source.emissive);
      material.emissiveIntensity = source.emissiveIntensity;
    }
    if (patchLocalLights || vertexEmission) {
      material.onBeforeCompile = shader => {
        if (vertexEmission) tintVertexEmission(shader);
        if (patchLocalLights || isOrganic) patchWorldPosition(shader);
        patchLocalLights?.(shader);
      };
      material.customProgramCacheKey = () => `${isOrganic ? 'organic-bands' : 'toon'}:${Boolean(patchLocalLights)}:${vertexEmission}`;
    } else if (isOrganic) {
      material.onBeforeCompile = perturbBands;
      material.customProgramCacheKey = () => 'organic-bands';
    }
    if (source.isMeshBasicMaterial) {
      material.emissive.copy(source.color);
      material.emissiveMap = map;
      material.emissiveIntensity = map ? 0.8 : 0.35;
    }
    cache.set(source, material);
    mapped.push({ source, material });
    return material;
  }

  /** Forget a source's mapped material and free it: for surfaces whose owner is gone (a rebuilt roof). */
  function releaseMaterial(source) {
    const material = cache.get(source);
    if (!material) return;
    cache.delete(source);
    mapped.splice(mapped.findIndex(entry => entry.material === material), 1);
    material.dispose();
  }

  return { toonMaterial, toonEntries: () => mapped, releaseMaterial };
}

export const { toonMaterial, toonEntries } = createToonMaterials();
