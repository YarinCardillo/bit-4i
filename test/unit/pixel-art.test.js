import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { map as shipped, office } from '../support/office.js';
import { readPerformanceOptions } from '../../src/viewer/performance-options.js';
import * as views from '../../src/viewer/view-state.js';
import { samplePosition } from '../support/upscale.js';

const pipeline = () => import('../../src/viewer/pixel-art.js');

test('an integer grid covers laptop and phone even when the height is uneven', async () => {
  const { artSize } = await pipeline();
  assert.deepEqual(artSize(1440, 900), { width: 360, height: 225, k: 4 });
  assert.deepEqual(artSize(390, 844), { width: 130, height: 282, k: 3 });
});

test('fractional camera movement is carried by the quad until the next texel', async () => {
  const { snapCamera } = await pipeline();
  const camera = new THREE.OrthographicCamera();
  camera.position.set(-24, 28, 21);
  camera.lookAt(0, 0, 0);
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(camera.quaternion);
  const copy = camera.clone(), remainder = new THREE.Vector2();
  for (const fraction of [0.2, 0.4, 0.6, 1.2]) {
    camera.position.copy(right).multiplyScalar(fraction / 24);
    snapCamera(camera, copy, 24, remainder);
    assert.ok(Math.abs(copy.position.dot(right) * 24 - Math.round(fraction)) < 1e-8);
    assert.ok(Math.abs(remainder.x - (fraction - Math.round(fraction))) < 1e-8);
  }
});

test('zoom steps frame the reception on both screens and clamp at both ends', async () => {
  const { initialDensity, stepDensity } = await pipeline();
  assert.equal(initialDensity(130), 20);
  assert.equal(initialDensity(360), 24);
  assert.equal(stepDensity(24, 1, 4), 32);
  assert.equal(stepDensity(32, -1, 4), 24);
  // The lower limit: never further than 12 art pixels per metre.
  assert.equal(stepDensity(12, -1, 4), 12);
  assert.equal(stepDensity(4, -1, 4), 12);
  assert.equal(stepDensity(48, 1, 4), 48);
});

test('the initial pixel view targets the reception and ignores a saved perspective pose', () => {
  const map = structuredClone(shipped);
  const desk = map.zones.flatMap(zone => zone.blocks).find(block => block.id === office.people.receptionist.desk);
  const moved = new THREE.Vector3(...desk.pos).addScalar(3);
  assert.deepEqual(views.pixelPose(moved, {}, 24).target, moved.toArray());
  const old = { camTarget: [80, 5, 80], camPos: [70, 30, 70] };
  assert.deepEqual(views.pixelPose(desk.pos, old, 24), { target: desk.pos, density: 24 });
  const saved = { camTarget: [2, 1, 4], pixelsPerMetre: 16 };
  assert.deepEqual(views.pixelPose(desk.pos, saved, 24), { target: saved.camTarget, density: 16 });
  assert.deepEqual(views.pixelPose(desk.pos, { ...saved, pixelsPerMetre: 31 }, 24).target, desk.pos);
});

async function renderPhone(t, search, extra = {}) {
  const { createPixelArt } = await pipeline();
  const draws = [];
  let pixelRatio;
  let active;
  const renderer = {
    info: { autoReset: true, reset: t.mock.fn() },
    domElement: { classList: { add() {} }, style: {} }, shadowMap: { autoUpdate: true },
    setPixelRatio(value) { pixelRatio = value; }, setSize() {},
    setRenderTarget(target) { active = target; },
    render(object, view) {
      draws.push(active ? [active.width, active.height] : 'screen');
      if (object === scene) assert.equal(view.right * 2 * art.artPerMetre, active.width);
    }
  };
  globalThis.window = { devicePixelRatio: 2, location: { search } };
  t.after(() => { delete globalThis.window; });
  const scene = new THREE.Scene();
  scene.background = new THREE.Color();
  const camera = new THREE.OrthographicCamera();
  const options = { ...readPerformanceOptions(new URLSearchParams(search)), ...extra };
  const art = createPixelArt(renderer, { clientWidth: 390, clientHeight: 844 }, camera, undefined, options);
  art.render(scene);
  assert.equal(camera.right * 2 * art.artPerMetre, options.dprCap === 1 ? 130 : extra.isTv ? 261 : 260);
  assert.equal(renderer.info.autoReset, false);
  assert.equal(renderer.info.reset.mock.callCount(), 1);
  return { draws, art, pixelRatio, renderer, camera };
}

test('the retired upscale flag leaves the padded subpixel presentation passes enabled on a phone', async t => {
  // 390x844 CSS at DPR 2: 780x1688 device pixels, 3 per art pixel.
  const { draws, art } = await renderPhone(t, '?upscale=off');
  assert.deepEqual(draws, [[264, 567], [264, 567], [264, 567], 'screen']);
  assert.equal(art.isSmooth, true);
});

test('the direct presentation for the perf switch renders colour and normals at art resolution and one screen draw', async t => {
  const { draws, art } = await renderPhone(t, '?perf=1&upscale=0');
  assert.deepEqual(draws, [[260, 563], [260, 563], 'screen']);
  assert.equal(art.upscaleTarget, null);
});

const sceneWithSky = () => Object.assign(new THREE.Scene(), { background: new THREE.Color() });

test('a TV draws only small pictures, the screen one at art size plus an art pixel past each edge, and places the scene once a frame', async t => {
  const { draws, art, pixelRatio, renderer } = await renderPhone(t, '', { isTv: true });
  assert.deepEqual(draws, [[263, 566], [263, 566], 'screen']);
  assert.equal(Math.floor(263 * art.k * pixelRatio), 263);
  assert.equal(renderer.domElement.style.margin, `${-art.k}px`);
});

test('ShiftOf_APartOfAnArtPixel_IsWholeScreenPixelsTheOtherWay', async () => {
  const { shiftOf } = await pipeline();
  // Three screen pixels to an art pixel: a camera a third of one to the right moves the picture one pixel left.
  assert.equal(shiftOf({ x: 1 / 3, y: 0 }, 3, 1), 'translate3d(-1px, 0px, 0)');
  assert.equal(shiftOf({ x: 0, y: 1 / 3 }, 3, 1), 'translate3d(0px, 1px, 0)');
  assert.equal(shiftOf({ x: 0.1, y: -0.4 }, 3, 1), 'translate3d(0px, -1px, 0)', 'rounded to the nearest');
  // On a 2x display a screen pixel is half a CSS pixel.
  assert.equal(shiftOf({ x: 1 / 3, y: 0 }, 1.5, 2), 'translate3d(-0.5px, 0px, 0)');
});

test('a TV moves the finished picture by the camera\'s part of an art pixel, and draws the ridges as if it were on the grid', async t => {
  const { art, renderer, camera } = await renderPhone(t, '', { isTv: true });
  camera.position.x = (5 + 1 / 3) / art.displayedArtPerMetre;
  art.render(sceneWithSky());
  assert.equal(renderer.domElement.style.transform, 'translate3d(-0.5px, 0px, 0)');
  assert.deepEqual(art.outlineUniforms.residual.value.toArray(), [0, 0]);
  assert.deepEqual(art.outlineUniforms.viewSpan.value.toArray(), [263 / 261, 566 / 564]);
});

test('a TV copies what the canvas shows in the same task, in the canvas\'s own place', async t => {
  const { art, renderer, camera } = await renderPhone(t, '', { isTv: true });
  Object.assign(renderer.domElement, { width: 263, height: 566 });
  renderer.domElement.style.cssText = 'margin: -1.5px';
  camera.position.x = (5 + 1 / 3) / art.displayedArtPerMetre;
  art.render(sceneWithSky());
  const drawn = [], still = { style: {}, getContext: () => ({ drawImage: (...args) => drawn.push(args) }) };
  art.copyTo(still);
  assert.deepEqual([still.width, still.height, still.style.cssText], [263, 566, 'margin: -1.5px']);
  assert.deepEqual(drawn, [[renderer.domElement, 0, 0]]);
});

test('default upscale keeps two texels per side for camera snapping and ridge lighting', async t => {
  const [w, h] = [264, 567];
  const { draws, art } = await renderPhone(t, '?perf=1');
  assert.deepEqual(draws, [[w, h], [w, h], [w, h], 'screen']);
  assert.deepEqual([art.normalsTarget.width, art.normalsTarget.height], [w, h]);
  assert.deepEqual([art.upscaleTarget.width, art.upscaleTarget.height], [w, h]);
});

test('disabling upscale keeps the ridge pass at the capped DPR', async t => {
  const { draws, art, pixelRatio } = await renderPhone(t, '?perf=1&upscale=0&dpr=1');
  assert.equal(pixelRatio, 1);
  assert.equal(art.target.texture.magFilter, THREE.NearestFilter);
  assert.deepEqual([art.normalsTarget.width, art.normalsTarget.height], [130, 282]);
  assert.equal(art.upscaleTarget, null);
  assert.deepEqual(draws, [[130, 282], [130, 282], 'screen']);
});

test('the displayed density that the fireflies read is finite and follows the zoom', async t => {
  const { art } = await renderPhone(t, '');
  assert.ok(Number.isFinite(art.displayedArtPerMetre) && art.displayedArtPerMetre > 0);
  assert.equal(art.displayedArtPerMetre, art.pixelsPerMetre * art.fine);
});

for (const search of ['', '?upscale=off']) {
  test(`the water mirror shares the current scene projection and pixel grid (${search || 'default'})`, async t => {
    const { createPixelArt } = await pipeline();
    const { createMirrorPass } = await import('../../src/viewer/roof-water.js');
    const scene = new THREE.Scene(), mirrorScene = new THREE.Scene();
    scene.background = new THREE.Color();
    const draws = new Map();
    let active;
    const renderer = {
      info: { autoReset: true, reset() {}, render: { calls: 0 } },
      domElement: { classList: { add() {} } }, shadowMap: { autoUpdate: true },
      setPixelRatio() {}, setSize() {},
      setRenderTarget(target) { active = target; },
      render(object, view) {
        if ((object !== scene && object !== mirrorScene) || object.overrideMaterial) return;
        draws.set(object, { size: [active.width, active.height], projection: view.projectionMatrix.toArray(),
          position: view.position.toArray() });
      }
    };
    globalThis.window = { devicePixelRatio: 3, location: { search } };
    t.after(() => { delete globalThis.window; });
    const camera = new THREE.OrthographicCamera();
    camera.position.set(1.37, 2.46, 3.08);
    camera.lookAt(0, 0, 0);
    const container = { clientWidth: 390, clientHeight: 844 };
    const pixelArt = createPixelArt(renderer, container, camera);
    const rig = { renderer, camera, pixelArt };
    const water = { tMirror: { value: null }, camRight: { value: new THREE.Vector3() },
      camUp: { value: new THREE.Vector3() }, resolution: { value: new THREE.Vector2() } };
    const cover = { value: new Float32Array([1, 1]) };
    const mirror = createMirrorPass(rig, mirrorScene, water, cover);
    t.after(() => mirror.dispose());
    pixelArt.setDensity(12);
    pixelArt.step(0.08, false);

    for (const width of [390, 844]) {
      container.clientWidth = width;
      pixelArt.resize();
      mirror.render(water);
      pixelArt.render(scene);
      assert.deepEqual(draws.get(mirrorScene), draws.get(scene));
      assert.equal(pixelArt.displayedArtPerMetre, 16 * pixelArt.fine);
    }
    assert.equal(mirror.render(water), false, 'the same view, covers and sky keep the picture');
    cover.value[1] = 0.5;
    assert.equal(mirror.render(water), true, 'a faded cover draws it again');
  });
}

test('applying only overlay settings preserves the current pixel camera', () => {
  let pins = false;
  const viewer = { rig: { pixelArt: {} }, setPinsVisible(value) { pins = value; } };
  views.applyView(viewer, { pinsVisible: true });
  assert.equal(pins, true);
});

test('the overview takes the largest whole density that fits, but never goes below 12', async () => {
  const { overviewDensity } = await pipeline();
  const camera = new THREE.OrthographicCamera();
  // 0.9 * 360 / 60 = 5.4 art pixels per metre would fit; the limit keeps 12.
  assert.equal(overviewDensity(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(60, 30, 0)), camera, { width: 360, height: 225 }), 12);
  // 0.9 * 360 / 15 = 21.6 fits: 20, the largest whole step below it.
  assert.equal(overviewDensity(new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(15, 8, 0)), camera, { width: 360, height: 225 }), 20);
});

test('a view saved further out than 12 px/m opens at the reception', () => {
  const reception = [1, 0, 2];
  assert.deepEqual(views.pixelPose(reception, { pixelsPerMetre: 5, camTarget: [9, 0, 9] }, 20), { target: reception, density: 20 });
  assert.deepEqual(views.pixelPose(reception, { pixelsPerMetre: 16, camTarget: [9, 0, 9] }, 20), { target: [9, 0, 9], density: 16 });
});

test('the upscale blends only the screen pixel crossing an art edge at any magnification', () => {
  for (const scale of [1, 1.25, 2.5, 3, 5.75]) {
    const width = 1 / scale;
    for (const edge of [-1, 0, 7]) {
      for (const offset of [-0.5, -0.25, 0, 0.25, 0.5]) {
        assert.ok(Math.abs(samplePosition(edge + offset * width, width) - (edge + offset)) < 1e-10);
      }
      assert.equal(samplePosition(edge + 0.5, width), edge + 0.5);
      assert.equal(samplePosition(edge + 0.5 * width + (1 - width) / 4, width), edge + 0.5);
    }
  }
});

test('PixelArt_ScreenPerMetre_IsTheStepTimesThePixelsOfAnArtPixel', async t => {
  const { art } = await renderPhone(t, '', { isTv: true });
  // 3 device pixels to an art pixel, 2 art pixels to a step pixel.
  assert.equal(art.screenPerMetre(16), 96);
  assert.equal(art.screenPerMetre(), art.pixelsPerMetre * 6);
});
