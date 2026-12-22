// The sky side of the roof, from the throwaway rooftop trial: the shared base of the
// pixel-grid sky shaders (the clouds and city in roof-clouds.js). They follow the day/night uniforms the
// roof keeps.
import * as THREE from 'three';
import { PASS_THROUGH } from './roof-water.js';

export function skyShader(common, extra, fragment, vertexShader = PASS_THROUGH) {
  return new THREE.ShaderMaterial({
    uniforms: { ...common, ...extra },
    vertexShader,
    fragmentShader: `uniform float time, density, night; uniform vec3 camRight, camUp, tint;
varying vec2 vUv; varying vec3 vWorld;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y); }
${fragment}`
  });
}
