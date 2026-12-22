import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Box2, BoxGeometry, EventDispatcher, Mesh, OrthographicCamera, Scene, Vector2 } from 'three';
import { map as shipped } from '../support/office.js';
import { findScreens, framingAt, installMapScreen, isPictureDue } from '../../src/viewer/map-screen.js';

const screenPart = { mat: 'blueTv', size: [1.2, 0.68, 0.02], at: [0, 0.39, 0.04] };

test('every screen is found by its material, in any zone and whatever the block is called', () => {
  const map = { zones: [
    { blocks: [{ id: 'desk', kind: 'desk' }, { id: 'box', kind: 'custom', parts: [{ mat: 'darkMetal', size: [1, 1, 1], at: [0, 0, 0] }] }] },
    { blocks: [{ id: 'any-name', kind: 'custom', parts: [{ mat: ['darkMetal', 'greyMetal'], size: [1, 1, 1], at: [0, 0, 0] }, screenPart] }] },
    { blocks: [{ id: 'maxi', kind: 'custom', parts: [{ ...screenPart, size: [1.54, 0.86, 0.02] }] }] }
  ] };
  assert.deepEqual(findScreens(map), [
    { id: 'any-name', size: screenPart.size, at: screenPart.at },
    { id: 'maxi', size: [1.54, 0.86, 0.02], at: screenPart.at }
  ]);
  map.zones[1].blocks = map.zones[2].blocks = [];
  assert.deepEqual(findScreens(map), []);
});

test('the bundled map has a live screen', () => {
  const map = structuredClone(shipped);
  assert.ok(findScreens(map).length);
});

test('the live picture covers only the screen face, with no dark surround', t => {
  t.after(() => { delete globalThis.matchMedia; });
  globalThis.matchMedia = () => ({ matches: false });
  const scene = new Scene();
  const rig = { renderer: {}, pixelArt: { outlineUniforms: {} } };
  const map = { zones: [{ blocks: [{ id: 'tv', parts: [screenPart] }] }] };
  const { picture } = installMapScreen({ scene, rig, registry: {}, events: new EventTarget() }, map);
  const face = scene.getObjectByName('map-screen');
  assert.equal(face.geometry.type, 'PlaneGeometry');
  assert.equal(face.material.map, picture.texture);
});

test('the framing starts on the TV, reaches the whole office and comes back without jumps', () => {
  assert.equal(framingAt(0), 0);
  const seen = Array.from({ length: 601 }, (_, i) => framingAt(i / 10));
  assert.equal(Math.max(...seen), 1);
  assert.equal(Math.min(...seen), 0);
  for (let i = 1; i < seen.length; i++) assert.ok(Math.abs(seen[i] - seen[i - 1]) < 0.05);
});

test('a picture is due only at its rate, in view, facing the camera and large enough to read', () => {
  const at = (x, y, size) => new Box2(new Vector2(x, y), new Vector2(x + size, y + size));
  const due = { sinceLast: 0.2, box: at(0, 0, 0.2), viewWidth: 400, isFacing: true, isReduced: false };
  assert.equal(isPictureDue(due), true);
  assert.equal(isPictureDue({ ...due, sinceLast: 0.1 }), false);
  assert.equal(isPictureDue({ ...due, isReduced: true }), false);
  assert.equal(isPictureDue({ ...due, isReduced: true, sinceLast: 1 }), true);
  assert.equal(isPictureDue({ ...due, isFacing: false }), false);
  assert.equal(isPictureDue({ ...due, viewWidth: 100 }), false);
  for (const [x, y] of [[1.1, 0], [-1.3, 0], [0, 1.1], [0, -1.3]]) {
    assert.equal(isPictureDue({ ...due, box: at(x, y, 0.2) }), false);
  }
});

test('with ridge light on in the main view the TV uses one pass and redraws only when its view changes and the frame has room', t => {
  const scene = new Scene();
  const block = new Mesh(new BoxGeometry());
  scene.add(block);
  const camera = new OrthographicCamera(-2, 2, 2, -2);
  camera.position.z = 5;
  camera.updateMatrixWorld();
  const events = new EventDispatcher();
  globalThis.matchMedia = () => ({ matches: false });
  globalThis.document = { hidden: false };
  t.after(() => { delete globalThis.matchMedia; delete globalThis.document; });
  let active = null;
  const draws = [];
  const renderer = {
    info: { render: { calls: 0 } },
    shadowMap: { autoUpdate: true },
    getRenderTarget: () => active,
    setRenderTarget(target) { active = target; },
    render() {
      const { map } = scene.getObjectByName('map-screen').material;
      assert.notEqual(active.texture, map);
      draws.push(active);
      this.info.render.calls++;
    }
  };
  const pixelArt = { normalsTarget: {}, viewport: { width: 400 }, outlineUniforms: { nightTint: { value: 0 } } };
  const tv = installMapScreen({
    scene, events, rig: { camera, renderer, pixelArt },
    registry: { byId: new Map([['tv', block]]), worldGroup: scene }
  }, { zones: [{ blocks: [{ id: 'tv', parts: [screenPart] }] }] });
  const firstPicture = tv.picture;
  const frame = (elapsed, options = {}) => {
    scene.updateMatrixWorld(true);
    events.dispatchEvent({ type: 'rendered', elapsed, draws: 0, ...options });
  };
  frame(0);
  assert.notEqual(tv.picture, firstPicture);
  const nextPicture = tv.picture;
  frame(1);
  assert.deepEqual(draws, [nextPicture]);
  block.position.x = 0.1;
  frame(2, { isBusy: true });
  frame(3, { draws: 300 });
  assert.deepEqual(draws, [nextPicture]);
  // The new view costs more than the previous one because another mesh entered the shot.
  scene.add(new Mesh(new BoxGeometry()));
  frame(3.5, { draws: 298 });
  assert.deepEqual(draws, [nextPicture]);
  frame(4);
  assert.deepEqual(draws, [nextPicture, firstPicture]);
  assert.equal(tv.picture, firstPicture);
  assert.equal(active, null);
});

test('a picture waits while the frame cannot afford its draws under the ceiling', () => {
  const box = new Box2(new Vector2(0, 0), new Vector2(0.2, 0.2));
  const due = { sinceLast: 0.2, box, viewWidth: 400, isFacing: true, isReduced: false };
  assert.equal(isPictureDue({ ...due, frameDraws: 220, pictureDraws: 76 }), true);
  assert.equal(isPictureDue({ ...due, frameDraws: 256, pictureDraws: 76 }), false, '256 + 76 is over 300');
  assert.equal(isPictureDue({ ...due, frameDraws: 224, pictureDraws: 76 }), false, 'the ceiling itself is not allowed');
});
