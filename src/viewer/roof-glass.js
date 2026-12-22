import * as THREE from 'three';
import { GLASS_THICKNESS } from '../scene/roof-props.js';
import { skyShader } from './roof-sky.js';

const VERTEX = /* glsl */ `
attribute float aWet;
varying vec2 vUv;
varying vec3 vWorld, vGlassOut;
varying float vWet, vTop, vOutside;
void main() {
  vUv = uv;
  vWet = aWet;
  vOutside = normal.z;
  vGlassOut = normalize(instanceMatrix[2].xyz);
  vTop = (0.5 - position.y) * length(instanceMatrix[1].xyz);
  vWorld = (modelMatrix * instanceMatrix * vec4(position, 1.0)).xyz;
  gl_Position = projectionMatrix * viewMatrix * vec4(vWorld, 1.0);
}`;

const GLASS = /* glsl */ `
uniform vec3 cShallow, cDeep, cWetNight, cGlass;
uniform float waterY, floorY;
uniform vec2 wetOpacity;
varying vec3 vGlassOut;
varying float vWet, vTop, vOutside;
void main() {
  float pixel = 1.0 / density;
  float belowSurface = waterY - vWorld.y;
  float rim = step(vTop, pixel * 0.65);
  vec3 colour = cGlass * tint;
  float alpha = mix(0.09, 0.48, rim);
  if (vWet > 0.5 && belowSurface >= 0.0) {
    if (abs(vOutside) < 0.5) discard;
    // Look into the submerged volume when shading its section on the facade.
    float fixture;
    vec3 beam = night > 0.0 ? poolLight(vWorld - vGlassOut * 0.9, density, fixture) : vec3(0.0);
    float depth = clamp(belowSurface / (waterY - floorY), 0.0, 1.0);
    float outside = step(0.5, vOutside);
    // Let the tiles and ledges show through a shallow-to-deep water tint.
    vec3 section = mix(cShallow, cDeep, depth);
    section = mix(section, cWetNight * mix(1.15, 0.58, depth), night);
    section += beam * mix(0.36, mix(0.90, 0.54, depth), outside);
    colour = section;
    float sectionOpacity = mix(wetOpacity.x, wetOpacity.y, night);
    alpha = sectionOpacity * mix(0.6, mix(0.75, 1.0, depth), outside);
  } else if (vWet > 0.5) {
    alpha = 0.08;
    if (night > 0.0) {
      float fixture;
      vec3 spill = poolLight(vec3(vWorld.x, waterY, vWorld.z), density, fixture);
      colour += spill * (0.30 * max(0.0, 1.0 + belowSurface * 2.0));
    }
  }
  gl_FragColor = vec4(colour, alpha);
  #include <colorspace_fragment>
}`;

/** Fit the entire frameless parapet, including the pool face, with one instanced glass slab. */
export function createRoofGlass(panes, pool, common) {
  const geometry = new THREE.BoxGeometry(1, 1, 1);
  // Consecutive panes share a seam, and the deck or basin closes the underside.
  const [right, left, , underside] = geometry.groups;
  const omitted = [right, left, underside];
  geometry.setIndex(Array.from(geometry.index.array).filter((_, index) =>
    !omitted.some(group => index >= group.start && index < group.start + group.count)));
  geometry.clearGroups();
  geometry.setAttribute('aWet', new THREE.InstancedBufferAttribute(Float32Array.from(panes, pane => Number(pane.y0 === pool.floorY)), 1));
  const colour = hex => ({ value: new THREE.Color(hex) });
  const material = skyShader(common, {
    waterY: { value: pool.surfaceY }, floorY: { value: pool.floorY },
    wetOpacity: { value: new THREE.Vector2(0.49, 0.39) },
    cShallow: colour('#5fc3e1'), cDeep: colour('#2d91cd'), cWetNight: colour('#1f5793'),
    cGlass: colour('#c5dedf')
  }, GLASS);
  material.vertexShader = VERTEX;
  material.transparent = true;
  material.depthWrite = false;

  const glass = new THREE.InstancedMesh(geometry, material, panes.length);
  const slab = new THREE.Object3D();
  const half = GLASS_THICKNESS / 2;
  const minX = Math.min(...panes.map(pane => pane.x0)), maxX = Math.max(...panes.map(pane => pane.x1));
  const minZ = Math.min(...panes.map(pane => pane.z0)), maxZ = Math.max(...panes.map(pane => pane.z1));
  // Leave one Float32 rounding margin at pane joins: independently stored matrices cannot share exact endpoints.
  const seam = 0.00001;
  panes.forEach(({ x0, z0, x1, z1, y0, y1 }, i) => {
    const alongX = z0 === z1;
    const start = alongX ? x0 - (x0 === minX ? half : 0) : z0 + (z0 === minZ ? half : 0);
    const end = alongX ? x1 + (x1 === maxX ? half : 0) : z1 - (z1 === maxZ ? half : 0);
    const middle = (start + end) / 2;
    slab.position.set(alongX ? middle : x0, (y0 + y1) / 2, alongX ? z0 : middle);
    slab.rotation.y = alongX ? 0 : Math.PI / 2;
    slab.scale.set(end - start - seam, y1 - y0, GLASS_THICKNESS);
    slab.updateMatrix();
    glass.setMatrixAt(i, slab.matrix);
  });
  glass.name = 'roof-glass';
  glass.renderOrder = 1;
  return glass;
}
