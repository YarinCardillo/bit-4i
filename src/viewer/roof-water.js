// Water, mirror and light shaders of the roof, from the throwaway outdoor trial:
// translucent banded water with a mirrored copy of what stands by it, a pass that draws that mirror
// through the scene's own snapped camera, and the banded halo of a lantern.
import * as THREE from 'three';

// Shared by the garden pond and the fountain's upper bowl. Mirror and bank shape belong to the pond mesh.
const POND_SURFACE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float pondWiggle(float row, float t) {
  return floor(sin(row * 0.7 + t * 2.3) * 1.5 + 0.5);
}
vec3 pondBed(float edge, vec2 cell) {
  // Flat bands of depth: turquoise by the bank, blue grey further in, darkest in the middle.
  vec3 colour = cCore;
  if (edge < 1.5) colour = cDeep;
  if (edge < 0.85) colour = cMid;
  if (edge < 0.35) colour = cShallow;
  // The bed, seen through the water: blotches of darker ground.
  float blot = hash(floor(cell / 5.0));
  if (blot > 0.5) colour = mix(colour, cBedDark, 0.5);
  return colour;
}
vec3 pondHighlights(vec3 colour, float edge, float depthEdge, float u, float row, float wiggle, float t) {
  // Sparse short dashes that drift and wiggle.
  vec2 drift = vec2(floor(u) - floor(t * 1.2) + wiggle, row);
  vec2 id = floor(vec2(drift.x / 22.0, drift.y / 9.0));
  if (hash(id) > 0.75 && depthEdge > 0.25) {
    float x0 = floor(hash(id + 3.1) * 17.0), y0 = floor(hash(id + 1.3) * 9.0), dash = 2.0 + floor(hash(id + 7.7) * 3.0);
    vec2 local = vec2(mod(drift.x, 22.0), mod(drift.y, 9.0));
    if (abs(local.y - y0) < 0.5 && local.x >= x0 && local.x < x0 + dash) colour = vec3(0.92, 0.97, 0.98);
  }
  // One art pixel of light where the water meets the ground.
  if (edge < 1.0 / density) colour = cFoam;
  return colour;
}`;

// Water in the manner of the reference: translucent and muted, the bed seen through it and shifted
// row by row in whole art pixels, a mirrored copy of what stands by it, a one-pixel line at the bank
// and a few short white dashes. The bed and the dashes sit on the camera plane's pixel grid.
export function waterMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
varying vec2 vUnit; varying vec3 vWorld;
void main() { vUnit = position.xz; vWorld = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0); }`,
    fragmentShader: /* glsl */ `
uniform sampler2D tMirror;
uniform vec2 resolution, radii, towardCamera;
uniform vec3 camRight, camUp, cFoam, cShallow, cMid, cDeep, cCore, cBedDark, cWall, cGlow, tint;
uniform float time, density, night, wallOn, mirrorOn;
varying vec2 vUnit; varying vec3 vWorld;
${POND_SURFACE}
void main() {
  float len = length(vUnit);
  float angle = atan(vUnit.y, vUnit.x);
  float bank = 1.0 + 0.10 * sin(2.0 * angle + 0.6) + 0.07 * sin(3.0 * angle + 2.1) + 0.04 * sin(5.0 * angle + 4.0);
  if (len > bank) discard;
  // Metres to the bank; the ellipse gradient turns the unit circle into metres.
  float edge = (bank - len) / (length(vUnit / (radii * radii)) / max(len, 0.0001));
  vec2 outward = normalize(vUnit / (radii * radii) + vec2(0.0001));
  float t = floor(time * 3.0) / 3.0; // the water moves on twos-and-threes, never smoothly
  float u = dot(vWorld, camRight) * density, v = dot(vWorld, camUp) * density;
  float row = floor(v);
  float wiggle = pondWiggle(row, t);
  vec2 cell = vec2(floor(u) + wiggle, row);

  vec3 colour = pondBed(edge, cell);

  // The mirror: the same screen pixel, shifted like the bed. More of it away from the bank.
  vec3 mirrored = texture2D(tMirror, (gl_FragCoord.xy + vec2(wiggle, 0.0)) / resolution).rgb;
  colour = mix(colour, mirrored, (0.14 + 0.24 * smoothstep(0.0, 1.8, edge)) * mirrorOn);

  // The pond is a hollow: on the far side the bank's face shows above the water.
  if (wallOn > 0.5 && dot(outward, towardCamera) < -0.25 && edge < 0.3) colour = cWall;

  colour = pondHighlights(colour, edge, edge, u, row, wiggle, t);
  colour += cGlow * night; // lights under the water
  gl_FragColor = vec4(colour * tint, 1.0);
  #include <colorspace_fragment>
}`
  });
}

/**
 * Calm water in the manner of t3ssel8r's water shader and his water shrine: flat colour in at
 * most three bands, no mirror and no blotches; the bed seen through it shifted row by row in whole art pixels
 * (refraction wiggle), a one-art-pixel light line where the water meets the stone behind it, and a few short
 * white dashes. The water is a regular polygon (the opening it fills): `apothem` metres from its centre to each
 * side, `sides` sides, the first side's normal along +x. At night (`night` 1) the bands turn into a glow that is
 * brightest at the centre. The upper bowl uses the pond surface at its own scale. The overflow uses its
 * longitudinal UV to move narrow bright bands down toward the basin.
 */
export function calmWaterMaterial(uniforms) {
  return new THREE.ShaderMaterial({
    uniforms,
    vertexShader: /* glsl */ `
attribute float waterPart;
varying vec2 vLocal, vUv;
varying vec3 vWorld;
varying float vPart;
void main() {
  vLocal = position.xz;
  vUv = uv;
  vPart = waterPart;
  vWorld = (modelMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`,
    fragmentShader: /* glsl */ `
uniform vec2 towardCamera;
uniform vec3 camRight, camUp, tint, cShallow, cDeep, cBed, cLine, cSparkle, cGlowOuter, cGlowMid, cGlowCore;
uniform vec3 cMid, cCore, cBedDark, cFoam;
uniform float time, density, night, apothem, sides, bowlRadius;
varying vec2 vLocal, vUv;
varying vec3 vWorld;
varying float vPart;
${POND_SURFACE}
vec3 fountainColour() {
  float t = floor(time * 3.0) / 3.0; // on twos and threes, never smooth
  if (vPart > 1.5) {
    float streak = step(0.66, fract(vUv.x * 5.0 - t * 1.8));
    return mix(mix(cDeep, cGlowCore, night), cLine, 0.30 + 0.45 * streak);
  }
  float u = dot(vWorld, camRight) * density, v = dot(vWorld, camUp) * density;
  float row = floor(v);
  if (vPart > 0.5) {
    float edge = bowlRadius - length(vLocal);
    float depthEdge = 1.8 * edge / bowlRadius;
    float wiggle = pondWiggle(row, t);
    vec3 day = pondBed(depthEdge, vec2(floor(u) + wiggle, row));
    vec3 glow = depthEdge < 0.7 ? cGlowCore : cGlowCore * 1.25;
    return pondHighlights(mix(day, glow, night), edge, depthEdge, u, row, wiggle, t);
  }
  // Metres to the nearest side, and that side's outward normal.
  float edge = 1e3; vec2 outward = vec2(1.0, 0.0);
  for (int k = 0; k < 8; k++) {
    if (float(k) >= sides) break;
    float a = 6.2831853 * float(k) / sides;
    vec2 n = vec2(cos(a), sin(a));
    float d = apothem - dot(vLocal, n);
    if (d < edge) { edge = d; outward = n; }
  }
  float pixel = 1.0 / density;       // one art pixel, in metres
  float wiggle = floor(sin(row * 0.9 + t * 2.1) * 1.4 + 0.5); // whole art pixels, per row

  // The bed: dressed flagstones in world metres, sampled where the wiggle moved this row.
  vec3 bedAt = vWorld + camRight * wiggle * pixel;
  vec2 cellSize = vec2(0.55, 0.42);
  vec2 g = bedAt.xz / cellSize;
  g.x += floor(g.y) * 0.5;
  vec2 f = fract(g) * cellSize;
  bool seam = min(min(f.x, cellSize.x - f.x), min(f.y, cellSize.y - f.y)) < pixel * 0.9;

  // Day: two bands by depth (lighter near the stone), the bed's seams faintly through the shallow band.
  float shallow = 0.3;
  vec3 day = edge < shallow ? cShallow : cDeep;
  if (seam) day = mix(day, cBed, edge < shallow ? 0.55 : 0.3);
  // Night: three flat bands of glow, brightest at the centre.
  float r = length(vLocal) / apothem;
  vec3 glow = r < 0.42 ? cGlowCore : r < 0.72 ? cGlowMid : cGlowOuter;
  if (seam && r >= 0.42) glow = mix(glow, cBed * 0.4, 0.25);
  vec3 colour = mix(day, glow, night);

  // Sparse short dashes that drift and wiggle.
  vec2 drift = vec2(floor(u) - floor(t * 1.5) + wiggle, row);
  vec2 id = floor(vec2(drift.x / 26.0, drift.y / 11.0));
  if (hash(id) > 0.72 && edge > 2.0 * pixel) {
    float x0 = floor(hash(id + 3.1) * 20.0), y0 = floor(hash(id + 1.3) * 11.0), dash = 2.0 + floor(hash(id + 7.7) * 2.0);
    vec2 local = vec2(mod(drift.x, 26.0), mod(drift.y, 11.0));
    if (abs(local.y - y0) < 0.5 && local.x >= x0 && local.x < x0 + dash) colour = cSparkle;
  }
  // One art pixel of light where the water meets the stone behind it (the sides facing away from the camera;
  // on the near sides the stone in front hides the water's edge).
  if (edge < pixel * 1.2 && dot(outward, towardCamera) < 0.0) colour = cLine;
  return colour;
}
void main() {
  gl_FragColor = vec4(fountainColour() * tint, 1.0);
  #include <colorspace_fragment>
}`
  });
}

export function additive(uniforms, vertexShader, fragmentShader) {
  return new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
}

export const PASS_THROUGH = /* glsl */ `
varying vec2 vUv; varying vec3 vWorld;
void main() { vUv = uv; vWorld = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0); }`;

export const HALO = /* glsl */ `
uniform float time, strength;
uniform vec3 colour, bulbColour;
varying vec2 vUv; varying float vBulb;
void main() {
  bool isBulb = vBulb > 0.0;
  float wobble = isBulb ? 1.0 : 1.0 + 0.05 * sin(floor(time * 7.0) * 3.7);
  vec2 p = (vUv - 0.5) * 2.0 * wobble;
  float falloff = max(0.0, 1.0 - dot(p, p));
  vec3 glow = isBulb ? bulbColour * vBulb : colour * strength;
  gl_FragColor = vec4(glow * falloff * falloff * falloff, 1.0);
  #include <colorspace_fragment>
}`;

// The snapped view differs by float noise between frames that look the same.
const SAME_VIEW = 1e-4;

/**
 * Draws `mirrorScene` (upside down about the water plane) with the scene's own snapped camera into
 * a target the size of the scene's, and feeds it to the water shader.
 */
export function createMirrorPass(rig, mirrorScene, water, coverOpacity) {
  const target = new THREE.WebGLRenderTarget(1, 1, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  target.texture.colorSpace = THREE.SRGBColorSpace;
  water.tMirror.value = target.texture;
  const drawn = new Float64Array(35 + coverOpacity.value.length).fill(NaN); // the two matrices, the target's size, the covers and the sky of the last picture
  const pass = {
    draws: 0,
    dispose() { target.dispose(); },
    /** @returns {boolean} whether it drew: the picture is kept while the view, the covers and the sky are the same */
    render(uniforms) {
      const { renderer, pixelArt } = rig;
      const camera = pixelArt.snapView();
      let isSame = true;
      const note = (index, value) => { if (!(Math.abs(drawn[index] - value) < SAME_VIEW)) { drawn[index] = value; isSame = false; } };
      for (let i = 0; i < 16; i++) { note(i, camera.matrixWorld.elements[i]); note(16 + i, camera.projectionMatrix.elements[i]); }
      note(32, pixelArt.target.width);
      note(33, pixelArt.target.height);
      note(34, mirrorScene.background?.getHex?.() ?? 0);
      coverOpacity.value.forEach((opacity, i) => note(35 + i, opacity));
      if (isSame) return false;
      if (target.width !== pixelArt.target.width || target.height !== pixelArt.target.height) {
        target.setSize(pixelArt.target.width, pixelArt.target.height);
        uniforms.resolution.value.set(target.width, target.height);
      }
      const before = renderer.info.render.calls;
      renderer.setRenderTarget(target);
      renderer.render(mirrorScene, camera);
      renderer.setRenderTarget(null);
      pass.draws = renderer.info.render.calls - before;
      return true;
    }
  };
  return pass;
}

