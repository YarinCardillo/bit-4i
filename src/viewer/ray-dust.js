// Dust hanging in the the rays shafts: a few one-pixel motes that drift slowly, only inside the beams
// (t3ssel8r's light shafts). A point is drawn as one pixel of the low-resolution target, so each mote sits
// on the art pixel grid; one extra draw call.
import * as THREE from 'three';
import { beamPoint } from './sunbeams.js';

export const DUST_COUNT = 160;
const CORE_FROM = 0.15, CORE_SPAN = 0.7; // across the window: inside the widest strip, clear of the edges
const DRIFT = 0.012; // along the beam per second
const SWAY = 0.02;
const OPACITY = 0.8;
const frac = x => ((x % 1) + 1) % 1;

/** Where a mote of the given seed (four numbers in 0..1) is at time t, inside the beam. */
export function dustPoint(beam, axis, [a, b, c, d], t, out) {
  const across = CORE_FROM + CORE_SPAN * frac(a + Math.sin(t * 0.21 + d * 9) * SWAY);
  return beamPoint(beam, axis, across, frac(b + Math.cos(t * 0.17 + a * 9) * SWAY), frac(c + t * DRIFT * (0.5 + d)), out);
}

function seeded(seed) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The motes' one Points draw. `renderer` gives the pixel ratio three.js multiplies the point size by. update(elapsed, sun, colour) moves them; it hides them when no beam is lit. */
export function createRayDust(scene, renderer) {
  const random = seeded(31);
  /** @type {[number, number, number, number][]} */
  const seeds = Array.from({ length: DUST_COUNT }, () => [random(), random(), random(), random()]);
  const positions = new Float32Array(DUST_COUNT * 3);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
  const material = new THREE.PointsMaterial({ size: 1, sizeAttenuation: false, color: 0xffffff, opacity: OPACITY,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
  const points = new THREE.Points(geometry, material);
  points.name = 'ray-dust';
  points.frustumCulled = false;
  points.visible = false;
  points.userData.noOutline = true;
  scene.add(points);
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const spot = new THREE.Vector3();

  /** sun: { beams, axis } as sunBeamsOf gives it; colour: the shaft colour (a THREE.Color). */
  function update(elapsed, sun, colour) {
    points.visible = Boolean(sun.axis && sun.beams.length);
    if (!points.visible) return;
    material.size = 1 / (renderer?.getPixelRatio() ?? 1); // one art pixel, not one per device pixel
    material.color.copy(colour).lerp(new THREE.Color(0xffffff), 0.5);
    const t = still.matches ? 0 : elapsed;
    seeds.forEach((seed, i) => {
      dustPoint(sun.beams[i % sun.beams.length], sun.axis, seed, t, spot);
      positions.set([spot.x, spot.y, spot.z], i * 3);
    });
    geometry.attributes.position.needsUpdate = true;
  }
  return { update, points };
}
