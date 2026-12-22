import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createOutlineRenderer } from '../../src/viewer/outline.js';
import { toonMaterial } from '../../src/scene/toon.js';

test('the scene edge pass only brightens ridges', () => {
  const target = new THREE.WebGLRenderTarget();
  const { material } = createOutlineRenderer({}, target, new THREE.Vector2());
  const { fragmentShader, uniforms } = material;
  assert.doesNotMatch(fragmentShader, /\b(?:isInk|inkWidth|inkKeep|OUTLINE_TINT_KEEP|NO_OUTLINE_INK)\b/u);
  assert.match(fragmentShader, /if \(isRidge\([\s\S]+\)\) \{[^}]+color = color \* ridgeGain \+ lightColor \* 0\.1 \* exposed;/u);
  assert.equal(uniforms.ridgeGain.value, 1.5);
});

test('toon prop faces omit dark perimeter marks and retain the locker door seam', async t => {
  t.after(() => { delete globalThis.document; });
  globalThis.document = {
    createElement() {
      const fills = [];
      const strokes = [];
      return {
        fills, strokes,
        getContext: () => ({ fillRect: (...rect) => fills.push(rect), strokeRect: (...rect) => strokes.push(rect) })
      };
    }
  };
  const { MAT } = await import('../../src/scene/materials.js');
  const whiteboard = toonMaterial(MAT.whiteboard).map.image;
  const reception = toonMaterial(MAT.receptionFront).map.image;
  const locker = toonMaterial(MAT.lockerFront).map.image;
  assert.deepEqual(whiteboard.strokes, []);
  assert.equal(reception.fills.some(([x, y, w, h]) => x === 0 && (y === 0 || y === 50) && w === 160 && h === 2), false);
  assert.equal(locker.fills.some(([x, y, w, h]) => (x === 15 && y === 0 && w === 1 && h === 32) || (x === 0 && y === 31 && w === 16 && h === 1)), false);
  assert.ok(locker.fills.some(([x, y, w, h]) => x === 0 && y === 15 && w === 16 && h === 1));
  assert.deepEqual(MAT.whiteboard.map.image.strokes, [[0, 0, 32, 20]]);
  assert.deepEqual(MAT.receptionFront.map.image.fills.slice(1, 3), [[0, 0, 160, 2], [0, 50, 160, 2]]);
  assert.deepEqual(MAT.lockerFront.map.image.fills.slice(2, 4), [[0, 31, 16, 1], [15, 0, 1, 32]]);
});

// A renderer that only records the material each mesh is drawn with.
function normalsPass() {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#223344');
  const camera = new THREE.PerspectiveCamera();
  const drawn = [];
  const renderer = {
    shadowMap: { autoUpdate: true },
    setRenderTarget() {},
    render(drawnScene) {
      drawn.length = 0;
      drawnScene.traverseVisible(object => { if (object.isMesh) drawn.push([object, object.material]); });
      drawn.override = drawnScene.overrideMaterial;
    }
  };
  const { renderNormals } = createOutlineRenderer(renderer, new THREE.WebGLRenderTarget(), new THREE.Vector2());
  const backdrop = { draw() {} };
  return { scene, drawn, renderNormals: withBackdrop => renderNormals(scene, camera, 1, withBackdrop ? backdrop : null) };
}

const geometry = new THREE.BoxGeometry();
const meshesOfThreeKinds = () => [
  new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()),
  new THREE.Mesh(geometry, new THREE.MeshBasicMaterial()),
  new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial(), 2),
  new THREE.SkinnedMesh(geometry, new THREE.MeshBasicMaterial())
];

test('RenderNormals_WithABackdrop_DrawsEachKindOfMeshWithItsOwnNormalsMaterialAndRestoresThem', () => {
  const pass = normalsPass();
  const meshes = meshesOfThreeKinds();
  const own = meshes.map(mesh => mesh.material);
  pass.scene.add(...meshes);
  pass.renderNormals(true);
  const [plain, otherPlain, instanced, skinned] = pass.drawn.map(([, material]) => material);
  assert.equal(pass.drawn.override, null);
  assert.equal(plain, otherPlain, 'one material for every mesh of a kind');
  assert.equal(new Set([plain, instanced, skinned]).size, 3);
  for (const material of [plain, instanced, skinned]) assert.ok(material.isMeshNormalMaterial);
  assert.deepEqual(meshes.map(mesh => mesh.material), own, 'the meshes get their own materials back');
});

test('RenderNormals_KindMaterials_KeepTheShaderPatchesOfTheNormalsMaterial', () => {
  const pass = normalsPass();
  pass.scene.add(...meshesOfThreeKinds());
  pass.renderNormals(true);
  const [first, , instanced] = pass.drawn.map(([, material]) => material);
  pass.renderNormals(true);
  assert.equal(pass.drawn[0][1], first, 'the same material again in the next frame');
  assert.notEqual(first.onBeforeCompile, new THREE.MeshNormalMaterial().onBeforeCompile);
  assert.equal(instanced.onBeforeCompile, first.onBeforeCompile);
  assert.equal(instanced.customProgramCacheKey(), first.customProgramCacheKey());
  assert.deepEqual(instanced.defaultAttributeValues, { skipInk: [0], coverId: [0] });
});

test('RenderNormals_WithoutABackdrop_UsesOneOverrideAndLeavesTheMaterialsAlone', () => {
  const pass = normalsPass();
  const meshes = meshesOfThreeKinds();
  const own = meshes.map(mesh => mesh.material);
  pass.scene.add(...meshes);
  pass.renderNormals(false);
  assert.ok(pass.drawn.override.isMeshNormalMaterial);
  assert.deepEqual(pass.drawn.map(([, material]) => material), own);
  assert.equal(pass.scene.overrideMaterial, null);
});

test('RenderNormals_ARenderThatThrows_StillRestoresTheMaterials', () => {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  const own = mesh.material;
  scene.add(mesh);
  const renderer = { shadowMap: {}, setRenderTarget() {}, render() { throw new Error('lost context'); } };
  const { renderNormals } = createOutlineRenderer(renderer, new THREE.WebGLRenderTarget(), new THREE.Vector2());
  assert.throws(() => renderNormals(scene, new THREE.PerspectiveCamera(), 1, { draw() {} }), /lost context/);
  assert.equal(mesh.material, own);
});

test('RenderNormals_MeshWithAMaterialPerGroup_GetsOneKindMaterialPerGroup', () => {
  const pass = normalsPass();
  const mesh = new THREE.Mesh(geometry, [new THREE.MeshBasicMaterial(), new THREE.MeshBasicMaterial()]);
  const own = mesh.material;
  pass.scene.add(mesh);
  pass.renderNormals(true);
  const [[, drawnWith]] = pass.drawn;
  assert.equal(drawnWith.length, 2);
  assert.ok(drawnWith.every(material => material.isMeshNormalMaterial));
  assert.equal(mesh.material, own);
});

test('RenderNormals_MeshesThatAreHiddenOrTransparent_AreStillLeftOut', () => {
  const pass = normalsPass();
  const glass = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5 }));
  pass.scene.add(glass);
  pass.renderNormals(true);
  assert.equal(pass.drawn.length, 0);
  assert.equal(glass.visible, true);
});
