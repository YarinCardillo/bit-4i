import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { MAP_VIEW_DIRECTION } from '../../src/shared/map-view.js';

// The figure's materials draw their textures on import. Only canvas dimensions matter here.
globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { creatureFigure } = await import('../../src/viewer/game-creatures.js');

// The map camera's up vector: how high a point of the world reaches on screen.
const up = new THREE.Vector3(0, 1, 0).projectOnPlane(new THREE.Vector3(...MAP_VIEW_DIRECTION).normalize()).normalize();

for (const [name, look] of [
  ['plain', { equippedBySlot: {}, crowned: false }],
  ['beanie', { equippedBySlot: { head: 'stripedBeanie' }, crowned: false }],
  ['horn and crown', { equippedBySlot: { head: 'unicornHorn' }, crowned: true }]
]) {
  test(`SpeechBubble_${name}Speaker_IsAnchoredAboveTheWholeFigureOnScreen`, () => {
    const figure = creatureFigure({ agentId: 'p', ...look });
    const anchor = new THREE.Vector3(0, figure.userData.speechHeight, 0).dot(up);
    figure.updateMatrixWorld(true);
    let highest = -Infinity;
    const vertex = new THREE.Vector3();
    figure.traverse(part => {
      const positions = part.geometry?.attributes.position;
      for (let i = 0; i < (positions?.count ?? 0); i++) {
        highest = Math.max(highest, vertex.fromBufferAttribute(positions, i).applyMatrix4(part.matrixWorld).dot(up));
      }
    });
    assert.ok(anchor > highest, `${anchor} under ${highest}`);
    // Close to the head too: a bubble floating well above it reads as nobody's.
    assert.ok(anchor - highest < .25, `${anchor} floats over ${highest}`);
  });
}
