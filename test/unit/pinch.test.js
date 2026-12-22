import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { attachPointer } from '../../src/editor/pointer.js';
import { installStepZoom } from '../../src/viewer/pixel-art.js';

test('moving both fingers pans by their midpoint without changing zoom', t => {
  const canvas = new EventTarget();
  const zoom = t.mock.fn(), pan = t.mock.fn();
  installStepZoom(canvas, { enabled: true }, zoom, pan);
  const send = (type, pointerId, clientX, clientY) => canvas.dispatchEvent(
    Object.assign(new Event(type), { pointerType: 'touch', pointerId, clientX, clientY })
  );
  send('pointerdown', 1, 100, 100);
  send('pointerdown', 2, 200, 100);
  send('pointermove', 1, 110, 108);
  send('pointermove', 2, 210, 108);
  assert.deepEqual(pan.mock.calls.map(call => call.arguments), [
    [{ clientX: 150, clientY: 100 }, { clientX: 155, clientY: 104 }],
    [{ clientX: 155, clientY: 104 }, { clientX: 160, clientY: 108 }]
  ]);
  assert.equal(zoom.mock.callCount(), 0);
});

test('a second finger releases a selected block for pinch zoom before the drag starts', () => {
  const handlers = {};
  const canvas = {
    parentElement: { addEventListener(type, fn) { handlers[type] = fn; } },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 100, height: 100 })
  };
  const block = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
  block.userData.id = 'selected';
  const worldGroup = new THREE.Group().add(block);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  camera.position.z = 5;
  camera.updateMatrixWorld();
  const controls = { enabled: true };
  attachPointer({ rig: { camera, controls, renderer: { domElement: canvas }, pixelArt: {}, startsPan: () => false },
    registry: { worldGroup, findOwningBlock: () => block } }, { has: () => true }, { mode: () => 'edit' });
  const press = id => handlers.pointerdown({ target: canvas, pointerId: id, pointerType: 'touch', clientX: 50, clientY: 50 });
  press(1);
  assert.equal(controls.enabled, false);
  press(2);
  assert.equal(controls.enabled, true);
});
