// The courtyard brazier's fire and its light. The flame follows t3ssel8r's procedural pixel-art fire
// (erQ8): a leaning teardrop with a hooked tip, a dark-red outline, a low yellow core, tongues that break off
// above and single-pixel embers, each part stepped at its own frame rate like hand animation, in four flat
// colours inside a crisp silhouette, drawn by the fragment shader of one camera-facing quad. Its local light
// reaches the rim, lawn and benches. The flame and light flicker together, and hold still under reduced motion.
import * as THREE from 'three';
import { LIGHT_GAIN, localSource } from '../scene/local-lights.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FLAME_WIDTH = 1.1, FLAME_HEIGHT = 1.5; // metres, the quad the flame lives in
const FLAME_BASE = 1.02; // above the lawn: the foot of the flame on the coals, at the rim's top
// Above the rim, so its top catches the fire; the benches' inner faces look at it more squarely than the lawn does.
// Linear falloff, tuned so the rim top lights orange without burning to white, the bench faces mid, the lawn
// at the ring low.
const LIGHT_HEIGHT = 1.3;
const LIGHT_COLOUR = '#ffae55';
const LIGHT_INTENSITY = 5.7;
const LIGHT_REACH = 3.9; // metres: the light reaches the outer edges of the bench ring
const RIM_STRENGTH = 0.55;
const BED_RADIUS = 0.44, BED_HEIGHT = 1.0; // the glowing coal bed inside the bowl's rim (tools/blender/brazier.py)
// The rim's flat octagonal top (tools/blender/brazier.py), which the fire tints a saturated orange at night.
const RIM_INNER = 0.47, RIM_OUTER = 0.6, RIM_TOP = 1.033;
const DAY_GLOW = 0.12; // share of the night light left by day: the fire burns, but the sun drowns its pool
const FLICKER_STEPS_PER_SECOND = 8;
/** How far the flicker moves the light, as a share of its level. */
export const FIRE_FLICKER = 0.18;

const hash = (n) => { const s = Math.sin(n * 12.9898) * 43758.5453; return s - Math.floor(s); };

/**
 * The fire's light level: DAY_GLOW by day, 1 at night, flickering in held steps (none with reduced motion).
 * @param {number} night 0 by day, 1 at night (dusk in between)
 * @param {number} seconds the clock of the animation
 * @param {boolean} isStill reduced motion
 */
export function fireGlow(night, seconds, isStill) {
  const level = DAY_GLOW + (1 - DAY_GLOW) * night;
  if (isStill) return level;
  return level * (1 + FIRE_FLICKER * (2 * hash(Math.floor(seconds * FLICKER_STEPS_PER_SECOND)) - 1));
}

// One mesh, one draw: the flame quad (0), the coal bed (1) and the lit rim top (2).
const VERTEX = /* glsl */ `
uniform vec3 camRight, camUp;
attribute float aPart;
varying vec2 vUv; varying float vPart;
void main() {
  vUv = uv; vPart = aPart;
  vec3 base = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  // The flame stands upright like a sprite: camera right across, world up the height, so it never leans with the view.
  // Nudged toward the camera past the coals (their front would bury the flame's round foot), not past the rim.
  vec3 world = aPart > 0.5 ? (modelMatrix * vec4(position, 1.0)).xyz
    : base + camRight * position.x + vec3(0.0, 1.0, 0.0) * position.y + cross(camRight, camUp) * 0.3;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform float time, density; uniform vec2 size;
uniform vec3 cCore, cBody, cRim, cEmber, cCoal, cGlow, cGlowDim, cRimLit; uniform float rimStrength;
varying vec2 vUv; varying float vPart;
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
// Half-width of a teardrop at height y: a low round belly r wide and 0.7 r tall, then convex shoulders to a point at h.
float halfWidth(float y, float r, float h) {
  float belly = 0.7 * r;
  if (y < 0.0 || y > h) return -1.0;
  if (y < belly) return r * sqrt(max(1.0 - (belly - y) * (belly - y) / (belly * belly), 0.0));
  return r * (1.0 - pow((y - belly) / (h - belly), 2.4));
}
// The flame's spine at height y: a lean that grows upwards, and a tip that curls back over it, like a comma.
float spine(float y, float h, float lean, float hook) {
  float t = clamp(y / h, 0.0, 1.0);
  return lean * t * t * h * 0.7 - hook * smoothstep(0.6, 1.0, t) * h * 0.4;
}
void main() {
  if (vPart > 1.5) {
    // The rim's top, lit by the fire: added orange that also covers part of the stone, so it reads saturated.
    gl_FragColor = vec4(cRimLit * rimStrength * 1.1, 0.9 * rimStrength);
    #include <colorspace_fragment>
    return;
  }
  if (vPart > 0.5) {
    // The coal bed: a calm charcoal slab whose glow rises in three steps toward the flame's foot, with a handful
    // of ember pixels that wink on sixes.
    float cells = ${(2 * BED_RADIUS).toFixed(2)} * density;
    vec2 cell = floor(vUv * cells);
    float d = length((cell + 0.5) / cells - 0.5) * 2.0;
    if (length(vUv - 0.5) > 0.5) discard;
    vec3 bed = d < 0.3 ? cGlow : d < 0.6 ? cGlowDim : cCoal;
    for (int i = 0; i < 6; i++) {
      float fi = float(i) + 60.0;
      vec2 at = floor((0.5 + 0.6 * vec2(hash(fi) - 0.5, hash(fi + 1.0) - 0.5)) * cells);
      if (cell == at && hash(fi + floor(time * 6.0) * 3.0) > 0.25) bed = hash(fi + 2.0) > 0.6 ? cCore : cEmber;
    }
    gl_FragColor = vec4(bed, 1.0);
    #include <colorspace_fragment>
    return;
  }
  vec2 p = (vUv - vec2(0.5, 0.0)) * size;
  float pixel = 1.0 / density;
  // Three clocks, as hand animation: core on eights, flame and tongues on twelves, embers on sixes.
  float frame = floor(time * 12.0);
  float tCore = floor(time * 8.0) / 8.0, tFlame = frame / 12.0, tEmber = floor(time * 6.0) / 6.0;
  float lean = 0.55 + 0.35 * sin(tFlame * 1.3) + 0.15 * (hash(frame) - 0.5);
  float hook = lean * (0.9 + 0.2 * sin(tFlame * 2.1));
  float r = 0.22, h = 1.0 + 0.08 * (hash(frame + 3.0) - 0.5);
  // A hand-drawn edge: the width breathes row by row, held between frames.
  float hw = halfWidth(p.y, r, h) * (1.0 + 0.06 * sin(p.y * 22.0 - tFlame * 9.0));
  float d = abs(p.x - spine(p.y, h, lean, hook)) - hw; // below 0 inside, in metres
  vec3 colour;
  if (hw > 0.0 && d < 0.0) {
    // The core: a smaller teardrop of the same body, low, about half the flame's height, inside an orange margin.
    float coreH = 0.5 * h * (1.0 + 0.06 * sin(tCore * 3.0));
    float core = abs(p.x - 0.85 * spine(p.y, h, lean, hook)) - halfWidth(p.y - 0.02, 0.6 * r, coreH);
    if (d > -2.2 * pixel) colour = cRim; // the outline: always there, 2 art pixels
    else if (core < 0.0 && halfWidth(p.y - 0.02, 0.6 * r, coreH) > 0.0 && d < -3.2 * pixel) colour = cCore;
    else colour = cBody;
  } else {
    // Tongues break off the tip and trail above it as a short chain, carrying on its curl and shrinking; then embers.
    bool isTongue = false, isEmber = false;
    float tip = spine(h, h, lean, hook);
    for (int i = 0; i < 3; i++) {
      float fi = float(i);
      float life = fract(tFlame * 0.8 + fi / 3.0);
      vec2 c = vec2(tip - hook * life * 0.1, h - 0.02 + life * 0.3);
      float size = mix(1.8, 0.9, life) * pixel;
      if (length((p - c) / vec2(1.0, 1.5)) < size || length((p - c - vec2(0.9, 1.7) * pixel) / vec2(1.0, 1.5)) < 0.8 * size) isTongue = true;
    }
    for (int i = 0; i < 6; i++) {
      float fi = float(i) + 40.0;
      float life = fract(tEmber * (0.25 + 0.15 * hash(fi)) + hash(fi + 2.0));
      vec2 c = vec2((hash(fi + 9.0) - 0.5) * 0.3 + sin(life * 6.0 + fi) * 0.08, 0.35 + life * (size.y - 0.4));
      if (life < 0.85 && abs(p.x - c.x) < 0.55 * pixel && abs(p.y - c.y) < 0.55 * pixel) isEmber = true;
    }
    if (isTongue) colour = cRim;
    else if (isEmber) colour = cEmber;
    else discard;
  }
  gl_FragColor = vec4(colour, 1.0);
  #include <colorspace_fragment>
}`;

/**
 * The flame quad and the fire's light, standing at the brazier.
 * @param {number[]} at [x, y, z] of the lawn under the brazier
 * @param {{ time: { value: number }, density: { value: number }, camRight: { value: THREE.Vector3 }, camUp: { value: THREE.Vector3 } }} common the roof's shared uniforms
 */
export function createBrazierFire([x, y, z], common) {
  const material = new THREE.ShaderMaterial({
    uniforms: {
      time: common.time, density: common.density, camRight: common.camRight, camUp: common.camUp,
      size: { value: new THREE.Vector2(FLAME_WIDTH, FLAME_HEIGHT) },
      cCore: { value: new THREE.Color('#ffd84a') }, cBody: { value: new THREE.Color('#ff8f1f') },
      cRim: { value: new THREE.Color('#c8263a') }, cEmber: { value: new THREE.Color('#ff4a2a') },
      rimStrength: { value: 0 }, cCoal: { value: new THREE.Color('#2a1d1a') },
      cGlow: { value: new THREE.Color('#b8401c') }, cGlowDim: { value: new THREE.Color('#5a1f17') }, cRimLit: { value: new THREE.Color('#ff7a22') }
    },
    vertexShader: VERTEX, fragmentShader: FRAGMENT,
    // The flame covers what is behind it. The rim highlight partly blends with the stone.
    transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor
  });
  const quad = new THREE.PlaneGeometry(FLAME_WIDTH, FLAME_HEIGHT).translate(0, FLAME_HEIGHT / 2, 0);
  quad.setAttribute('aPart', new THREE.Float32BufferAttribute([0, 0, 0, 0], 1));
  const bed = new THREE.PlaneGeometry(2 * BED_RADIUS, 2 * BED_RADIUS).rotateX(-Math.PI / 2).translate(0, BED_HEIGHT - FLAME_BASE, 0);
  bed.setAttribute('aPart', new THREE.Float32BufferAttribute([1, 1, 1, 1], 1));
  const rim = new THREE.RingGeometry(RIM_INNER, RIM_OUTER, 8).rotateX(-Math.PI / 2).translate(0, RIM_TOP - FLAME_BASE, 0);
  rim.setAttribute('aPart', new THREE.Float32BufferAttribute(new Array(rim.attributes.position.count).fill(2), 1));
  // The bed before the flame: nothing here writes depth, so the later triangles cover the earlier ones.
  const flame = new THREE.Mesh(mergeGeometries([bed, rim, quad]), material);
  flame.name = 'roof-brazier-fire';
  flame.position.set(x, y + FLAME_BASE, z);
  flame.geometry.boundingSphere = new THREE.Sphere(undefined, Math.hypot(FLAME_WIDTH / 2, FLAME_HEIGHT)); // the shader turns the quad to the camera
  const source = localSource([x, y + LIGHT_HEIGHT, z], LIGHT_REACH, LIGHT_COLOUR, LIGHT_INTENSITY, LIGHT_GAIN.fire);
  return {
    flame, source,
    /** @param {number} night 0 by day, 1 at night @param {boolean} isStill reduced motion */
    update(night, isStill) {
      const glow = fireGlow(night, common.time.value, isStill);
      material.uniforms.rimStrength.value = RIM_STRENGTH * glow;
      return glow;
    }
  };
}
