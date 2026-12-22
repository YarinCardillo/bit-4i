import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Group, Mesh, MeshBasicMaterial, OrthographicCamera, PointLight, Scene, ShaderMaterial, Texture, WebGLRenderTarget } from 'three';
import { createLighting } from '../../src/viewer/lighting.js';
import { precompileScene } from '../../src/viewer/precompile.js';

function setup(compileAsync, isContextLost = () => false) {
  const scene = new Scene();
  const lighting = createLighting(scene, [[2, 0, 3, 'cool']]);
  const officeLight = scene.children.find(object => object.isPointLight);
  const roof = new Group();
  const roofMesh = new Mesh();
  const roofLight = new PointLight(0xffbb88, 0);
  roofMesh.visible = false;
  roof.add(roofMesh, roofLight);
  scene.add(roof);
  lighting.sun.castShadow = false;

  const originalTarget = new WebGLRenderTarget();
  const pixelArt = { target: new WebGLRenderTarget() };
  const camera = new OrthographicCamera();
  camera.position.set(1, 2, 3);
  const renderer = {
    getContext: () => ({ isContextLost }),
    target: originalTarget, face: 3, level: 1,
    getRenderTarget() { return this.target; },
    getActiveCubeFace() { return this.face; },
    getActiveMipmapLevel() { return this.level; },
    setRenderTarget(target, face = 0, level = 0) { Object.assign(this, { target, face, level }); },
    compileAsync, initTexture() {}
  };
  let areScreensOn = true, areBatchesCurrent = false;
  const registry = {
    setScreensOn(on) { areBatchesCurrent = false; areScreensOn = on; },
    batches: { flush() { areBatchesCurrent = true; } }
  };
  const ready = (draw, options) => precompileScene(scene, { renderer, camera, pixelArt }, lighting, registry, () => areScreensOn, draw, options);
  const state = () => ({
    target: renderer.target, face: renderer.face, level: renderer.level,
    areScreensOn, areBatchesCurrent,
    background: scene.background.getHexString(), isNight: lighting.isNight,
    sunCastsShadow: lighting.sun.castShadow, sunColor: lighting.sun.color.getHexString(),
    sunIntensity: lighting.sun.intensity, officeIntensity: officeLight.intensity,
    roofIntensity: roofLight.intensity, isRoofMeshVisible: roofMesh.visible, cameraPosition: camera.position.toArray()
  });
  return { scene, camera, originalTarget, pixelArt, renderer, ready, state };
}

test('uploads shared material and shader textures before compiling, then submits the real passes before showing the map', async () => {
  const work = [];
  const fixture = setup(() => { work.push('compile'); return Promise.resolve(); });
  const diffuse = new Texture();
  const hidden = new Texture();
  const localGrid = new Texture();
  const target = new WebGLRenderTarget();
  const mesh = new Mesh(undefined, [
    new MeshBasicMaterial({ map: diffuse }),
    new ShaderMaterial({ uniforms: {
      diffuse: { value: diffuse }, hidden: { value: hidden }, target: { value: target.texture }
    } })
  ]);
  mesh.visible = false;
  fixture.scene.add(mesh);
  fixture.renderer.initTexture = texture => work.push(texture);
  await fixture.ready(() => { work.push('draw'); }, {
    textures: [localGrid, diffuse],
    withNightEmitters(run) {
      work.push('roof night');
      try { return run(); }
      finally { work.push('roof restored'); }
    }
  });
  assert.deepEqual(work, [localGrid, diffuse, hidden, 'compile', 'roof night', 'compile', 'roof restored',
    'roof night', 'draw', 'roof restored', 'draw']);
});

test('startup waits for the submitted GPU work without blocking the browser thread', async () => {
  const fixture = setup(() => Promise.resolve());
  const fence = {};
  const work = [];
  fixture.renderer.getContext = () => ({
    isContextLost: () => false,
    SYNC_GPU_COMMANDS_COMPLETE: 1, TIMEOUT_EXPIRED: 2, CONDITION_SATISFIED: 3,
    fenceSync(condition, flags) {
      assert.deepEqual([condition, flags], [1, 0]);
      work.push('fence');
      return fence;
    },
    flush() { work.push('flush'); },
    clientWaitSync(sync, flags, timeout) {
      assert.deepEqual([sync, flags, timeout], [fence, 0, 0]);
      work.push('poll');
      return work.at(-2) === 'flush' ? 2 : 3;
    },
    deleteSync(sync) {
      assert.equal(sync, fence);
      work.push('delete');
    }
  });
  await fixture.ready(() => { work.push('draw'); });
  assert.deepEqual(work, ['draw', 'draw', 'fence', 'flush', 'poll', 'poll', 'delete']);
});

test('precompiles the assembled colour pass with current and night variants before startup can continue', async () => {
  const current = Promise.withResolvers();
  const night = Promise.withResolvers();
  const calls = [];
  const fixture = setup((scene, camera) => {
    calls.push({ scene, camera, state: fixture.state() });
    return calls.length === 1 ? current.promise : night.promise;
  });
  const initial = fixture.state();
  let isReady = false;
  const ready = fixture.ready().then(() => { isReady = true; });
  assert.equal(calls.length, 1);
  assert.equal(fixture.state().target, fixture.originalTarget);
  current.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(isReady, false);
  assert.equal(calls.length, 2);
  for (const call of calls) {
    assert.equal(call.scene, fixture.scene);
    assert.equal(call.camera, fixture.camera);
    assert.equal(call.state.target, fixture.pixelArt.target);
    assert.equal(call.state.areBatchesCurrent, true);
    assert.equal(call.state.roofIntensity, 0);
    assert.equal(call.state.isRoofMeshVisible, false);
  }
  assert.equal(calls[0].state.areScreensOn, true);
  assert.equal(calls[0].state.officeIntensity, initial.officeIntensity);
  assert.equal(calls[0].state.sunCastsShadow, false);
  assert.equal(calls[1].state.areScreensOn, false);
  assert.ok(calls[1].state.officeIntensity > initial.officeIntensity);
  assert.equal(calls[1].state.sunCastsShadow, true);
  assert.deepEqual(fixture.state(), { ...initial, areBatchesCurrent: true });
  night.resolve();
  await ready;
  assert.equal(isReady, true);
  assert.deepEqual(fixture.state(), { ...initial, areBatchesCurrent: true });
});

test('restores the original state when night compilation throws or rejects', async () => {
  for (const fail of [error => { throw error; }, error => Promise.reject(error)]) {
    const error = new Error('Shader compiler failed');
    let calls = 0;
    const fixture = setup(() => ++calls === 1 ? Promise.resolve() : fail(error));
    const initial = fixture.state();
    await assert.rejects(fixture.ready(), error);
    assert.equal(calls, 2);
    assert.deepEqual(fixture.state(), { ...initial, areBatchesCurrent: true });
  }
});

test('skips precompilation when the WebGL context is already lost', async () => {
  const fixture = setup(() => assert.fail('Lost context was used'), () => true);
  await fixture.ready();
});

test('a stalled compiler lets startup continue without scheduling a late night pass', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pending = Promise.withResolvers();
  let calls = 0;
  const fixture = setup(() => { calls++; return pending.promise; });
  const ready = fixture.ready();
  t.mock.timers.runAll();
  await assert.rejects(ready, /timed out/);
  pending.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
  assert.equal(fixture.state().target, fixture.originalTarget);
});

test('a caller-supplied timeout replaces the interactive budget', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const fixture = setup(() => new Promise(() => {}));
  const ready = fixture.ready(undefined, { timeoutMs: 120_000 });
  t.mock.timers.tick(5_000);
  let isSettled = false;
  ready.catch(() => {}).finally(() => { isSettled = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(isSettled, false);
  t.mock.timers.tick(115_000);
  await assert.rejects(ready, /timed out/);
});
