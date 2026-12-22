// Warm specks of dust drifting in the sunbeams, one art pixel each.
import * as THREE from 'three';
import { beamPoint } from './sunbeams.js';

const COUNT = 75;
const DUST = new THREE.Color('#fff4d2');

const frac = x => ((x % 1) + 1) % 1;

function seeded(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Adds the dust motes and returns their per-frame update.
 * @param {THREE.Scene} scene
 */
export function createParticles(scene) {
  const random = seeded(9);
  // Keep the daytime sample from when every eighth mote was a speck of dust.
  const seeds = Array.from({ length: COUNT * 8 }, () => [random(), random(), random(), random()]).filter((_, i) => i % 8 === 0);
  const positions = new Float32Array(COUNT * 3);
  const colors = new Float32Array(COUNT * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.visible = false;
  points.name = 'motes';
  scene.add(points);
  const color = new THREE.Color();
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  const spot = new THREE.Vector3();
  /**
   * daylight: 1 at noon, 0 at night, as the clock gives it. sun: { beams, axis } of the windows
   * the sun shines through; by day the dust lives only inside them.
   */
  function update(elapsed, daylight, sun) {
    points.visible = daylight >= 0.25 && Boolean(sun?.beams.length);
    if (!points.visible) return;
    const t = still.matches ? 0 : elapsed;
    seeds.forEach(([a, b, c, d], i) => {
      const beam = sun.beams[i % sun.beams.length];
      beamPoint(beam, sun.axis, frac(a + Math.sin(t * 0.21 + d * 9) * 0.02), frac(b + Math.cos(t * 0.17 + a * 9) * 0.02), frac(c + t * 0.015 * (0.5 + d)), spot);
      positions.set([spot.x, spot.y, spot.z], i * 3);
      color.copy(DUST).multiplyScalar(0.6 + 0.4 * Math.sin(t * 0.8 + b * 20));
      colors.set([color.r, color.g, color.b], i * 3);
    });
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.color.needsUpdate = true;
  }
  return { update };
}
