// The light of the Santuario dei round (zone 10), after t3ssel8r's stone, light and fire. By day dull stone: the
// monolith's runes and the ritual circle on its floor are barely darker cuts, the candles burn small. At night only
// the rune grooves glow purple (a bright core and a soft halo), the face stays dark stone; a low purple light,
// falling off fast, is the zone's main light; the circle's rings and glyphs glow a fainter purple; the candle
// flames (erQ8's procedural fire, at candle scale) each lay a small warm pool on the stone; purple dust rises round
// the monolith (0xJq's motes, one art pixel each). Two draws: everything that glows in one mesh, and the dust;
// the light costs none.
import * as THREE from 'three';
import { LIGHT_GAIN, localSource } from '../scene/local-lights.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { CANDLE_WICKS } from '../scene/roof-shrine.js';
import { modelParts, organicAssets } from '../scene/organic.js';

const GLOW_PERIOD = 6.3;
const ANSWER_GAIN = 0.65;
// The runes' light: low, just in front of the monolith's foot, so it grazes the face and lights the floor near it,
// falling off before the circle's edge. Always in the scene (dark by day), so the light count never changes.
const RUNE_LIGHT = { colour: '#7458ff', intensity: 2.4, distance: 3.6, height: 0.3, forward: 0.55 };
const COLOURS = {
  rune: { day: new THREE.Color('#4a4452'), night: new THREE.Color('#e2c4ff') },
  halo: new THREE.Color('#8a5cff'),
  circle: { day: new THREE.Color('#4f4a58'), night: new THREE.Color('#7a54c8') }
};
const DUST = { count: 40, inner: 0.7, outer: 3.0, rise: 2.6, colour: '#c8a4ff' };
const FLAME = { width: 0.12, height: 0.2 }; // metres: the quad each candle flame lives in
const POOL = { radius: 0.38, lift: 0.006 }; // the candles' warm pool on the stone

// What each piece of the glow mesh is (attribute aKind).
const KIND = { flame: 0, pool: 1, circle: 2, halo: 3, rune: 4 };

const VERTEX = /* glsl */ `
uniform vec3 camRight, camUp;
attribute float aKind, aSeed; attribute vec3 aAt;
varying vec2 vUv; varying vec3 vWorld; varying float vKind, vSeed; varying vec3 vAt;
void main() {
  vUv = uv; vKind = aKind; vSeed = aSeed; vAt = aAt;
  // A flame stands upright like a sprite at its wick (aAt); everything else is already in world space.
  vWorld = aKind < 0.5 ? aAt + vec3(0.0, 0.015, 0.0) + camRight * position.x + vec3(0.0, 1.0, 0.0) * position.y + cross(camRight, camUp) * 0.05 : position;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const FRAGMENT = /* glsl */ `
uniform float time, density, night;
uniform vec3 circleAt, cCircle, cRune, cHalo, cCore, cBody, cRim, cPool;
varying vec2 vUv; varying vec3 vWorld; varying float vKind, vSeed; varying vec3 vAt;
float hash(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
float segment(vec2 p, vec2 a, vec2 b) { vec2 ab = b - a; return length(p - a - ab * clamp(dot(p - a, ab) / dot(ab, ab), 0.0, 1.0)); }
// Half-width of a teardrop at height y: a round belly r wide, then shoulders to a point at h.
float halfWidth(float y, float r, float h) {
  float belly = 0.7 * r;
  if (y < 0.0 || y > h) return -1.0;
  if (y < belly) return r * sqrt(max(1.0 - (belly - y) * (belly - y) / (belly * belly), 0.0));
  return r * (1.0 - pow((y - belly) / (h - belly), 1.4));
}
void main() {
  float pixel = 1.0 / density;
  vec4 colour;
  if (vKind > 3.5) colour = vec4(cRune, 1.0); // the rune's groove: its bright core
  else if (vKind > 2.5) colour = vec4(cHalo * 0.7 * night, 0.55 * night); // the soft glow round it
  else if (vKind > 1.5) {
    // The ritual circle: two outer rings, twelve glyphs, an inner ring, each line one art pixel wide.
    vec2 vLocal = vWorld.xz - circleAt.xz;
    float r = length(vLocal);
    bool isLine = abs(r - 2.66) < 0.5 * pixel || abs(r - 2.54) < 0.5 * pixel || abs(r - 1.3) < 0.5 * pixel;
    // Twelve glyphs round the band between the rings: a stem and a few strokes on a three-by-three lattice.
    float a = atan(vLocal.y, vLocal.x), cells = 12.0;
    float id = floor(a / 6.2831853 * cells + 0.5);
    vec2 p = vec2(r * (a - id * 6.2831853 / cells), r - 1.92) / 0.14; // lattice units, about 0.14 m
    if (r > 1.6 && r < 2.25 && abs(p.x) < 1.2) {
      vec2 c[8]; vec2 d[8];
      c[0] = vec2(0.0, -1.0); d[0] = vec2(0.0, 1.0);   // the stem
      c[1] = vec2(-1.0, 1.0); d[1] = vec2(1.0, 1.0);   // top
      c[2] = vec2(-1.0, -1.0); d[2] = vec2(1.0, -1.0); // bottom
      c[3] = vec2(0.0, 1.0); d[3] = vec2(1.0, 0.0);    // a flag
      c[4] = vec2(0.0, 0.0); d[4] = vec2(-1.0, -1.0);  // a leg
      c[5] = vec2(-1.0, 0.0); d[5] = vec2(1.0, 0.0);   // the bar
      c[6] = vec2(0.0, 0.0); d[6] = vec2(1.0, 1.0);    // an arm
      c[7] = vec2(-1.0, 1.0); d[7] = vec2(-1.0, -1.0); // a side
      for (int k = 0; k < 8; k++) {
        if ((k == 0 || hash(id * 13.0 + float(k)) > 0.62) && segment(p, c[k], d[k]) * 0.14 < 0.5 * pixel) isLine = true;
      }
    }
    if (!isLine) discard;
    colour = vec4(cCircle, 1.0);
  } else if (vKind > 0.5) {
    // The candles' warm pool on the stone, in three hard steps, covering a little of the stone so it reads warm.
    float d = length(vWorld.xz - vAt.xz) / ${POOL.radius.toFixed(2)};
    if (d > 1.0) discard;
    float band = (d < 0.35 ? 1.0 : d < 0.7 ? 0.55 : 0.25) * night;
    colour = vec4(cPool * band * 0.45, 0.2 * band);
  } else {
    // A candle flame, erQ8 at candle scale: dark-red outline, orange body, a low yellow core, a tongue breaking off
    // the tip; height and lean stepped on twelves, each wick on its own phase, in whole art pixels.
    vec2 p = floor((vUv - vec2(0.5, 0.0)) * vec2(${FLAME.width}, ${FLAME.height}) * density) * pixel + 0.5 * pixel;
    float frame = floor(time * 12.0 + vSeed * 7.0);
    float h = 0.1 + 0.022 * hash(frame + vSeed * 31.0), r = 0.032;
    float lean = 0.02 * (hash(frame * 1.7 + vSeed) - 0.5) * clamp(p.y / h, 0.0, 1.0);
    float hw = halfWidth(p.y, r, h);
    float d = abs(p.x - lean) - hw;
    float life = fract(time * 2.0 + vSeed * 3.0); // a tongue rising off the tip and gone
    vec2 tongue = vec2(lean * 1.5, h + (1.0 + floor(life * 4.0)) * pixel);
    if (hw > 0.0 && d < 0.0) {
      bool isCore = p.y < 0.5 * h && d < -1.5 * pixel;
      colour = vec4(d > -pixel ? cRim : isCore ? cCore : cBody, 1.0);
    } else if (life < 0.75 && abs(p.x - tongue.x) < 0.6 * pixel && abs(p.y - tongue.y) < 0.6 * pixel) colour = vec4(cRim, 1.0);
    else discard;
  }
  gl_FragColor = colour;
  #include <colorspace_fragment>
}`;

/**
 * One piece of the glow mesh: its positions and uvs, with what it is and where it stands.
 * @param {THREE.BufferGeometry} geometry
 * @param {number} kind a KIND
 * @param {number[]} at a flame's wick or a pool's centre
 * @param {number} seed
 */
function piece(geometry, kind, at = [0, 0, 0], seed = 0) {
  const flat = geometry.index ? geometry.toNonIndexed() : geometry;
  const count = flat.attributes.position.count;
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', flat.attributes.position.clone());
  out.setAttribute('uv', flat.attributes.uv ? flat.attributes.uv.clone() : new THREE.BufferAttribute(new Float32Array(count * 2), 2));
  out.setAttribute('aKind', new THREE.BufferAttribute(new Float32Array(count).fill(kind), 1));
  out.setAttribute('aSeed', new THREE.BufferAttribute(new Float32Array(count).fill(seed), 1));
  out.setAttribute('aAt', new THREE.BufferAttribute(new Float32Array(Array.from({ length: count }, () => at).flat()), 3));
  return out;
}

/**
 * Builds the shrine's glowing runes, ritual circle, candle flames and their pools, purple dust and light.
 * @param {{ monolith: { x: number, y: number, z: number, rotY: number }, circle: { x: number, y: number, z: number, radius: number },
 *   lanterns: number[][], wicks: number[][] }} sanctuary from roofScenery
 * @param {Record<string, { value: any }>} water the roof's shared uniforms (time, density, camera axes)
 * @param {(mesh: THREE.Mesh, options?: { isInked?: boolean }) => THREE.Mesh} add puts a mesh in the roof group
 */
export function createShrineLight({ monolith, circle, wicks, lanterns }, water, add) {
  const pieces = [piece(new THREE.CircleGeometry(circle.radius, 48).rotateX(-Math.PI / 2).translate(circle.x, circle.y + 0.004, circle.z), KIND.circle)];
  // The runes: their own models on the monolith's origin, the halo first so the core draws over it.
  if (organicAssets()) {
    const onMonolith = new THREE.Matrix4().compose(new THREE.Vector3(monolith.x, monolith.y, monolith.z),
      new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), monolith.rotY), new THREE.Vector3(1, 1, 1));
    pieces.push(piece(modelParts('shrine_runes_halo')[0].geometry.clone().applyMatrix4(onMonolith), KIND.halo));
    pieces.push(piece(modelParts('shrine_runes')[0].geometry.clone().applyMatrix4(onMonolith), KIND.rune));
  }
  // Each candle cluster's pool, centred under its wicks, then a flame on every wick.
  for (let i = 0; i < wicks.length; i += CANDLE_WICKS.length) {
    const cluster = wicks.slice(i, i + CANDLE_WICKS.length);
    const centre = [0, 2].map(k => cluster.reduce((sum, w) => sum + w[k], 0) / cluster.length);
    pieces.push(piece(new THREE.CircleGeometry(POOL.radius, 16).rotateX(-Math.PI / 2).translate(centre[0], circle.y + POOL.lift, centre[1]), KIND.pool, [centre[0], circle.y, centre[1]]));
  }
  wicks.forEach((wick, i) => pieces.push(piece(new THREE.PlaneGeometry(FLAME.width, FLAME.height).translate(0, FLAME.height / 2, 0), KIND.flame, wick, i * 0.37 % 1)));

  const nightness = { value: 0 };
  const uniforms = {
    time: water.time, density: water.density, camRight: water.camRight, camUp: water.camUp, night: nightness,
    circleAt: { value: new THREE.Vector3(circle.x, circle.y, circle.z) }, cCircle: { value: COLOURS.circle.day.clone() },
    cRune: { value: COLOURS.rune.day.clone() }, cHalo: { value: COLOURS.halo },
    cCore: { value: new THREE.Color('#fff2a8') }, cBody: { value: new THREE.Color('#ffa63d') }, cRim: { value: new THREE.Color('#b8322a') },
    cPool: { value: new THREE.Color('#ffb060') }
  };
  // Premultiplied: the flames, runes and lines are opaque (alpha 1), the halo and the pools add light over the stone.
  const glow = new THREE.Mesh(mergeGeometries(pieces), new THREE.ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false,
    blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor
  }));
  glow.name = 'shrine-glow';
  // The shader stands the flames at their wicks: the bounds are those of the pieces in world space, with the wicks.
  const bounds = pieces.slice(0, pieces.length - wicks.length).reduce((box, { attributes }) => box.union(new THREE.Box3().setFromBufferAttribute(/** @type {THREE.BufferAttribute} */ (attributes.position))), new THREE.Box3());
  for (const wick of wicks) bounds.expandByPoint(new THREE.Vector3(...wick));
  glow.geometry.boundingSphere = bounds.expandByScalar(2 * FLAME.height).getBoundingSphere(new THREE.Sphere());
  add(glow);

  const runeAt = [monolith.x + Math.sin(monolith.rotY) * RUNE_LIGHT.forward, monolith.y + RUNE_LIGHT.height,
    monolith.z + Math.cos(monolith.rotY) * RUNE_LIGHT.forward];
  const sources = [localSource(runeAt, RUNE_LIGHT.distance, RUNE_LIGHT.colour, RUNE_LIGHT.intensity, LIGHT_GAIN.shrine),
    ...lanterns.map(at => localSource(at, 2.2, '#ffc276', 0.65, LIGHT_GAIN.shrine)),
    ...wicks.map(at => localSource(at, 1.15, '#ffb060', 0.2, LIGHT_GAIN.shrine))];

  // Dust: one art pixel each, rising slowly round the monolith on seeded paths and starting over at the top.
  const seeds = Array.from({ length: DUST.count }, (_, i) => {
    const h = (n) => { const x = Math.sin(i * 12.9898 + n * 78.233) * 43758.5453; return x - Math.floor(x); };
    return [h(1) * Math.PI * 2, DUST.inner + h(2) * (DUST.outer - DUST.inner), h(3) * DUST.rise, 0.1 + h(4) * 0.16];
  });
  const positions = new Float32Array(DUST.count * 3);
  const dust = new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(positions, 3)),
    new THREE.PointsMaterial({ color: DUST.colour, size: 1, sizeAttenuation: false }));
  dust.name = 'shrine-dust';
  dust.frustumCulled = false;
  add(/** @type {any} */ (dust));

  return {
    sources,
    /** @param {number} darkness 0 by day, 1 at night @param {number} time roof shader time @param {number} answer one-shot ritual response */
    update(darkness, time, answer = 0) {
      const pulse = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * time / GLOW_PERIOD), 2);
      const idle = darkness * (0.85 + 0.15 * pulse);
      nightness.value = idle + ANSWER_GAIN * answer;
      uniforms.cRune.value.copy(COLOURS.rune.day).lerp(COLOURS.rune.night, idle).multiplyScalar(1 + .18 * answer);
      uniforms.cCircle.value.copy(COLOURS.circle.day).lerp(COLOURS.circle.night, darkness * (0.8 + 0.2 * pulse))
        .lerp(COLOURS.rune.night, ANSWER_GAIN * answer);
      dust.visible = darkness > 0.5;
      if (!dust.visible) return nightness.value;
      seeds.forEach(([angle, radius, phase, speed], i) => {
        const y = (phase + time * speed) % DUST.rise;
        positions.set([monolith.x + Math.cos(angle + y * 0.3) * radius, monolith.y + 0.15 + y, monolith.z + Math.sin(angle + y * 0.3) * radius], i * 3);
      });
      dust.geometry.attributes.position.needsUpdate = true;
      return nightness.value;
    }
  };
}
