import * as THREE from 'three';
import { FIREFLY_LIGHT_RADIUS, LIGHT_GAIN, localSource } from '../scene/local-lights.js';
import { LIGHT_PAVERS, PAVERS } from '../scene/roof-props.js';
import { surfaceBounds } from '../scene/vegetation-footprints.js';

const COUNT = 120;
const WATER_CLUSTERS = 3; // pond-side patches per lawn turn, so the water is the densest habitat
const WANDER = 0.65; // maximum displacement per horizontal axis in metres
const CLEARANCE = WANDER + 0.1; // leave room for the texel snap at the widest zoom
const HEIGHT = 0.55;
const COLOUR = '#e6f597';
const CIVIL_TWILIGHT_END = -6;

const { smoothstep, lerp } = THREE.MathUtils;
const bounds = box => ({ x0: box.min.x, z0: box.min.z, x1: box.max.x, z1: box.max.z });
const within = (x, z, rect, padding = 0) => x >= rect.x0 - padding && x <= rect.x1 + padding
  && z >= rect.z0 - padding && z <= rect.z1 + padding;

function hash(index) {
  let bits = Math.imul(index ^ (index >>> 16), 0x45d9f3b);
  bits = Math.imul(bits ^ (bits >>> 16), 0x45d9f3b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 2 ** 32;
}

function noise(seed, time) {
  const step = Math.floor(time);
  return lerp(hash(seed + step), hash(seed + step + 1), smoothstep(time - step, 0, 1)) * 2 - 1;
}

function placeFireflies({ ground, solids, blockers, trees, pond }) {
  const terrain = ground.map(slab => ({ ...bounds(surfaceBounds(slab)), top: slab.at[1] + slab.size[1] / 2,
    isPaved: slab.color === PAVERS || slab.color === LIGHT_PAVERS }));
  const lawns = terrain.filter(lawn => !lawn.isPaved).map(lawn => ({
    ...lawn,
    clear: [...solids, ...terrain.filter(other => other !== lawn && (other.isPaved ? other.top >= lawn.top : other.top > lawn.top)),
      ...blockers.filter(box => box.max.y >= lawn.top + HEIGHT).map(bounds)], // low props and the water body are flown over
    trees: trees.filter(([x, , z]) => within(x, z, lawn)),
    hasPond: pond && within(pond.x, pond.z, lawn)
  }));
  const flies = [], clusters = [];
  let sequence = 13;
  const random = () => hash(sequence++);
  const canFly = (x, z, lawn) => within(x, z, lawn, -CLEARANCE)
    && !lawn.clear.some(rect => within(x, z, rect, CLEARANCE));

  // Give each lawn a turn. Scatter in patches around water, at woodland edges and in open grass.
  for (let attempt = 0; lawns.length && flies.length < COUNT && attempt < COUNT; attempt++) {
    const lawn = lawns[attempt % lawns.length];
    const preferPond = lawn.hasPond && attempt < lawns.length * WATER_CLUSTERS;
    const tree = attempt % 3 !== 2 && lawn.trees[Math.floor(random() * lawn.trees.length)];
    for (let trial = 0; trial < 32; trial++) {
      const angle = random() * 2 * Math.PI;
      const spread = lerp(1.7, 3.5, random());
      let x = lerp(lawn.x0, lawn.x1, random()), z = lerp(lawn.z0, lawn.z1, random());
      if (preferPond && trial < 16) {
        const reach = random() * 0.8; // over the water and its rim
        x = pond.x + Math.cos(angle) * pond.rx * reach;
        z = pond.z + Math.sin(angle) * pond.rz * reach;
      } else if (tree && trial < 16) {
        x = tree[0] + Math.cos(angle) * spread;
        z = tree[2] + Math.sin(angle) * spread;
      }
      if (!canFly(x, z, lawn) || clusters.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < (preferPond && trial < 16 ? 1.5 : 3.5))) continue;
      clusters.push([x, z]);
      const size = (preferPond && trial < 16 ? 8 : 4) + Math.floor(random() * 6);
      for (let tries = 0, placed = 0; placed < size && flies.length < COUNT && tries < size * 5; tries++) {
        const heading = random() * 2 * Math.PI, distance = 2.4 * Math.sqrt(random());
        const fx = x + Math.cos(heading) * distance, fz = z + Math.sin(heading) * distance;
        if (!canFly(fx, fz, lawn)) continue;
        flies.push({ x: fx, y: lawn.top + HEIGHT, z: fz, seed: Math.floor(random() * 2 ** 31),
          rate: lerp(0.13, 0.24, random()), phase: random(), period: lerp(4, 8, random()) });
        placed++;
      }
      break;
    }
  }
  return flies;
}

/** A single art-pixel point batch and its matching diffuse emitters. Habitat is in world metres. */
export function createFireflies(scene) {
  const geometry = new THREE.BufferGeometry();
  const positions = new THREE.BufferAttribute(new Float32Array(COUNT * 3), 3).setUsage(THREE.DynamicDrawUsage);
  const intensities = new THREE.BufferAttribute(new Float32Array(COUNT), 1).setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute('position', positions);
  geometry.setAttribute('intensity', intensities);
  geometry.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({
    uniforms: { glow: { value: new THREE.Color(COLOUR) } },
    vertexShader: /* glsl */ `
      attribute float intensity;
      varying float vIntensity;
      void main() {
        vIntensity = intensity;
        gl_PointSize = 4.0;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 glow;
      varying float vIntensity;
      void main() {
        vec2 pixel = abs(floor(gl_PointCoord * 4.0) - 1.5);
        bool core = max(pixel.x, pixel.y) < 1.0;
        float light = core ? 1.0 : pixel.x + pixel.y < 2.5 ? 0.2 : 0.06;
        gl_FragColor = vec4(glow, light * vIntensity);
        #include <colorspace_fragment>
      }`,
    depthWrite: false, transparent: true, blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(geometry, material);
  points.name = 'fireflies';
  points.frustumCulled = false;
  points.visible = false;
  scene.add(points);

  const moving = new Float32Array(COUNT * 4);
  const lightPositions = new THREE.DataTexture(moving, COUNT, 1, THREE.RGBAFormat, THREE.FloatType);
  lightPositions.needsUpdate = true;
  const right = new THREE.Vector3(), up = new THREE.Vector3(), point = new THREE.Vector3();
  const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)');
  let flies = [], sources = [];

  function setHabitat(habitat) {
    flies = placeFireflies(habitat);
    // Reserve enough room in the shared light grid for the full wander, including the texel snap.
    const footprint = FIREFLY_LIGHT_RADIUS + Math.SQRT2 * CLEARANCE;
    sources = flies.map(({ x, y, z }, motionIndex) => ({
      ...localSource([x, y, z], footprint, COLOUR, 0.28, LIGHT_GAIN.firefly), motionIndex
    }));
  }

  function update(elapsed, sunElevation, { quaternion, density, width, height }) {
    const dusk = 1 - smoothstep(sunElevation, CIVIL_TWILIGHT_END, 0);
    points.visible = false;
    geometry.setDrawRange(0, 0);
    if (!dusk || !flies.length) return 0;

    const time = still?.matches ? 0 : elapsed;
    right.set(1, 0, 0).applyQuaternion(quaternion);
    up.set(0, 1, 0).applyQuaternion(quaternion);
    // The camera is snapped to the grid origin. An even-sized target puts its centre between texels.
    const offsetX = width % 2 ? 0 : 0.5, offsetY = height % 2 ? 0 : 0.5;
    moving.fill(0);
    let visible = 0;
    for (const [index, fly] of flies.entries()) {
      const { x, y, z, seed, rate, period, phase } = fly;
      const rhythm = time / period + phase + 0.07 * noise(seed, time * 0.16);
      const blink = rhythm - Math.floor(rhythm);
      const strength = dusk * smoothstep(blink, 0.05, 0.23) * (1 - smoothstep(blink, 0.55, 0.77));
      if (strength <= 0) continue;
      const wanderTime = time * rate;
      point.set(x + WANDER * noise(seed + 11, wanderTime), y + 0.18 * noise(seed + 997, wanderTime),
        z + WANDER * noise(seed + 2017, wanderTime));
      const tx = right.dot(point) * density - offsetX, ty = up.dot(point) * density - offsetY;
      point.addScaledVector(right, (Math.round(tx) - tx) / density).addScaledVector(up, (Math.round(ty) - ty) / density);
      positions.setXYZ(visible, point.x, point.y, point.z);
      intensities.setX(visible, strength);
      moving[index * 4] = point.x;
      moving[index * 4 + 1] = point.y;
      moving[index * 4 + 2] = point.z;
      moving[index * 4 + 3] = strength;
      visible++;
    }
    positions.needsUpdate = intensities.needsUpdate = lightPositions.needsUpdate = true;
    geometry.setDrawRange(0, visible);
    points.visible = visible > 0;
    return Number(points.visible);
  }

  return { setHabitat, update, lightPositions, get sources() { return sources; } };
}
