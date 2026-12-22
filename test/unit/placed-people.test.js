import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { office, map } from '../support/office.js';
import { personObstacles } from '../../src/shared/figure-footprints.js';
import { isReceptionist } from '../../src/shared/office-people.js';

const { colleagues } = office.people;

globalThis.document = { createElement: () => ({ getContext: () => ({ fillRect() {}, strokeRect() {} }) }) };
const { createBlockRegistry } = await import('../../src/scene/blocks.js');
const { useMetricTiling } = await import('../../src/scene/parts.js');

useMetricTiling();

const people = map.zones.flatMap(zone => zone.blocks).filter(block => block.kind === 'person');

test('the map has placed people to check', () => {
  assert.ok(people.length > 0);
});

// The creatures are the agents' alone; the people at the desks are the receptionist and the colleagues, drawn by
// src/viewer/receptionist.js. The map keeps every block so the editor can still select, move and delete them.
test('a placed person draws nothing but stays a pick target for the editor', () => {
  const registry = createBlockRegistry(new THREE.Group());
  for (const entry of people) {
    const group = registry.add(entry);
    assert.equal(group.userData.figureLook, undefined, entry.id);
    assert.ok(group.children.length > 0 && group.children.every(part => part.isMesh && !part.visible && part.userData.isDrawnApart), entry.id);
    assert.ok(new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3()).y > 1.2, `${entry.id} can be picked at head height`);
  }
});

test('placed people add no draw, and a ray still finds the block', async () => {
  const { toonMaterial } = await import('../../src/scene/toon.js');
  const scene = new THREE.Scene(), world = new THREE.Group();
  scene.add(world);
  const registry = createBlockRegistry(world, toonMaterial, new THREE.Vector3(1, 1, 1));
  registry.add({ id: 'first', kind: 'person', pos: [0, 0, 0] }, 'west');
  const second = registry.add({ id: 'second', kind: 'person', pos: [4, 0, 0], seated: true }, 'east');
  registry.batches.flush();
  const drawn = [];
  scene.traverseVisible(mesh => { if (mesh.isMesh) drawn.push(mesh); });
  assert.equal(drawn.length, 0);
  const [hit] = new THREE.Raycaster(new THREE.Vector3(4, 5, 0), new THREE.Vector3(0, -1, 0)).intersectObjects(world.children, true);
  assert.equal(registry.findOwningBlock(hit.object), second);
});

test('only the receptionist and the three colleagues take room on the floor', () => {
  const ids = colleagues.map(({ block }) => block);
  for (const id of ids) assert.ok(people.some(person => person.id === id && person.seated), `the map has the desk ${id}`);
  assert.equal(people.filter(isReceptionist).length, 1);
  assert.equal(personObstacles(map).length, 1 + ids.length);
});

test('a map of other people has no obstacles', () => {
  assert.deepEqual(personObstacles({ zones: [{ blocks: [{ id: 'someone', kind: 'person', pos: [0, 0, 0], seated: true }] }] }), []);
});
