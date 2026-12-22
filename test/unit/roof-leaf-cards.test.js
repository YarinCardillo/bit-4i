import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import '../support/office.js';
import { roofLayout } from '../../src/scene/roof-zones.js';
import { roofScenery } from '../../src/scene/roof-props.js';
import { leafCardUvs, roofLeafCutout } from '../../src/scene/roof-leaf-cards.js';
import { createOutlineRenderer } from '../../src/viewer/outline.js';
import { toonMaterial } from '../../src/scene/toon.js';

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { batchModels, buildStatic, modelParts, releaseStatic, setOrganicAssets } = await import('../../src/scene/organic.js');

test('RoofLeafCards_EveryTreeAndBushWearsCardsAndNothingElseDoes', () => {
  const layout = roofLayout({ x0: -30, x1: 20, z0: -24, z1: 14 });
  const { placements } = roofScenery(layout);
  const isCrown = p => ['tree_1', 'tree_2', 'bush'].includes(p.model);
  assert.ok(placements.filter(isCrown).length > 3);
  assert.ok(placements.filter(isCrown).every(p => p.hasLeafCards && p.rotY === 0));
  assert.ok(placements.filter(p => !isCrown(p)).every(p => !p.hasLeafCards));
});

test('RoofLeafCards_TreeCrownShrinksToACoreInsideTheGeneratedCardShell', t => {
  t.after(() => setOrganicAssets(null));
  const wood = { geometry: new THREE.BoxGeometry(0.25, 2, 0.25).translate(0, 1, 0), material: new THREE.MeshLambertMaterial({ name: 'wood' }) };
  const crown = { geometry: new THREE.BoxGeometry(2, 2, 2).translate(0, 2, 0), material: new THREE.MeshLambertMaterial({ name: 'leaf' }) };
  setOrganicAssets({ parts: { tree_1: [wood, crown] } });

  const [prototype, shell] = buildStatic([{ model: 'tree_1', at: [0, 0, 0], hasLeafCards: true }]);
  const [standard] = buildStatic([{ model: 'tree_1', at: [0, 0, 0] }]);
  t.after(() => [prototype, shell, standard].forEach(releaseStatic));

  const trunkCount = wood.geometry.attributes.position.count;
  const prototypePositions = prototype.geometry.attributes.position.array;
  const standardPositions = standard.geometry.attributes.position.array;
  assert.deepEqual(prototypePositions.slice(0, trunkCount * 3), standardPositions.slice(0, trunkCount * 3));
  const bounds = position => new THREE.Box3().setFromBufferAttribute(new THREE.Float32BufferAttribute(position, 3));
  const prototypeBounds = bounds(prototypePositions.slice(trunkCount * 3));
  const standardBounds = bounds(standardPositions.slice(trunkCount * 3));
  const shellBounds = new THREE.Box3().setFromBufferAttribute(shell.geometry.attributes.position);
  prototypeBounds.getCenter(new THREE.Vector3()).toArray().forEach((v, i) => assert.ok(Math.abs(v - [0, 2, 0][i]) < 1e-5));
  assert.equal(standardBounds.max.x - standardBounds.min.x, 2);
  for (const axis of ['x', 'y']) {
    const ratio = (prototypeBounds.max[axis] - prototypeBounds.min[axis]) / (standardBounds.max[axis] - standardBounds.min[axis]);
    assert.ok(Math.abs(ratio - 0.62) < 1e-6, `${axis} core ratio is ${ratio}`);
    const shellRatio = (shellBounds.max[axis] - shellBounds.min[axis]) / (standardBounds.max[axis] - standardBounds.min[axis]);
    assert.ok(shellRatio > 0.65 && shellRatio < 1.6, `${axis} shell ratio is ${shellRatio}`);
    if (axis === 'x') assert.ok(shellRatio >= 1.1, `the card crown is wider than the old crown: ${shellRatio}`);
  }
});

test('RoofLeafCards_CutoutExplicitlyUsesBinaryNearestSampledAlphaWithoutDithering', () => {
  const { map, ...mode } = roofLeafCutout();
  assert.deepEqual(mode, { alphaTest: 0.5, dithering: false, alphaToCoverage: false, alphaHash: false });
  assert.equal(map.magFilter, THREE.NearestFilter);
  assert.equal(map.minFilter, THREE.NearestFilter);
  assert.equal(map.generateMipmaps, false);
  const { data } = map.image;
  const alpha = new Set(data.filter((_, i) => i % 4 === 3));
  assert.deepEqual(alpha, new Set([0, 255]));
});

test('RoofLeafCards_ShiftedUvsStayInTheTransparentAtlasMargin', () => {
  const { map } = roofLeafCutout();
  const { data, width, height } = map.image;
  const alphaAt = (uv, i) => data[(Math.floor(uv.getY(i) * height) * width + Math.floor(uv.getX(i) * width)) * 4 + 3];
  const source = new THREE.Float32BufferAttribute([-0.1, -0.1, 1.1, -0.1, 1.1, 1.1, -0.1, 1.1], 2);
  const uv = leafCardUvs(source.count, source);
  for (let i = 0; i < uv.count; i++) {
    assert.ok(uv.getX(i) > 0 && uv.getX(i) < 1);
    assert.ok(uv.getY(i) > 0 && uv.getY(i) < 1);
    assert.equal(alphaAt(uv, i), 0);
  }
  assert.equal(alphaAt(leafCardUvs(1), 0), 255);
});

test('RoofLeafCards_OccludeSceneryEdgesWithTheSameCutoutInTheNormalsPass', t => {
  t.after(() => setOrganicAssets(null));
  const opaque = { geometry: new THREE.BoxGeometry(), material: new THREE.MeshLambertMaterial({ name: 'wood' }) };
  const crown = { geometry: new THREE.BoxGeometry(2, 2, 2).translate(0, 2, 0), material: new THREE.MeshLambertMaterial({ name: 'leaf' }) };
  setOrganicAssets({ parts: { tree_1: [opaque, crown] } });
  const placements = [{ model: 'tree_1', at: [0, 0, 0], hasLeafCards: true }, { model: 'tree_1', at: [2, 0, 0] }];
  assert.equal(modelParts('tree_1').length, 1);
  const treeCoverId = 2;
  const [standing, leaves] = buildStatic(placements, [], new Map([[placements[0], treeCoverId]]));
  assert.equal(standing.geometry.attributes.position.count, 96);
  assert.ok(leaves.geometry.attributes.position.count >= 4 * 60);
  const batch = batchModels(placements, standing.geometry, leaves.geometry);
  const opacity = new Float32Array([1, 1, 0.4]);
  batch.userData.coverOpacity = { value: opacity };
  t.after(() => { for (const mesh of [standing, leaves, batch]) releaseStatic(mesh); batch.dispose(); });
  batch.material = toonMaterial(batch.material);
  const leafId = batch.userData.outlineLeafBatchId;
  assert.equal(leafId, 3);
  assert.equal(batch.material.transparent, false);
  assert.equal(batch.material.depthTest, true);
  assert.equal(batch.material.depthWrite, true);
  assert.equal(batch.material.alphaTest, 0.5);
  assert.equal(batch.material.dithering, false);
  assert.equal(batch.material.alphaToCoverage, false);
  assert.equal(batch.material.alphaHash, false);
  assert.equal(batch.material.map.magFilter, THREE.NearestFilter);
  const { data } = batch.material.map.image;
  assert.equal(data[3], 255, 'the reserved texel keeps opaque meshes and their shadows solid');
  assert.ok(data.some((value, i) => i % 4 === 3 && value === 0));
  assert.equal(batch.castShadow, true);
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  scene.add(batch);
  const renderer = { shadowMap: { autoUpdate: true }, setRenderTarget() {}, render() {
    assert.equal(batch.getVisibleAt(leafId), true);
    assert.equal(batch.getVisibleAt(leafId - 1), true);
    const normalMaterial = scene.overrideMaterial;
    assert.equal(normalMaterial.depthTest, true);
    assert.equal(normalMaterial.depthWrite, true);
    const shader = { ...THREE.ShaderLib.normal, uniforms: {} };
    normalMaterial.onBeforeCompile(shader);
    assert.equal(shader.uniforms.leafBatchId.value, leafId);
    assert.equal(shader.uniforms.leafMap.value, batch.material.map);
    assert.equal(shader.uniforms.leafAlphaTest.value, batch.material.alphaTest);
    assert.equal(shader.uniforms.coverOpacity.value, opacity);
    assert.match(shader.vertexShader, /coverOpacity\[int\(coverId\)\]/u);
    assert.match(shader.fragmentShader, /if \(threshold >= vCoverOpacity\) discard;/u);
    assert.match(shader.fragmentShader, /if \(vIsLeafCard > 0\.5 && texture2D\(leafMap, vLeafUv\)\.a < leafAlphaTest\) discard;/u);
  } };
  const outline = createOutlineRenderer(renderer, new THREE.WebGLRenderTarget(), new THREE.Vector2());
  outline.renderNormals(scene, new THREE.OrthographicCamera(), 20);
  assert.equal(batch.getVisibleAt(leafId), true);
  assert.equal(renderer.shadowMap.autoUpdate, true);
});
