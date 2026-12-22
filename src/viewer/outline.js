// Light on outward folds, resolved on the art-pixel grid.
import * as THREE from 'three';
import { roofLeafCutout } from '../scene/roof-leaf-cards.js';
import { NIGHT_GRADE } from './grade.js';
import { NITIDO } from './nitido.js';
import { patchCoverFade } from './roof-cover-fade.js';

const RIDGE_GAIN = NITIDO.ridgeGain;
// A neighbour this many art pixels deeper is behind: the front object of an overlap.
const OVERLAP_STEP = 3;
// Normals alpha stores chess IDs below 0.5, figures without dark ink at 0.75, and ordinary scenery at 1.
const NORMAL_ALPHA_MAX = 255;
const LEAF_NORMAL_ALPHA = 224 / NORMAL_ALPHA_MAX;

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

const fragmentShader = /* glsl */ `
uniform sampler2D tColor;
uniform vec2 texel;
uniform vec2 residual;
uniform float nightTint;
uniform float vignette;
uniform vec2 viewSpan;
varying vec2 vUv;

uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform float depthScale;
uniform vec3 sky;
uniform float minRidgeUp;
uniform vec3 lightDirView;
uniform vec3 lightColor;
uniform float ridgeGain;

vec3 normalAt(vec2 uv) { return texture2D(tNormal, uv).xyz * 2.0 - 1.0; }

// Only the upper (or left-facing) face owns an outward crease's bright pixel.
bool isRidge(vec2 uv, vec2 axis, vec3 n, float jump) {
  if (abs(jump) >= 2.8) return false;
  // Only faces turned up to the camera own a light edge: the top lip of a ledge, not a vertical corner.
  if (n.y < minRidgeUp) return false;
  vec3 other = normalAt(uv + axis * texel);
  return dot(n, other) < 0.78 && dot(other.xy - n.xy, axis) > 0.24
    && dot(n - other, vec3(-0.36, 0.87, 0.18)) > 0.0;
}

bool overlapsPiece(vec2 otherUv, float pieceId, float jump) {
  if (jump <= ${OVERLAP_STEP.toFixed(1)}) return false;
  float otherId = texture2D(tNormal, otherUv).a;
  return otherId < 0.5 && otherId != pieceId;
}
void main() {
  vec2 uv = (floor(vUv / texel + residual) + 0.5) * texel;
  uv = clamp(uv, 0.5 * texel, 1.0 - 0.5 * texel);
  vec4 surface = texture2D(tColor, uv);
  vec3 color = surface.rgb;
  float here = texture2D(tDepth, uv).r;
  float pieceId = texture2D(tNormal, uv).a;
  bool isLeaf = abs(pieceId - ${LEAF_NORMAL_ALPHA}) < 0.5 / ${NORMAL_ALPHA_MAX.toFixed(1)};
  if (surface.a >= 0.5 && here >= 1.0) {
    color = max(vec3(0.0), color + sky * mix(0.38, -0.20, smoothstep(0.0, 1.0, uv.y)));
  } else if (surface.a >= 0.5 && !isLeaf) {
    vec2 dx = vec2(texel.x, 0.0), dy = vec2(0.0, texel.y);
    vec4 depths = vec4(texture2D(tDepth, uv + dx).r, texture2D(tDepth, uv - dx).r,
                       texture2D(tDepth, uv + dy).r, texture2D(tDepth, uv - dy).r);
    // Orthographic depth is linear, so each jump measures the distance to its neighbour.
    vec4 jump = (depths - here) * depthScale;
    // Sample one art pixel away so only the front piece owns the light at an overlap.
    if (pieceId < 0.5) {
      if (overlapsPiece(uv + dx, pieceId, jump.x) || overlapsPiece(uv - dx, pieceId, jump.y)
          || overlapsPiece(uv + dy, pieceId, jump.z) || overlapsPiece(uv - dy, pieceId, jump.w)) {
        color = color * ridgeGain + lightColor * 0.1;
      }
    } else {
      vec3 n = normalAt(uv);
      if (isRidge(uv, vec2(1,0), n, jump.x) || isRidge(uv, vec2(-1,0), n, jump.y)
          || isRidge(uv, vec2(0,1), n, jump.z) || isRidge(uv, vec2(0,-1), n, jump.w)) {
        // The bright edge takes the colour of the light. The exposure floor keeps it visible at night.
        float exposed = mix(0.4, 1.0, smoothstep(-0.1, 0.5, dot(normalAt(uv), lightDirView)));
        color = color * ridgeGain + lightColor * 0.1 * exposed;
      }
    }
  }
  color *= ${NIGHT_GRADE};
  color *= 1.0 - vignette * smoothstep(0.3, 0.72, length((vUv - 0.5) * viewSpan));
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}`;

/** Aims the edge light: the sun's world direction (towards it) in the camera's view, and its colour. */
export function setRidgeLight(uniforms, camera, axis, color) {
  uniforms.lightDirView.value.copy(axis).transformDirection(camera.matrixWorldInverse);
  uniforms.lightColor.value.copy(color);
}

/** Resolves pixel colour and grade using opaque geometry depth and normals for edge light. */
export function createOutlineRenderer(renderer, colorTarget, residual) {
  const normals = new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter,
    depthTexture: new THREE.DepthTexture(1, 1, THREE.UnsignedIntType)
  });
  const normalMaterial = Object.assign(new THREE.MeshNormalMaterial(), { defaultAttributeValues: { skipInk: [0], coverId: [0] } });
  // The roof's movable chess pieces write their batch IDs in alpha so the quad can tell two pieces apart.
  // Scenery keeps alpha 1. Chess skips the ordinary crease light.
  // The roof is the scene's only batched mesh.
  const noEdgeLightBelow = { value: -1 };
  const leafBatchId = { value: -1 };
  // Keep the depth of leaf cards and roof timber in sync with their colour coverage.
  const opaqueCoverage = new Float32Array([1]);
  const coverOpacity = { value: opaqueCoverage };
  normalMaterial.onBeforeCompile = shader => {
    const { map, alphaTest } = roofLeafCutout();
    shader.uniforms.noEdgeLightBelow = noEdgeLightBelow;
    shader.uniforms.leafBatchId = leafBatchId;
    shader.uniforms.leafMap = { value: map };
    shader.uniforms.leafAlphaTest = { value: alphaTest };
    shader.vertexShader = `uniform float noEdgeLightBelow;
uniform float leafBatchId;
attribute float skipInk;
varying float vPieceId;
varying float vIsLeafCard;
varying vec2 vLeafUv;
` + shader.vertexShader.replace('#include <batching_vertex>',
      `#include <batching_vertex>
vPieceId = skipInk > 0.5 ? 0.75 : 1.0;
vIsLeafCard = 0.0;
vLeafUv = vec2(0.0);
#ifdef USE_BATCHING
if (batchId < noEdgeLightBelow) vPieceId = batchId / ${NORMAL_ALPHA_MAX.toFixed(1)};
vIsLeafCard = batchId == leafBatchId ? 1.0 : 0.0;
vLeafUv = uv;
#endif`);
    shader.fragmentShader = `uniform sampler2D leafMap;
uniform float leafAlphaTest;
varying float vPieceId;
varying float vIsLeafCard;
varying vec2 vLeafUv;
` + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
  if (vIsLeafCard > 0.5 && texture2D(leafMap, vLeafUv).a < leafAlphaTest) discard;`)
      .replace(/}\s*$/, `  gl_FragColor.a = vIsLeafCard > 0.5 ? ${LEAF_NORMAL_ALPHA} : vPieceId;\n}`);
  };
  patchCoverFade(normalMaterial, coverOpacity);
  const uniforms = {
    tColor: { value: colorTarget.texture }, tNormal: { value: normals.texture },
    tDepth: { value: normals.depthTexture }, texel: { value: new THREE.Vector2() },
    residual: { value: residual }, depthScale: { value: 1 },
    sky: { value: new THREE.Color() }, minRidgeUp: { value: -1 },
    lightDirView: { value: new THREE.Vector3(-0.36, 0.87, 0.18) }, lightColor: { value: new THREE.Color('#ffffff') },
    nightTint: { value: 0 }, ridgeGain: { value: RIDGE_GAIN }, vignette: { value: 0 }, viewSpan: { value: new THREE.Vector2(1, 1) }
  };
  const material = new THREE.ShaderMaterial({ uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false });
  const hidden = [];
  // One override material makes the renderer rebuild its program parameters at every change of mesh kind
  // (skinned, instanced, ...): in TV mode each kind draws with a material of its own instead.
  const kindMaterials = new Map(), swapped = [];

  function normalMaterialOf(mesh) {
    const kind = [mesh.isSkinnedMesh, mesh.isInstancedMesh, Boolean(mesh.instanceColor), mesh.isBatchedMesh, Boolean(mesh.geometry.morphAttributes.position)].join();
    if (!kindMaterials.has(kind)) {
      const { onBeforeCompile, customProgramCacheKey, defaultAttributeValues } = normalMaterial; // clone() drops these
      kindMaterials.set(kind, Object.assign(normalMaterial.clone(), { onBeforeCompile, customProgramCacheKey, defaultAttributeValues }));
    }
    return kindMaterials.get(kind);
  }

  function resize() {
    normals.setSize(colorTarget.width, colorTarget.height);
    uniforms.texel.value.set(1 / colorTarget.width, 1 / colorTarget.height);
  }

  /** backdrop: TV mode's pictures of the static office, drawn first (its statics are hidden for this frame). */
  function renderNormals(scene, camera, density, backdrop = null) {
    uniforms.depthScale.value = (camera.far - camera.near) * density;
    uniforms.sky.value.copy(scene.background);
    noEdgeLightBelow.value = -1;
    leafBatchId.value = -1;
    let coverage = opaqueCoverage;
    scene.traverseVisible(o => {
      const { coverOpacity: roofOpacity } = o.userData;
      if (roofOpacity) coverage = roofOpacity.value;
      if (o.isBatchedMesh && o.userData.noEdgeLightBelow !== undefined) noEdgeLightBelow.value = o.userData.noEdgeLightBelow;
      if (o.isLine || o.isPoints || o.isSprite || o.userData.noOutline || (o.isMesh && hasTransparency(o.material))) hidden.push(o);
      else {
        if (o.isBatchedMesh && o.userData.outlineLeafBatchId !== undefined) leafBatchId.value = o.userData.outlineLeafBatchId;
        if (backdrop && o.isMesh) {
          swapped.push([o, o.material]);
          o.material = Array.isArray(o.material) ? o.material.map(() => normalMaterialOf(o)) : normalMaterialOf(o);
        }
      }
    });
    if (coverOpacity.value.length !== coverage.length) for (const material of [normalMaterial, ...kindMaterials.values()]) material.needsUpdate = true;
    coverOpacity.value = coverage;
    for (const o of hidden) o.visible = false;
    const autoUpdate = renderer.shadowMap.autoUpdate, isMoving = scene.matrixWorldAutoUpdate;
    const override = scene.overrideMaterial, background = scene.background;
    scene.overrideMaterial = backdrop ? null : normalMaterial;
    if (backdrop) scene.background = null; // it would clear the pictures drawn first
    renderer.shadowMap.autoUpdate = false;
    scene.matrixWorldAutoUpdate = false; // the colour pass of this frame has just placed everything
    try {
      renderer.setRenderTarget(normals);
      backdrop?.draw('normals');
      renderer.render(scene, camera);
    } finally {
      renderer.shadowMap.autoUpdate = autoUpdate;
      scene.matrixWorldAutoUpdate = isMoving;
      scene.overrideMaterial = override;
      scene.background = background;
      for (const o of hidden) o.visible = true;
      hidden.length = 0;
      for (const [o, material] of swapped) o.material = material;
      swapped.length = 0;
    }
  }
  return { material, normals, resize, renderNormals };
}

function hasTransparency(material) {
  return Array.isArray(material) ? material.some(hasTransparency) : material.transparent && material.opacity < 1;
}
