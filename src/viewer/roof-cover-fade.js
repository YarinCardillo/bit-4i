import * as THREE from 'three';
import { createGlideSpring } from './spring.js';

const FADED_OPACITY = 0.4;
export const PERGOLA_COVER_ID = 1;

/** Pick individual covers from the static batches without adding meshes to the scene. */
export function coverPicks(source) {
  const picks = new Map();
  if (!source) return picks;
  const { index, attributes: { coverId, position, uv } } = source;
  const point = new THREE.Vector3();
  for (let first = 0; first < index.count;) {
    const id = coverId.getX(index.getX(first));
    let end = first + 3;
    while (end < index.count && coverId.getX(index.getX(end)) === id) end += 3;
    if (id) {
      const geometry = new THREE.BufferGeometry().setIndex(index).setAttribute('position', position);
      if (uv) geometry.setAttribute('uv', uv);
      geometry.setDrawRange(first, end - first);
      const bounds = new THREE.Box3();
      for (let vertex = first; vertex < end; vertex++) bounds.expandByPoint(point.fromBufferAttribute(position, index.getX(vertex)));
      geometry.boundingBox = bounds;
      geometry.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere());
      picks.set(id, new THREE.Mesh(geometry));
    }
    first = end;
  }
  return picks;
}

/** Keep one opacity per covering object. Slot zero is the rest of the scenery. */
export function createCoverFade(covers) {
  const opacity = { value: new Float32Array(covers.length + 1).fill(1) };
  const springs = covers.map(() => {
    const spring = createGlideSpring();
    spring.reset([1]);
    return spring;
  });
  const raycaster = new THREE.Raycaster();
  const lastRay = new THREE.Ray();
  let hadPointer = false, hovered = -1;

  function pick(pointer) {
    raycaster.ray.copy(pointer);
    let closest = Infinity, coverIndex = -1;
    covers.forEach((cover, index) => {
      for (const { mesh, isOpaque } of cover?.picks ?? []) {
        const hit = raycaster.intersectObject(mesh).find(hit => !isOpaque || isOpaque(hit));
        if (hit && hit.distance < closest) {
          closest = hit.distance;
          coverIndex = index;
        }
      }
    });
    return coverIndex;
  }

  function update(pointer, characters, dt, isReduced) {
    if (pointer && (!hadPointer || !lastRay.equals(pointer))) {
      hovered = pick(pointer);
      lastRay.copy(pointer);
    }
    hadPointer = Boolean(pointer);
    if (!hadPointer) hovered = -1;
    covers.forEach((cover, index) => {
      if (!cover) return;
      const target = index === hovered || characters.some(cover.isAbove) ? FADED_OPACITY : 1;
      const spring = springs[index];
      if (isReduced || spring.isAtRest([target])) {
        if (spring.value[0] !== target) spring.reset([target]);
      } else {
        spring.update(dt, [target]);
      }
      opacity.value[index + 1] = THREE.MathUtils.clamp(spring.value[0], FADED_OPACITY, 1);
    });
  }

  return { opacity, update };
}

/** Apply the same art-pixel mask in the colour, reflection and edge-light passes. */
export function patchCoverFade(material, opacity, index = 'int(coverId)') {
  const compile = material.onBeforeCompile;
  const key = material.customProgramCacheKey();
  material.customProgramCacheKey = () => `${key}:cover-fade:${opacity.value.length}:${index}`;
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.uniforms.coverOpacity = opacity;
    const attribute = index.includes('coverId') ? 'attribute float coverId;\n' : '';
    shader.vertexShader = `${attribute}uniform float coverOpacity[${opacity.value.length}];\nvarying float vCoverOpacity;\n`
      + shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>\nvCoverOpacity = coverOpacity[${index}];`);
    shader.fragmentShader = /* glsl */ `
varying float vCoverOpacity;
float coverBayer2(vec2 px) {
  vec2 cell = floor(px);
  return fract(cell.x * 0.5 + cell.y * cell.y * 0.75);
}
` + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `
#include <clipping_planes_fragment>
if (vCoverOpacity < 1.0) {
  vec2 px = mod(floor(gl_FragCoord.xy), 8.0);
  float threshold = coverBayer2(px) + coverBayer2(px * 0.5) * 0.25 + (coverBayer2(px * 0.25) + 0.125) * 0.0625;
  if (threshold >= vCoverOpacity) discard;
}`);
  };
}
